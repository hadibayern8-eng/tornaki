/**
 * A minimal observable value for `useSyncExternalStore`. The sign-in and cashier flows keep their
 * operational state here, outside React, so the language (presentation state, held by the
 * screen) is not an input to them and a language switch cannot restart them.
 */
export interface Store<S> {
  get(): S;
  set(next: S): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<S>(initial: S): Store<S> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
