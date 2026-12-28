import type { CheckoutCall } from './checkout-flow';

/** How long a request may take to its last byte: past it, it is aborted and its answer counts as lost. */
export const REQUEST_MS = 15_000;

/**
 * Every request has a deadline: React Native's fetch has none, and a request sent while the API was
 * unreachable can stay open indefinitely; five such requests to one host then queue every later one
 * behind them (found on the Android emulator). Past the deadline the request is aborted, which frees its
 * connection, and its answer counts as lost (`network`): a command becomes uncertain, never a success or
 * a failure.
 */
export function withDeadline(send: CheckoutCall, msFor: (path: string) => number): CheckoutCall {
  return <T>(method: string, path: string, headers?: Record<string, string>, body?: unknown) =>
    new Promise<T>((resolve, reject) => {
      const abort = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = setTimeout(() => {
        abort?.abort();
        reject({ code: 'network' });
      }, msFor(path));
      send<T>(method, path, headers, body, abort?.signal).then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
}

/** `work`, or `late` when it has not settled in time. The work itself goes on: nothing here cancels it. */
export function inTime<T, L>(work: Promise<T>, ms: number, late: L): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<L>((resolve) => {
    timer = setTimeout(() => resolve(late), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
