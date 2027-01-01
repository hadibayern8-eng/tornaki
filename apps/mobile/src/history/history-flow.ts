import {
  continues,
  isAbout,
  readHistoryPage,
  readPurchaseRecord,
  standingOf,
  type HistoryPage,
  type HistoryRecord,
  type KnownRecord,
  type PurchaseRecord,
  type PurchaseRef,
} from '@tornaki/domain/history';
import type { CheckoutCall } from '../checkout-flow';
import type { Loadable, Paged } from '../customer-flow';
import { UNREADABLE, errorInfo, isLasting, placeRefused, type ErrorInfo } from '../error-info';
import { createStore } from '../store';
import { createPageTrail } from '../wallet/page-trail';

/**
 * The customer's history (owner decision 82), free of React Native so it runs in unit tests: the list, and the
 * pages of one purchase over it. It is the only owner of both; customer-flow.ts decides when it is in front.
 *
 * - The list stays while it is read again. A refresh reads from the newest record until it meets what was read
 *   before, and further only while a purchase below still waits for its payment, so what was loaded stays loaded.
 *   One that fails changes nothing but a warning.
 * - Every answer is checked whole (`@tornaki/domain/history`). One that cannot be used is a failed read.
 * - A place that leads back twice, or that the API refuses, is given up: the records stay, under a warning, and
 *   the next read starts from the newest one (as the wallet does; owner decisions 66B and 66C).
 * - A record is its kind and its ID together. How a purchase stands has one rule (`standingOf`; owner decision
 *   82A, C6-01) and one memory, `settled`, for the list and the page alike: once completed or cancelled it never
 *   waits again, and never turns into the other. An old page of it is asked for once more, and is then a failed
 *   read; it is never shown under a newer state.
 * - A page is about the record it was opened from (`isAbout`), and a newer answer keeps what nobody can change
 *   (`continues`; C6-03). One that does not is a failed read.
 * - A session that is refused clears everything, and what was asked for before it brings nothing back (C6-04).
 * - One purchase serves its own page, its changes and its original terms. A page that fails to be read again keeps
 *   what it showed.
 * - A notice opens the one change it names, with no list under it (`alone`; owner decision 84, C7-R08 to R10):
 *   nothing of the list is read for it, and Back from it leaves the history.
 */
export type HistoryScreen =
  | { kind: 'purchase' }
  /** All changes of the purchase, when there is more than one. */
  | { kind: 'changes' }
  | { kind: 'change'; changeId: string }
  | { kind: 'terms' };

/** The purchase shown. One read again keeps what it showed: `stale` says why that failed. */
export type ShownPurchase = Loadable<PurchaseRecord> & { reading?: boolean; stale?: ErrorInfo };

export interface HistoryState {
  list: Paged<HistoryRecord>;
  /** The pages over the list, the last one in front; all of one purchase. None: the list is in front. */
  pages: HistoryScreen[];
  /** The purchase the pages are about. */
  open: PurchaseRef | null;
  purchase: ShownPurchase | null;
  /** The pages were opened from another place, and no list lies under them. */
  alone: boolean;
}

export type HistoryFlow = ReturnType<typeof createHistoryFlow>;

/** A first page, and the pages a refresh reads after it. */
const PAGE = 20;
const LONGER_PAGE = 50;
/** A refresh that never meets the records shown stops here, unless more were loaded (four pages: 170 records). */
const REFRESH_PAGES = 4;

const EMPTY: HistoryState = {
  list: { items: [], nextCursor: null, loading: false, error: null, loaded: false },
  pages: [],
  open: null,
  purchase: null,
  alone: false,
};

const rowsOf = (records: readonly HistoryRecord[]) => records.map(({ identity }) => ({ id: identity }));
/** An answer's rows by identity, before it is checked. */
const rawRows = (answer: unknown) => {
  const items = (answer as { items?: unknown } | null)?.items;
  return Array.isArray(items)
    ? items.map((item: { kind?: unknown; id?: unknown } | null) => ({ id: `${item?.kind}:${item?.id}` }))
    : [];
};
/** Whether a page continues below the records before it, never above them. */
const follows = (last: HistoryRecord | undefined, first: HistoryRecord | undefined) =>
  !last || !first || Date.parse(first.at) <= Date.parse(last.at);
const isSame = (a: PurchaseRef | null, b: PurchaseRef) => a?.kind === b.kind && a.id === b.id;
const isPage = (a: HistoryScreen, b: HistoryScreen) =>
  a.kind === b.kind && (a.kind !== 'change' || (b.kind === 'change' && a.changeId === b.changeId));

export function createHistoryFlow({ call }: { call: CheckoutCall }) {
  const store = createStore<HistoryState>(EMPTY);
  const state = store.get;
  let closed = false;
  /** The latest read of each: only its answer is applied. */
  let listRead = 0;
  let purchaseRead = 0;
  let trail = createPageTrail();
  /** What is to be read again when it is next in front. */
  const outdated = { list: false, purchase: false };
  /** The list has no place to continue from: it is read again from its start, all of it. */
  let placeless = false;
  /** Purchases known to be completed or cancelled. */
  const settled = new Map<string, HistoryRecord['state']>();
  /** The record the pages were opened from. */
  let opened: KnownRecord | null = null;

  const patch = (next: Partial<HistoryState>) => {
    if (!closed) store.set({ ...state(), ...next });
  };
  const patchList = (next: Partial<HistoryState['list']>) => patch({ list: { ...state().list, ...next } });

  /** The records with every purchase at least as far as it was known to be; refused when one cannot be. */
  function upToDate(records: HistoryRecord[]): HistoryRecord[] {
    const standing = ({ identity, state: said }: HistoryRecord) =>
      said === null ? 'current' : standingOf(settled.get(identity), said);
    // Before anything of them is kept.
    if (records.some((record) => standing(record) === 'contradiction')) throw UNREADABLE;
    return records.map((record) => {
      if (standing(record) === 'outdated') return { ...record, state: settled.get(record.identity) ?? null };
      if (record.state !== null && record.state !== 'waiting') settled.set(record.identity, record.state);
      return record;
    });
  }

  /** The session is no longer accepted: nothing private stays on screen. */
  const signedOut = (failure: unknown) => (failure as { status?: unknown } | null)?.status === 401;
  function forget(error: ErrorInfo) {
    listRead += 1;
    purchaseRead += 1;
    settled.clear();
    opened = null;
    placeless = false;
    outdated.list = false;
    outdated.purchase = false;
    trail = createPageTrail();
    patch({ ...EMPTY, list: { ...EMPTY.list, error } });
  }

  async function readPage(after: string | null, limit: number): Promise<HistoryPage> {
    const cursor = after === null ? '' : `&cursor=${encodeURIComponent(after)}`;
    const answer = await call<unknown>('GET', `/v1/me/history?limit=${limit}${cursor}`);
    const page = readHistoryPage(answer);
    if (!page) throw UNREADABLE;
    return page;
  }

  /**
   * A purchase on screen that the list now knows to be further is read again. One on its way is not asked for
   * twice: its answer is held against what the list said.
   */
  function agreeWithList() {
    const { purchase, open } = state();
    if (purchase?.status !== 'ready' || purchase.reading || purchase.value.state !== 'waiting' || !open)
      return;
    if (settled.has(`purchase:${open.id}`)) void readPurchase();
  }

  /** Read the list from its newest record; see above. */
  async function refreshList() {
    outdated.list = false;
    const read = (listRead += 1);
    const { list: before } = state();
    const kept = placeless ? [] : before.items;
    const places = new Map(kept.map(({ identity }, index) => [identity, index]));
    // As many pages as were loaded are read when they are needed, and never without end.
    const most = Math.max(REFRESH_PAGES, Math.ceil(before.items.length / LONGER_PAGE) + 1);
    patchList({ loading: true, error: before.stale ? before.error : null });
    try {
      const fresh = new Map<string, HistoryRecord>();
      let next = createPageTrail();
      let cursor: string | null = null;
      let joined = -1;
      for (let pages = 0; pages < most; pages += 1) {
        const page: HistoryPage = await readPage(cursor, pages === 0 ? PAGE : LONGER_PAGE);
        if (read !== listRead || closed) return;
        const rows = rowsOf(page.records);
        const above = [...fresh.values()].at(-1);
        if (pages > 0 && (next.leadsBack(page.nextCursor, rows) || !follows(above, page.records[0])))
          throw UNREADABLE;
        if (pages === 0) next = createPageTrail({ rows, nextCursor: page.nextCursor });
        else next.follow({ rows, nextCursor: page.nextCursor });
        for (const record of page.records) fresh.set(record.identity, record);
        cursor = page.nextCursor;
        joined = places.get(page.records.at(-1)?.identity ?? '') ?? -1;
        if (cursor === null || !before.loaded) break;
        const open = kept.slice(joined + 1).some(({ state: stands }) => stands === 'waiting');
        if (joined >= 0 ? !open : fresh.size >= before.items.length) break;
      }
      const newest = upToDate([...fresh.values()]);
      // What lies below the records just read is as it was: a record never changes its place.
      const tail = cursor === null || joined < 0 ? [] : kept.slice(joined + 1);
      const items = [...newest, ...tail.filter(({ identity }) => !fresh.has(identity))];
      // With a tail, the list continues where it already did.
      const nextCursor = tail.length > 0 ? before.nextCursor : cursor;
      trail = createPageTrail({ rows: rowsOf(items), nextCursor });
      placeless = false;
      patch({ list: { items, nextCursor, loading: false, error: null, loaded: true } });
      agreeWithList();
    } catch (failure) {
      if (read !== listRead) return;
      if (signedOut(failure)) return forget(errorInfo(failure));
      const { list } = state();
      patchList({ loading: false, error: errorInfo(failure), stale: list.loaded });
    }
  }

  /** The next page of the list; a failed one is asked for again from the same place. */
  async function more() {
    const { list } = state();
    const after = list.nextCursor;
    if (list.loading || after === null) return;
    const read = (listRead += 1);
    let givenUp = false;
    patchList({ loading: true, error: list.stale ? list.error : null });
    try {
      const cursor = encodeURIComponent(after);
      const answer = await call<{ nextCursor?: unknown }>(
        'GET',
        `/v1/me/history?limit=${PAGE}&cursor=${cursor}`,
      );
      if (read !== listRead || closed) return;
      if (trail.leadsBack(answer?.nextCursor, rawRows(answer))) {
        givenUp = trail.giveUp();
        throw UNREADABLE;
      }
      const page = readHistoryPage(answer);
      const { items } = state().list;
      if (!page || !follows(items.at(-1), page.records[0])) throw UNREADABLE;
      trail.follow({ rows: rowsOf(page.records), nextCursor: page.nextCursor });
      const known = new Set(items.map(({ identity }) => identity));
      const added = upToDate(page.records).filter(({ identity }) => !known.has(identity));
      // A record told again may have brought one above it up to date.
      const all = [...upToDate(items), ...added];
      patchList({ items: all, nextCursor: page.nextCursor, loading: false });
      agreeWithList();
    } catch (failure) {
      if (read !== listRead) return;
      if (signedOut(failure)) return forget(errorInfo(failure));
      const error = errorInfo(failure);
      const over = givenUp || placeRefused(error, after);
      if (over) placeless = true;
      patchList({ loading: false, error, ...(over && { nextCursor: null, stale: true }) });
    }
  }

  /**
   * Read the purchase of the pages shown; what was shown of it stays meanwhile. `again`: the answer before this
   * one was older than the list.
   */
  async function readPurchase(again = false): Promise<void> {
    const { open, purchase: before } = state();
    if (!open) return;
    outdated.purchase = false;
    const read = (purchaseRead += 1);
    patch({ purchase: before?.status === 'ready' ? { ...before, reading: true } : { status: 'loading' } });
    try {
      const answer = await call<unknown>('GET', `/v1/me/history/purchases/${open.kind}/${open.id}`);
      if (read !== purchaseRead || closed) return;
      const value = readPurchaseRecord(answer, open);
      const changes = new Set(value?.changes.map(({ id }) => id));
      const { purchase: shown, pages } = state();
      // The change a page is about belongs to its purchase, or the two answers contradict each other.
      if (
        !value ||
        pages.some((page) => page.kind === 'change' && !changes.has(page.changeId)) ||
        (opened && !isAbout(value, opened)) ||
        (shown?.status === 'ready' && !continues(value, shown.value))
      )
        throw UNREADABLE;
      const identity = `${open.kind === 'sale' ? 'purchase' : 'outage_purchase'}:${open.id}`;
      const standing = standingOf(settled.get(identity), value.state);
      if (standing === 'outdated' && !again) return readPurchase(true);
      if (standing !== 'current') throw UNREADABLE;
      if (value.state !== 'waiting') settled.set(identity, value.state);
      const { list } = state();
      const items = list.items.map((row) =>
        row.identity === identity ? { ...row, state: value.state } : row,
      );
      patch({ purchase: { status: 'ready', value }, list: { ...list, items } });
    } catch (failure) {
      if (read !== purchaseRead) return;
      const error = errorInfo(failure);
      if (signedOut(failure)) return forget(error);
      const { purchase: shown } = state();
      if (shown?.status === 'ready' && !isLasting(failure))
        return patch({ purchase: { ...shown, reading: false, stale: error } });
      patch({ purchase: { status: 'error', error, ...(isLasting(failure) && { lasting: true }) } });
    }
  }

  /** Put a page in front; one already under it is returned to, so the pages never pile up. */
  function show(page: HistoryScreen) {
    const { pages } = state();
    const at = pages.findIndex((entry) => isPage(entry, page));
    patch({ pages: at < 0 ? [...pages, page] : pages.slice(0, at + 1) });
  }
  function leavePages() {
    purchaseRead += 1;
    opened = null;
    patch({ pages: [], open: null, purchase: null, alone: false });
  }
  /** The list in front, as it was left. */
  function closePages() {
    // Opened from elsewhere, the list was not read for these pages.
    const unread = state().alone;
    leavePages();
    if (unread || outdated.list) void refreshList();
  }
  const ready = () => {
    const { purchase } = state();
    return purchase?.status === 'ready' ? purchase.value : null;
  };

  return {
    getState: store.get,
    subscribe: store.subscribe,
    /** The list in front, read again. */
    openList() {
      leavePages();
      return refreshList();
    },
    /** Read what is in front again. */
    refresh() {
      if (state().pages.length === 0) return refreshList();
      // The list under the page is read when it is shown again.
      outdated.list = true;
      return readPurchase();
    },
    /** In front again after another screen: as it was left, unless the app was away meanwhile. */
    resume() {
      const listed = state().pages.length === 0;
      if (listed) return outdated.list ? refreshList() : Promise.resolve();
      return outdated.purchase ? readPurchase() : Promise.resolve();
    },
    /** It is read again when it is next in front. */
    markOutdated() {
      outdated.list = true;
      outdated.purchase = true;
    },
    /** The purchase of a row, or the change a row is about; `alone` when it is not a row of this list. */
    openRecord(record: KnownRecord, alone = false) {
      const { kind, id, purchase } = record;
      if (!purchase) return Promise.resolve();
      opened = record;
      const change = kind === 'return' || kind === 'correction' || kind === 'return_correction';
      const { purchase: shown, open } = state();
      const kept = isSame(open, purchase) && shown?.status === 'ready' ? shown : null;
      patch({
        pages: [change ? { kind: 'change', changeId: id } : { kind: 'purchase' }],
        open: purchase,
        purchase: kept,
        alone,
      });
      return readPurchase();
    },
    openPurchase: () => show({ kind: 'purchase' }),
    openChange: (changeId: string) => show({ kind: 'change', changeId }),
    openTerms: () => show({ kind: 'terms' }),
    /** The one change of the purchase, or the list of them. */
    openChanges() {
      const changes = ready()?.changes ?? [];
      const only = changes.length === 1 ? changes[0] : undefined;
      show(only ? { kind: 'change', changeId: only.id } : { kind: 'changes' });
    },
    /** Back to the list from any page. */
    showList: () => closePages(),
    /** Left for another place: its pages are closed, and no late answer opens them again. */
    leave: leavePages,
    /** One page back; false when nothing of the history lies under the page in front. */
    back(): boolean {
      const { pages, alone } = state();
      if (pages.length === 0 || (alone && pages.length === 1)) return false;
      const left = pages.slice(0, -1);
      if (left.length > 0) patch({ pages: left });
      else closePages();
      return true;
    },
    more,
    /** Try again: the page that failed, or the whole list when what is shown may be out of date. */
    retry() {
      const { list, pages } = state();
      if (pages.length > 0) return readPurchase();
      return !list.loaded || list.stale ? refreshList() : more();
    },
    /** The session ended or changed: nothing of it stays, and no late answer brings it back. */
    dispose() {
      settled.clear();
      patch(EMPTY);
      closed = true;
      listRead += 1;
      purchaseRead += 1;
    },
  };
}
