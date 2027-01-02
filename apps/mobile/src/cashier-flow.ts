import { errorInfo, UNUSABLE, type ErrorInfo } from './error-info';
import {
  cashierShops,
  readTiles as readTilesAnswer,
  type AssignmentLike,
  type StaffShop,
  type TilesResponse,
} from './cashier-tiles';
import { newOperationId } from './operation-id';
import { createStore } from './store';

/**
 * The cashier panel's operational state (phase 03), free of React Native so it runs in unit
 * tests. The panel creates one flow per signed-in session; the language is not an input, so a
 * language switch only re-renders it: no new assignment read, shift start or tile read.
 *
 * Every call still goes to the server, which checks the assignment each time; nothing here
 * caches an authorization decision. An answer that arrives after a newer operation began (a
 * shop change, a retry) or after the panel closed is dropped, so it cannot replace newer state.
 *
 * Shift starts (ST-04, owner decision 37): each deliberate opening of a shop is one operation
 * with one ID, sent as the Idempotency-Key. Retrying a start whose outcome is unknown sends the
 * same ID, so the server applies it at most once; choosing a shop, "Change shop" and the
 * automatic single-shop opening each create a new one. Once the server has confirmed the start,
 * a failed tile read is retried alone, without starting the shift again.
 *
 * The tiles of an open shop are read again without leaving them (owner decision 89, D88-F05): when the cashier
 * asks, when the app returns to the foreground, and once the server showed that they are out of date. Only
 * while nothing is being sold or collected: an answer that arrives during a sale is put aside and the tiles are
 * read again after it. One read at a time, never by a timer. A failed one keeps the tiles and says so.
 */
export type Call = <T>(method: string, path: string, headers?: Record<string, string>) => Promise<T>;

/**
 * What a retry repeats: the whole start; opening one shop with the same shift operation (its
 * outcome is unknown); or only reading the tiles (the shift start was confirmed).
 */
export type RetryTarget =
  | { kind: 'start' }
  | { kind: 'open'; shopId: string; canChange: boolean; operationId: string }
  | ({ kind: 'tiles'; shopId: string } & Place);

/** What the shift start and the shop choice established; a tile read does not change it. */
interface Place {
  canChange: boolean;
  /**
   * The server's answer to the shift start says this person may reconcile the shop's sales (a
   * manager). It only shows the entry: the API checks the role again on every request.
   */
  canReconcile: boolean;
  /** As the server named it at the shift start; null when it did not. Only shown, never a permission. */
  role: StaffRole | null;
}

export type StaffRole = 'manager' | 'cashier';

export type CashierState =
  | { kind: 'loading' }
  | { kind: 'no-shops' }
  | { kind: 'choose'; shops: StaffShop[] }
  | ({
      kind: 'tiles';
      data: TilesResponse;
      refreshing: boolean;
      /** Why the last refresh failed: the tiles shown are the earlier ones. */
      refreshError: ErrorInfo | null;
    } & Place)
  | { kind: 'error'; error: ErrorInfo; retry: RetryTarget };

export type CashierFlow = ReturnType<typeof createCashierFlow>;

/** The server refused to replay this operation; a fresh start reads the assignments again. */
const RESTART_CODES = new Set(['shift_superseded', 'idempotency_key_reused']);

/** Returning to the app shortly after a read, as when a notification was pulled down, asks nothing again. */
const FRESH_MS = 15_000;
/** Older tiles are read again when the cashier returns to them from a sale or a collection. */
const STALE_MS = 5 * 60_000;

export function createCashierFlow(
  call: Call,
  newId: () => string = newOperationId,
  {
    idle = () => true,
    now = Date.now,
  }: { /** Nothing is being sold or collected. */ idle?: () => boolean; now?: () => number } = {},
) {
  const store = createStore<CashierState>({ kind: 'loading' });
  /** The current operation; an older one's results are ignored. */
  let current = 0;
  let closed = false;
  const live = (operation: number) => !closed && operation === current;
  let readAt = 0;
  /** The server showed that the tiles are out of date, or an answer came during a sale. */
  let outdated = false;

  async function fetchTiles(shopId: string): Promise<TilesResponse> {
    const data = readTilesAnswer(await call<unknown>('GET', `/v1/shops/${shopId}/program-tiles`), shopId);
    if (!data) throw UNUSABLE;
    return data;
  }

  async function readTiles(shopId: string, place: Place, operation: number) {
    try {
      const data = await fetchTiles(shopId);
      if (!live(operation)) return;
      readAt = now();
      outdated = false;
      store.set({ kind: 'tiles', data, refreshing: false, refreshError: null, ...place });
    } catch (failure) {
      if (live(operation))
        store.set({ kind: 'error', error: errorInfo(failure), retry: { kind: 'tiles', shopId, ...place } });
    }
  }

  async function refresh() {
    const before = store.get();
    if (closed || before.kind !== 'tiles' || before.refreshing || !idle()) return;
    const operation = current;
    const shopId = before.data.shop.id;
    store.set({ ...before, refreshing: true, refreshError: null });
    /** The tiles of this shop, still on show; a shop change or sign-out drops the answer. */
    const shown = () => {
      const state = store.get();
      return live(operation) && state.kind === 'tiles' ? state : null;
    };
    try {
      const data = await fetchTiles(shopId);
      const state = shown();
      if (!state) return;
      outdated = !idle();
      if (!outdated) readAt = now();
      store.set({ ...state, ...(outdated ? {} : { data }), refreshing: false });
    } catch (failure) {
      const state = shown();
      if (!state) return;
      const error = errorInfo(failure);
      // No longer assigned here: the assignments are read again. A sale on screen is left to its own answers.
      if (error.code === 'forbidden' && idle()) {
        current += 1;
        store.set({ kind: 'error', error, retry: { kind: 'start' } });
      } else store.set({ ...state, refreshing: false, refreshError: error });
    }
  }

  /** Start the shift at a shop with the given operation ID, then read its tiles. */
  async function openShop(shopId: string, canChange: boolean, operationId: string, operation = ++current) {
    store.set({ kind: 'loading' });
    let place: Place;
    try {
      const context = await call<{ capabilities?: string[]; role?: unknown }>(
        'POST',
        `/v1/shops/${shopId}/shift`,
        {
          'idempotency-key': operationId,
        },
      );
      place = {
        canChange,
        canReconcile: context.capabilities?.includes('sale.void_any_unsettled') ?? false,
        role: context.role === 'manager' || context.role === 'cashier' ? context.role : null,
      };
    } catch (failure) {
      if (live(operation)) {
        const error = errorInfo(failure);
        store.set({
          kind: 'error',
          error,
          retry: RESTART_CODES.has(error.code ?? '')
            ? { kind: 'start' }
            : { kind: 'open', shopId, canChange, operationId },
        });
      }
      return;
    }
    if (live(operation)) await readTiles(shopId, place, operation);
  }

  async function start() {
    const operation = ++current;
    store.set({ kind: 'loading' });
    try {
      const me = await call<{ assignments: AssignmentLike[] }>('GET', '/v1/me/assignments');
      if (!live(operation)) return;
      const shops = cashierShops(me.assignments);
      if (shops.length === 0) store.set({ kind: 'no-shops' });
      else if (shops.length === 1) await openShop((shops[0] as { id: string }).id, false, newId(), operation);
      else store.set({ kind: 'choose', shops });
    } catch (failure) {
      if (live(operation)) store.set({ kind: 'error', error: errorInfo(failure), retry: { kind: 'start' } });
    }
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,
    /** Read the assignments and open the only shop, or offer the choice. Also "Change shop". */
    start,
    /** The cashier chose a shop: a new shift operation. */
    openShop: (shopId: string, canChange: boolean) => openShop(shopId, canChange, newId()),
    /** Repeat what failed, with the same shop and, for an unconfirmed start, the same operation. */
    retry() {
      const state = store.get();
      if (state.kind !== 'error') return Promise.resolve();
      const { retry } = state;
      if (retry.kind === 'start') return start();
      if (retry.kind === 'open') return openShop(retry.shopId, retry.canChange, retry.operationId);
      const operation = ++current;
      store.set({ kind: 'loading' });
      const { kind: _kind, shopId, ...place } = retry;
      return readTiles(shopId, place, operation);
    },
    /** The cashier asks for the programs as they are now. */
    refresh,
    /** The server's answer to a sale showed that the tiles are out of date: read again after it. */
    markOutdated() {
      outdated = true;
    },
    /** The cashier is back at the tiles, from a sale or a collection. */
    returned: () => (outdated || now() - readAt > STALE_MS ? refresh() : Promise.resolve()),
    /** The app is in the foreground again. */
    foreground: () => (outdated || now() - readAt > FRESH_MS ? refresh() : Promise.resolve()),
    /** The panel closed (sign-out, another session): drop every answer still on its way. */
    close() {
      closed = true;
    },
  };
}
