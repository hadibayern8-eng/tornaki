import { localDateOf, startOfLocalDate, startOfNextLocalDate } from '../programs/zoned-time.js';
import { AUTHORIZATION_GUARD_MS, EXPOSURE_DAY_MINIMUM_MS } from './limits.js';

/**
 * Customer exposure days (docs/decisions/0022, section 8.4; P06-04, decision 58; accepted with decision 59).
 * The accounting window of the daily marketing allowance:
 *
 * 1. one exposure day at a time: rows never overlap;
 * 2. none is shorter than 23 hours: a remainder left by a change of zone is absorbed into the next local
 *    date instead of becoming a short day with a fresh allowance (23 and 25 hour DST days are ordinary);
 * 3. a row's zone is fixed when it opens: a zone report or a device switch affects only the next row;
 * 4. consumption belongs to the row open at authorization and is never moved (the caller's concern).
 *
 * Pure: the clock, the zone and the previous row's end are parameters. Which zone is authoritative is the
 * caller's (P06-D06, recommended option (a) accepted by decision 59: the newest valid device report).
 */
export interface ExposureDay {
  startsAt: Date;
  endsAt: Date;
  /** The IANA zone the row was opened in. */
  zone: string;
  /** The local date (in `zone`) of the row's last instant: a label for reports, not a key. */
  localDate: string;
}

const lastInstantLabel = (end: Date, zone: string) => localDateOf(new Date(end.getTime() - 1), zone);

/** The first start of a local date in the zone at or after `instant`. */
function firstDateStartAtOrAfter(instant: Date, zone: string): Date {
  const date = localDateOf(instant, zone);
  const start = startOfLocalDate(date, zone);
  if (start && start.getTime() === instant.getTime()) return start;
  return startOfNextLocalDate(date, zone);
}

/**
 * The exposure day to open at `now` when no row contains it:
 *
 *     start = max(previous row's end, first instant of the local date of now in zone)
 *     end   = the first start of a local date in zone that is at least start + 23 h
 *
 * Throws when `now` is still inside the previous row (the caller must use that row).
 */
export function openExposureDay(input: { now: Date; zone: string; previousEnd: Date | null }): ExposureDay {
  const { now, zone, previousEnd } = input;
  if (previousEnd && now.getTime() < previousEnd.getTime())
    throw new RangeError('The previous exposure day is still open');
  const today = startOfLocalDate(localDateOf(now, zone), zone);
  if (!today) throw new RangeError('The current local date has no start');
  const startsAt = new Date(Math.max(previousEnd?.getTime() ?? Number.NEGATIVE_INFINITY, today.getTime()));
  const endsAt = firstDateStartAtOrAfter(new Date(startsAt.getTime() + EXPOSURE_DAY_MINIMUM_MS), zone);
  return { startsAt, endsAt, zone, localDate: lastInstantLabel(endsAt, zone) };
}

/**
 * The corrected-away decision 57 rule, kept only as the negative control of the tests (ADR 0022, 8.4):
 * a day opened after a change of zone ended at the next local midnight of the new zone, however soon.
 * Never use it for accounting.
 */
export function decision57ExposureDay(input: {
  now: Date;
  zone: string;
  previousEnd: Date | null;
}): ExposureDay {
  const { now, zone, previousEnd } = input;
  const today = startOfLocalDate(localDateOf(now, zone), zone) as Date;
  const startsAt = new Date(Math.max(previousEnd?.getTime() ?? Number.NEGATIVE_INFINITY, today.getTime()));
  const endsAt = startOfNextLocalDate(localDateOf(startsAt, zone), zone);
  return { startsAt, endsAt, zone, localDate: lastInstantLabel(endsAt, zone) };
}

/** Whether `instant` belongs to the day: `[startsAt, endsAt)`. */
export function exposureDayContains(day: Pick<ExposureDay, 'startsAt' | 'endsAt'>, instant: Date): boolean {
  return instant.getTime() >= day.startsAt.getTime() && instant.getTime() < day.endsAt.getTime();
}

/**
 * Within the last 2 minutes of an open day authorization defers its reservations to the day's end, so a
 * dispatch is rarely authorized just before a boundary (ADR 0022, 8.4).
 */
export function inAuthorizationGuard(day: Pick<ExposureDay, 'endsAt'>, now: Date): boolean {
  return now.getTime() >= day.endsAt.getTime() - AUTHORIZATION_GUARD_MS;
}

/** A lease (one provider call) is allowed only while its dispatch's exposure day is open. */
export function leaseAllowedInDay(day: Pick<ExposureDay, 'endsAt'>, now: Date): boolean {
  return now.getTime() < day.endsAt.getTime();
}

/** A retry may be scheduled only before both the window's end and its exposure day's end. */
export function retryAllowed(input: { notBefore: Date; windowEnd: Date; dayEnd: Date }): boolean {
  const at = input.notBefore.getTime();
  return at < input.windowEnd.getTime() && at < input.dayEnd.getTime();
}
