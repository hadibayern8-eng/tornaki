import { errorInfo, type ErrorInfo } from './error-info';
import { cashierShops, type AssignmentLike, type TilesResponse } from './cashier-tiles';
import { createStore } from './store';

/**
 * The cashier panel's operational state (phase 03), free of React Native so it runs in unit
 * tests. The panel creates one flow per signed-in session; the language is not an input, so a
 * language switch only re-renders it: no new assignment read, shift start or tile read.
 *
 * Every call still goes to the server, which checks the assignment each time; nothing here
 * caches an authorization decision. An answer that arrives after a newer operation began (a
 * shop change, a retry) or after the panel closed is dropped, so it cannot replace newer state.
 */
export type Call = <T>(method: string, path: string) => Promise<T>;

/** What a retry repeats: the whole start, or opening one shop. */
export type RetryTarget = { kind: 'start' } | { kind: 'open'; shopId: string; canChange: boolean };

export type CashierState =
  | { kind: 'loading' }
  | { kind: 'no-shops' }
  | { kind: 'choose'; shops: { id: string; name: string; retailer: string }[] }
  | { kind: 'tiles'; data: TilesResponse; canChange: boolean }
  | { kind: 'error'; error: ErrorInfo; retry: RetryTarget };

export type CashierFlow = ReturnType<typeof createCashierFlow>;

export function createCashierFlow(call: Call) {
  const store = createStore<CashierState>({ kind: 'loading' });
  /** The current operation; an older one's results are ignored. */
  let current = 0;
  let closed = false;
  const live = (operation: number) => !closed && operation === current;

  async function openShop(shopId: string, canChange: boolean, operation = ++current) {
    store.set({ kind: 'loading' });
    try {
      await call('POST', `/v1/shops/${shopId}/shift`);
      if (!live(operation)) return;
      const data = await call<TilesResponse>('GET', `/v1/shops/${shopId}/program-tiles`);
      if (live(operation)) store.set({ kind: 'tiles', data, canChange });
    } catch (failure) {
      if (live(operation)) {
        store.set({ kind: 'error', error: errorInfo(failure), retry: { kind: 'open', shopId, canChange } });
      }
    }
  }

  async function start() {
    const operation = ++current;
    store.set({ kind: 'loading' });
    try {
      const me = await call<{ assignments: AssignmentLike[] }>('GET', '/v1/me/assignments');
      if (!live(operation)) return;
      const shops = cashierShops(me.assignments);
      if (shops.length === 0) store.set({ kind: 'no-shops' });
      else if (shops.length === 1) await openShop((shops[0] as { id: string }).id, false, operation);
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
    openShop: (shopId: string, canChange: boolean) => openShop(shopId, canChange),
    /** Repeat what failed, with the same shop. */
    retry() {
      const state = store.get();
      if (state.kind !== 'error') return Promise.resolve();
      return state.retry.kind === 'start' ? start() : openShop(state.retry.shopId, state.retry.canChange);
    },
    /** The panel closed (sign-out, another session): drop every answer still on its way. */
    close() {
      closed = true;
    },
  };
}
