'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A list read page by page with the API's keyset cursor (owner decision 52, P05-08; data and API: "Paged
 * lists"). Every record is reachable: "Show more" appends the next page; a failed page keeps what is
 * shown and can be tried again with the same cursor. The list belongs to its `scope` (account, shop,
 * view): when the scope changes the list starts again, and a page answered for an earlier scope, or after
 * a reload, is dropped. Records already shown are never shown twice.
 */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface PagedList<T> {
  items: T[] | null;
  nextCursor: string | null;
  loading: boolean;
  error: unknown;
  /** True once the last page has been read. */
  done: boolean;
  more: () => Promise<void>;
  reload: () => Promise<void>;
}

export function usePagedList<T extends { id: string }>(
  scope: string,
  fetchPage: (cursor: string | null) => Promise<Page<T>>,
): PagedList<T> {
  const [state, setState] = useState<{
    items: T[] | null;
    nextCursor: string | null;
    loading: boolean;
    error: unknown;
    done: boolean;
  }>({ items: null, nextCursor: null, loading: true, error: null, done: false });
  const generation = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const current = useRef(state);
  current.current = state;

  const read = useCallback(async (fresh: boolean) => {
    const at = fresh ? ++generation.current : generation.current;
    const cursor = fresh ? null : current.current.nextCursor;
    if (!fresh && (current.current.loading || cursor === null)) return;
    setState((prev) => ({
      ...prev,
      ...(fresh ? { items: null, nextCursor: null, done: false } : {}),
      loading: true,
      error: null,
    }));
    try {
      const page = await fetchRef.current(cursor);
      if (at !== generation.current) return;
      setState((prev) => {
        const kept = fresh ? [] : (prev.items ?? []);
        const known = new Set(kept.map((item) => item.id));
        return {
          items: [...kept, ...page.items.filter((item) => !known.has(item.id))],
          nextCursor: page.nextCursor,
          loading: false,
          error: null,
          done: page.nextCursor === null,
        };
      });
    } catch (failure) {
      if (at !== generation.current) return;
      setState((prev) => ({ ...prev, loading: false, error: failure }));
    }
  }, []);

  useEffect(() => {
    void read(true);
    return () => {
      // A page still on its way belongs to the scope being left.
      generation.current += 1;
    };
  }, [scope, read]);

  return {
    ...state,
    more: () => read(false),
    reload: () => read(true),
  };
}
