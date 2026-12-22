import { cashierShops, type AssignmentLike } from './cashier-tiles';
import type { CheckoutCall } from './checkout-flow';
import { errorInfo, type ErrorInfo } from './error-info';
import { createStore } from './store';

/**
 * Which area a signed-in session opens (phase 05, review finding P05-03): staff with an active cashier or
 * manager assignment get the cashier panel; everyone else the customer area. The server still checks
 * every request: this only chooses the screen, from the server's own list of assignments, read once per
 * session (the screen is keyed by the session, so another account starts over).
 */
export type HomeState =
  { kind: 'loading' } | { kind: 'staff' } | { kind: 'customer' } | { kind: 'error'; error: ErrorInfo };

export function createHomeFlow(call: CheckoutCall) {
  const store = createStore<HomeState>({ kind: 'loading' });
  let closed = false;
  async function start() {
    store.set({ kind: 'loading' });
    try {
      const me = await call<{ assignments: AssignmentLike[] }>('GET', '/v1/me/assignments');
      if (!closed) store.set({ kind: cashierShops(me.assignments).length > 0 ? 'staff' : 'customer' });
    } catch (failure) {
      if (!closed) store.set({ kind: 'error', error: errorInfo(failure) });
    }
  }
  return {
    getState: store.get,
    subscribe: store.subscribe,
    start,
    close() {
      closed = true;
    },
  };
}
