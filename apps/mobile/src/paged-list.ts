import type { CheckoutCall } from './checkout-flow';
import type { Paged } from './customer-flow';
import { UNREADABLE, errorInfo, placeRefused } from './error-info';
import { createStore } from './store';
import { createPageTrail } from './wallet/page-trail';

/**
 * A list of the customer's own records, newest first, read page by page (owner decision 84, Stage C7.1), free of
 * React Native so it runs in unit tests. It knows nothing of what a record is about.
 *
 * - What is shown stays while it is read again. A refresh reads from the newest record, page by page, until a page
 *   ends with a record that is shown: the older ones then stay below it. When so many are new that it has read as
 *   many records as were shown without that, or reaches its bound (`REFRESH_PAGES`), the newer records replace the
 *   ones shown. Those are not lost: Show more reads them again from the server. A refresh that fails replaces
 *   nothing, and leaves a warning (`stale`).
 * - Every answer is checked whole (`read`). One that cannot be used is a failed read.
 * - Try again asks for the page that failed from the same place. A place that leads back twice, or that the API
 *   refuses, is given up: the records stay, under the warning, and the next read starts from the newest one (owner
 *   decisions 66B and 66C).
 * - Only the latest read is applied. A session that is refused clears everything.
 * - Where records can still change (`isSettled`; owner decision 85), a refresh goes on past the first one it knows
 *   until no shown record below it can, within the same bounds. A record read by itself brings its own row up to
 *   date (`put`).
 */
export type PagedList<T extends { id: string }> = ReturnType<typeof createPagedList<T>>;

/** A first page, and the pages a refresh reads after it. */
const PAGE = 20;
const LONGER_PAGE = 50;
/** A refresh that never meets the records shown stops here, unless more were loaded. */
const REFRESH_PAGES = 4;

const empty = <T>(): Paged<T> => ({
  items: [],
  nextCursor: null,
  loading: false,
  error: null,
  loaded: false,
});

/** An answer's rows by ID, before it is checked. */
const rawRows = (answer: unknown, field: string) => {
  const rows = (answer as Record<string, unknown> | null)?.[field];
  return Array.isArray(rows) ? rows.map((row: { id?: unknown } | null) => ({ id: `${row?.id}` })) : [];
};

export function createPagedList<T extends { id: string }>(input: {
  call: CheckoutCall;
  path: string;
  /** The field of the answer that holds its rows. */
  field: string;
  /**
   * A page checked whole, or null when it cannot be believed. Its place: how many records of the same reading stand
   * above it, and how many are shown.
   */
  read: (
    answer: unknown,
    place: { above: number; shown: number },
  ) => { records: T[]; nextCursor: string | null } | null;
  /** The instant the list is ordered by. */
  at: (record: T) => string;
  /** Whether nothing of a record changes any more. Without it, none ever does. */
  isSettled?: (record: T) => boolean;
  /** The list was read from its newest record, and is about to be shown so: `first` is the answer of that page. */
  onRefreshed?: (first: unknown) => void;
}) {
  const { call, path, field, at, isSettled = () => true } = input;
  const store = createStore<Paged<T>>(empty());
  const state = store.get;
  let closed = false;
  /** The latest read: only its answer is applied. */
  let latest = 0;
  let trail = createPageTrail();
  /** It is read again when it is next in front. */
  let outdated = false;
  /** There is no place to continue from: it is read again from its start, all of it. */
  let placeless = false;

  const patch = (next: Partial<Paged<T>>) => {
    if (!closed) store.set({ ...state(), ...next });
  };
  /** Whether a page continues below the records before it, never above them. */
  const follows = (last: T | undefined, first: T | undefined) =>
    !last || !first || Date.parse(at(first)) <= Date.parse(at(last));

  const ask = (after: string | null, limit: number) =>
    call<{ nextCursor?: unknown }>(
      'GET',
      `${path}?limit=${limit}${after === null ? '' : `&cursor=${encodeURIComponent(after)}`}`,
    );
  function believed(answer: unknown, above: number) {
    const page = input.read(answer, { above, shown: state().items.length });
    if (!page) throw UNREADABLE;
    return page;
  }

  /** The read `mine` failed: what is shown stays, unless the session is no longer accepted. */
  function failed(mine: number, failure: unknown, next: (error: Paged<T>['error']) => Partial<Paged<T>>) {
    if (mine !== latest) return;
    const error = errorInfo(failure);
    if ((failure as { status?: unknown } | null)?.status !== 401)
      return patch({ loading: false, ...next(error) });
    forget();
    patch({ error });
  }
  function forget() {
    latest += 1;
    trail = createPageTrail();
    outdated = false;
    placeless = false;
    patch({ ...empty<T>(), stale: false });
  }

  /** Read the list from its newest record; see above. */
  async function refresh() {
    outdated = false;
    const mine = (latest += 1);
    const before = state();
    const kept = placeless ? [] : before.items;
    const places = new Map(kept.map(({ id }, index) => [id, index]));
    // As many pages as were loaded are read when they are needed, and never without end.
    const most = Math.max(REFRESH_PAGES, Math.ceil(before.items.length / LONGER_PAGE) + 1);
    patch({ loading: true, error: before.stale ? before.error : null });
    try {
      const fresh = new Map<string, T>();
      const next = createPageTrail();
      let cursor: string | null = null;
      let joined = -1;
      let first: unknown;
      for (let pages = 0; pages < most; pages += 1) {
        const answer = await ask(cursor, pages === 0 ? PAGE : LONGER_PAGE);
        const page = believed(answer, fresh.size);
        if (pages === 0) first = answer;
        if (mine !== latest || closed) return;
        const { records, nextCursor } = page;
        const above = [...fresh.values()].at(-1);
        if (pages > 0 && (next.leadsBack(nextCursor, records) || !follows(above, records[0])))
          throw UNREADABLE;
        next.follow({ rows: records, nextCursor });
        for (const record of records) fresh.set(record.id, record);
        cursor = nextCursor;
        joined = places.get(records.at(-1)?.id ?? '') ?? -1;
        if (cursor === null || !before.loaded) break;
        if (joined >= 0 ? kept.slice(joined + 1).every(isSettled) : fresh.size >= before.items.length) break;
      }
      // What lies below the records just read is as it was: a record never changes its place.
      const tail =
        cursor === null || joined < 0 ? [] : kept.slice(joined + 1).filter(({ id }) => !fresh.has(id));
      const items = [...fresh.values(), ...tail];
      // With a tail, the list continues where it already did.
      const nextCursor = tail.length > 0 ? before.nextCursor : cursor;
      trail = createPageTrail({ rows: items, nextCursor });
      placeless = false;
      input.onRefreshed?.(first);
      patch({ items, nextCursor, loading: false, error: null, loaded: true, stale: false });
    } catch (failure) {
      failed(mine, failure, (error) => ({ error, stale: state().loaded }));
    }
  }

  /** The next page; a failed one is asked for again from the same place. */
  async function more() {
    const { loading, nextCursor: after, stale, error: shown } = state();
    if (loading || after === null) return;
    const mine = (latest += 1);
    let givenUp = false;
    patch({ loading: true, error: stale ? shown : null });
    try {
      const answer = await ask(after, PAGE);
      if (mine !== latest || closed) return;
      if (trail.leadsBack(answer?.nextCursor, rawRows(answer, field))) {
        givenUp = trail.giveUp();
        throw UNREADABLE;
      }
      const { items } = state();
      const { records, nextCursor } = believed(answer, items.length);
      if (!follows(items.at(-1), records[0])) throw UNREADABLE;
      trail.follow({ rows: records, nextCursor });
      const known = new Set(items.map(({ id }) => id));
      const added = records.filter(({ id }) => !known.has(id));
      patch({ items: [...items, ...added], nextCursor, loading: false, error: stale ? shown : null });
    } catch (failure) {
      failed(mine, failure, (error) => {
        const over = givenUp || placeRefused(error ?? {}, after);
        if (over) placeless = true;
        return { error, ...(over && { nextCursor: null, stale: true }) };
      });
    }
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,
    refresh,
    more,
    /** Try again: the page that failed, or the whole list when what is shown may be out of date. */
    retry: () => (!state().loaded || state().stale ? refresh() : more()),
    /** It is read again when it is next in front. */
    markOutdated() {
      outdated = true;
    },
    /** A record as read by itself; a list read already on its way may be older, and is read again. */
    put(record: T) {
      const { items, loading } = state();
      if (loading) outdated = true;
      if (items.some(({ id }) => id === record.id))
        patch({ items: items.map((row) => (row.id === record.id ? record : row)) });
    },
    /** In front again after another screen: as it was left, unless it is out of date or was never read. */
    resume: () => (outdated || (!state().loaded && !state().loading) ? refresh() : Promise.resolve()),
    /** Left for another area: an answer still on its way is for nobody. */
    leave() {
      if (!state().loading) return;
      latest += 1;
      outdated = true;
      patch({ loading: false });
    },
    /** The session ended or changed: nothing of it stays, and no late answer brings it back. */
    dispose() {
      forget();
      closed = true;
    },
  };
}
