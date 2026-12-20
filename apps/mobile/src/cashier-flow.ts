import { errorInfo, type ErrorInfo } from './error-info';
import { cashierShops, type AssignmentLike, type TilesResponse } from './cashier-tiles';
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
 */
export type Call = <T>(method: string, path: string, headers?: Record<string, string>) => Promise<T>;

/**
 * What a retry repeats: the whole start; opening one shop with the same shift operation (its
 * outcome is unknown); or only reading the tiles (the shift start was confirmed).
 */
export type RetryTarget =
  | { kind: 'start' }
  | { kind: 'open'; shopId: string; canChange: boolean; operationId: string }
  | { kind: 'tiles'; shopId: string; canChange: boolean; canReconcile: boolean };

export type CashierState =
  | { kind: 'loading' }
  | { kind: 'no-shops' }
  | { kind: 'choose'; shops: { id: string; name: string; retailer: string }[] }
  | {
      kind: 'tiles';
      data: TilesResponse;
      canChange: boolean;
      /**
       * The server's answer to the shift start says this person may reconcile the shop's sales (a
       * manager). It only shows the entry: the API checks the role again on every request.
       */
      canReconcile: boolean;
    }
  | { kind: 'error'; error: ErrorInfo; retry: RetryTarget };

export type CashierFlow = ReturnType<typeof createCashierFlow>;

/** The server refused to replay this operation; a fresh start reads the assignments again. */
const RESTART_CODES = new Set(['shift_superseded', 'idempotency_key_reused']);

export function createCashierFlow(call: Call, newId: () => string = newOperationId) {
  const store = createStore<CashierState>({ kind: 'loading' });
  /** The current operation; an older one's results are ignored. */
  let current = 0;
  let closed = false;
  const live = (operation: number) => !closed && operation === current;

  async function readTiles(shopId: string, canChange: boolean, canReconcile: boolean, operation: number) {
    try {
      const data = await call<TilesResponse>('GET', `/v1/shops/${shopId}/program-tiles`);
      if (live(operation)) store.set({ kind: 'tiles', data, canChange, canReconcile });
    } catch (failure) {
      if (live(operation)) {
        store.set({
          kind: 'error',
          error: errorInfo(failure),
          retry: { kind: 'tiles', shopId, canChange, canReconcile },
        });
      }
    }
  }

  /** Start the shift at a shop with the given operation ID, then read its tiles. */
  async function openShop(shopId: string, canChange: boolean, operationId: string, operation = ++current) {
    store.set({ kind: 'loading' });
    let canReconcile: boolean;
    try {
      const context = await call<{ capabilities?: string[] }>('POST', `/v1/shops/${shopId}/shift`, {
        'idempotency-key': operationId,
      });
      canReconcile = context.capabilities?.includes('sale.void_any_unsettled') ?? false;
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
    if (live(operation)) await readTiles(shopId, canChange, canReconcile, operation);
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
      return readTiles(retry.shopId, retry.canChange, retry.canReconcile, operation);
    },
    /** The panel closed (sign-out, another session): drop every answer still on its way. */
    close() {
      closed = true;
    },
  };
}
