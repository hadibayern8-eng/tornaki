import {
  laterCounters,
  readNoticeCounters,
  readNoticesPage,
  type NoticeCounters,
} from '@tornaki/domain/notices';
import type { CheckoutCall } from '../checkout-flow';
import { createStore } from '../store';

/**
 * Whether the customer has new notices (owner decision 87, C8-D06 to D08), free of React Native. The account
 * remembers it on the server, as two numbers: how many notices arrived, and how many of them it was shown.
 *
 * - Every answer that carries the numbers only ever raises them here, so a late or older one takes nothing back.
 * - Only the list on screen clears the mark: after it was read and shown, the number that came with that very
 *   reading is reported, once. Notices that arrived later stay new. A read in the background, Home's own question,
 *   a failed read or a damaged answer report nothing.
 * - The mark goes when the server confirmed it. A report that fails leaves it; it is not sent again by itself, but
 *   with the next successful reading of the list.
 * - An API from before the numbers, or numbers that cannot be believed, say nothing: no mark, and no claim that
 *   nothing is new.
 * - Nothing here depends on marketing choices or on the phone's permission for notifications.
 */
export type NoticeMark = ReturnType<typeof createNoticeMark>;

export const SEEN_PATH = '/v1/me/notices/seen';

export function createNoticeMark({ call }: { call: CheckoutCall }) {
  /** Null while nothing is known. */
  const store = createStore<NoticeCounters | null>(null);
  let closed = false;
  /** The number that came with the list as it was last read, until it is reported. */
  let pending: number | null = null;
  /** Incremented when the session is refused: an answer from before brings nothing back. */
  let era = 0;

  function observe(answer: unknown): NoticeCounters | null {
    const counters = readNoticeCounters(answer);
    if (closed || !counters) return null;
    const next = laterCounters(store.get(), counters);
    const known = store.get();
    if (known?.arrived !== next.arrived || known.seen !== next.seen) store.set(next);
    return counters;
  }
  function failed(failure: unknown) {
    // The session is no longer accepted: nothing of the account stays.
    if (!closed && (failure as { status?: unknown } | null)?.status === 401) forget();
  }
  function forget() {
    era += 1;
    pending = null;
    store.set(null);
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,
    /** Home's own question: the smallest page. It changes nothing on the server, and a failure changes nothing here. */
    async read(): Promise<void> {
      const asked = era;
      try {
        const answer = await call<unknown>('GET', '/v1/me/notices?limit=1');
        if (asked === era && readNoticesPage(answer)) observe(answer);
      } catch (failure) {
        if (asked === era) failed(failure);
      }
    },
    /** The list was read from its newest notice, whole: `answer` is its first page. */
    listRead(answer: unknown) {
      pending = observe(answer)?.arrived ?? null;
    },
    /** The list as last read is on screen. */
    async shown(): Promise<void> {
      const arrived = pending;
      pending = null;
      if (closed || arrived === null || arrived <= (store.get()?.seen ?? 0)) return;
      const asked = era;
      try {
        const answer = await call<unknown>('PUT', SEEN_PATH, undefined, { arrived });
        if (asked === era) observe(answer);
      } catch (failure) {
        if (asked === era) failed(failure);
      }
    },
    /** The session ended or changed. */
    dispose() {
      forget();
      closed = true;
    },
  };
}

export const hasNew = (counters: NoticeCounters | null): boolean =>
  counters !== null && counters.arrived > counters.seen;
