import { isoWeekdayOf, localDateOf, localSecondsOf } from '../programs/zoned-time.js';

/**
 * Weekly shop opening hours in the shop's own IANA zone (owner decision 59, D15; docs/decisions/0022,
 * section 3.1; docs/architecture/data-api.md, `shop_opening_hours`). Pure: validation, a canonical order and
 * the open-at check. The database guards the same invariants (0015_phase06_foundations).
 *
 * - A period belongs to the ISO weekday it opens on (1 = Monday … 7 = Sunday).
 * - `closesAt` earlier than `opensAt` runs past midnight into the next day; Sunday runs into Monday.
 * - `closesAt` of `24:00` closes at the end of the day.
 * - Equal times are refused: "09:00 to 09:00" could mean closed or open all day. Open all day is
 *   `00:00`–`24:00` (proposed interpretation, decision 59 report; no customer-facing rule existed).
 * - A weekday with no period is closed. At most 3 periods a day; no two periods overlap anywhere in the
 *   week, across midnight and from Sunday into Monday included.
 * - A shop with no hours at all is "not configured": rules that need opening hours treat it as never open.
 * - Wall-clock based: on a DST day a period simply covers the wall times that occur. Holidays and exceptional
 *   dates are not modelled.
 */
export const MAX_PERIODS_PER_DAY = 3;
export const WEEK_MINUTES = 7 * 1440;

export interface OpeningPeriod {
  weekday: number;
  opensAt: string;
  closesAt: string;
}

export type OpeningPeriodProblem =
  | 'invalid_weekday'
  | 'invalid_opens_at'
  | 'invalid_closes_at'
  | 'equal_times'
  | 'too_many_periods'
  | 'overlap';

export interface OpeningHoursProblem {
  /** The index of the period in the submitted list. */
  index: number;
  problem: OpeningPeriodProblem;
  /** For `overlap`, the index of the other period. */
  with?: number;
}

const OPENS = /^([01]\d|2[0-3]):([0-5]\d)$/;
const CLOSES = /^(([01]\d|2[0-3]):([0-5]\d)|24:00)$/;

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Weekly minutes `[start, end)` of a valid period; `end` may pass the week's end (Sunday into Monday). */
export function weeklyRange(period: OpeningPeriod): { start: number; end: number } {
  const opens = minutesOf(period.opensAt);
  const closes = minutesOf(period.closesAt);
  const start = (period.weekday - 1) * 1440 + opens;
  return { start, end: start + (closes > opens ? closes - opens : closes + 1440 - opens) };
}

export const isOvernight = (period: OpeningPeriod) => minutesOf(period.closesAt) < minutesOf(period.opensAt);

function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return [-WEEK_MINUTES, 0, WEEK_MINUTES].some((shift) => a.start < b.end + shift && b.start + shift < a.end);
}

/** Every problem of a whole-week replacement; empty when the week may be stored as given. */
export function openingHoursProblems(periods: readonly OpeningPeriod[]): OpeningHoursProblem[] {
  const problems: OpeningHoursProblem[] = [];
  const valid: { index: number; period: OpeningPeriod }[] = [];
  periods.forEach((period, index) => {
    const before = problems.length;
    if (!Number.isInteger(period.weekday) || period.weekday < 1 || period.weekday > 7)
      problems.push({ index, problem: 'invalid_weekday' });
    if (typeof period.opensAt !== 'string' || !OPENS.test(period.opensAt))
      problems.push({ index, problem: 'invalid_opens_at' });
    if (typeof period.closesAt !== 'string' || !CLOSES.test(period.closesAt))
      problems.push({ index, problem: 'invalid_closes_at' });
    if (problems.length === before && minutesOf(period.opensAt) === minutesOf(period.closesAt))
      problems.push({ index, problem: 'equal_times' });
    if (problems.length === before) valid.push({ index, period });
  });
  const perDay = new Map<number, number[]>();
  for (const { index, period } of valid)
    perDay.set(period.weekday, [...(perDay.get(period.weekday) ?? []), index]);
  for (const indexes of perDay.values())
    if (indexes.length > MAX_PERIODS_PER_DAY)
      for (const index of indexes.slice(MAX_PERIODS_PER_DAY))
        problems.push({ index, problem: 'too_many_periods' });
  for (let i = 0; i < valid.length; i += 1)
    for (let j = i + 1; j < valid.length; j += 1) {
      const a = valid[i] as { index: number; period: OpeningPeriod };
      const b = valid[j] as { index: number; period: OpeningPeriod };
      if (overlaps(weeklyRange(a.period), weeklyRange(b.period)))
        problems.push({ index: b.index, problem: 'overlap', with: a.index });
    }
  return problems.sort((x, y) => x.index - y.index || x.problem.localeCompare(y.problem));
}

/** The canonical order: by weekday, then opening time. */
export function canonicalWeek(periods: readonly OpeningPeriod[]): OpeningPeriod[] {
  return [...periods]
    .map((period) => ({ weekday: period.weekday, opensAt: period.opensAt, closesAt: period.closesAt }))
    .sort((a, b) => a.weekday - b.weekday || minutesOf(a.opensAt) - minutesOf(b.opensAt));
}

/** A stable text of the week, the input of its revision digest (computed by the API). */
export function canonicalWeekText(periods: readonly OpeningPeriod[]): string {
  return canonicalWeek(periods)
    .map((period) => `${period.weekday}/${period.opensAt}-${period.closesAt}`)
    .join(';');
}

export type OpenState = 'open' | 'closed' | 'not_configured';

/**
 * Whether the shop is open at an instant, in its own zone. A shop with no hours is `not_configured`, which
 * every rule needing opening hours must treat as closed (fail closed).
 */
export function openStateAt(periods: readonly OpeningPeriod[], zone: string, instant: Date): OpenState {
  if (periods.length === 0) return 'not_configured';
  const weekday = isoWeekdayOf(localDateOf(instant, zone));
  const minute = Math.floor(localSecondsOf(instant, zone) / 60);
  const now = (weekday - 1) * 1440 + minute;
  for (const period of periods) {
    const range = weeklyRange(period);
    if ([0, WEEK_MINUTES].some((shift) => now + shift >= range.start && now + shift < range.end))
      return 'open';
  }
  return 'closed';
}
