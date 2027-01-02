import { isCount, isObject } from '../answer-checks.js';

/**
 * How many notices an account received and how many of them it was shown (owner decision 87, C8-D07 and C8-D08), as
 * `GET /v1/me/notices` and `PUT /v1/me/notices/seen` return them. Neither number ever goes back on the server.
 */
export interface NoticeCounters {
  arrived: number;
  seen: number;
}

/**
 * The two numbers of an answer, or null when it does not say: an API from before decision 87, or numbers that cannot
 * be believed. Nothing is concluded from null, neither that something is new nor that nothing is.
 */
export function readNoticeCounters(value: unknown): NoticeCounters | null {
  if (!isObject(value)) return null;
  const { arrived, seen } = value;
  if (!isCount(arrived) || !isCount(seen) || seen > arrived) return null;
  return { arrived, seen };
}

/** Where a page of the notices stands; nothing of it for the first page of a list not shown yet. */
export interface NoticesPlace {
  /** Notices of the same list above this page; 0 is the first page. */
  above?: number;
  /** Notices the app shows already, in whatever place. */
  shown?: number;
}

/**
 * Whether the numbers that came with a page can be true of it (decision 87A, C8-02). The API reads both at one moment,
 * counts every notice once and never removes one. So all that are known have arrived, and one more when another page
 * follows. A first page with nothing after it has them all. Below it that is not so: notices that arrived since stand
 * above, and only the number tells of them.
 */
export function countsPage(
  { arrived }: NoticeCounters,
  { records, nextCursor }: { records: readonly unknown[]; nextCursor: string | null },
  { above = 0, shown = 0 }: NoticesPlace,
): boolean {
  const told = above + records.length;
  if (arrived < Math.max(shown, nextCursor === null ? told : told + 1)) return false;
  return above > 0 || nextCursor !== null || arrived === told;
}

/** What two answers say together, in whatever order they came: the later of each number. */
export const laterCounters = (known: NoticeCounters | null, read: NoticeCounters): NoticeCounters => ({
  arrived: Math.max(known?.arrived ?? 0, read.arrived),
  seen: Math.max(known?.seen ?? 0, read.seen),
});
