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

/** What two answers say together, in whatever order they came: the later of each number. */
export const laterCounters = (known: NoticeCounters | null, read: NoticeCounters): NoticeCounters => ({
  arrived: Math.max(known?.arrived ?? 0, read.arrived),
  seen: Math.max(known?.seen ?? 0, read.seen),
});
