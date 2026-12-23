import {
  canonicalWeekText,
  openingHoursProblems,
  type OpeningHoursProblem,
  type OpeningPeriod,
} from '@tornaki/domain/retail';
import { toAsciiDigits } from '@tornaki/i18n';

/**
 * The shop form's weekly opening hours (owner decision 59, D15). Pure, so the form's rules are tested
 * without a browser: the form keeps each weekday's periods as typed; the request is the whole week in the
 * domain's shape, checked by the same validation the API applies.
 */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface PeriodDraft {
  opensAt: string;
  closesAt: string;
}

export type WeekDraft = Record<Weekday, PeriodDraft[]>;

export interface OpeningHoursView {
  shopId: string;
  timeZone: string;
  configured: boolean;
  revision: string;
  periods: OpeningPeriod[];
}

export const emptyWeek = (): WeekDraft => ({ 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] });

export function draftOf(view: Pick<OpeningHoursView, 'periods'>): WeekDraft {
  const week = emptyWeek();
  for (const period of view.periods)
    if ((WEEKDAYS as readonly number[]).includes(period.weekday))
      week[period.weekday as Weekday].push({ opensAt: period.opensAt, closesAt: period.closesAt });
  return week;
}

/** Western digits, `٫`/`.`/`h` read as `:`, surrounding spaces removed; "9:00" becomes "09:00". */
export function normalizedTime(value: string): string {
  const ascii = toAsciiDigits(value.trim()).replace(/[٫.h]/g, ':');
  const match = /^(\d{1,2}):(\d{2})$/.exec(ascii);
  return match ? `${(match[1] as string).padStart(2, '0')}:${match[2]}` : ascii;
}

/** The request periods in weekday order, and where each came from in the form. */
export function periodsOf(week: WeekDraft): {
  periods: OpeningPeriod[];
  origin: { weekday: Weekday; index: number }[];
} {
  const periods: OpeningPeriod[] = [];
  const origin: { weekday: Weekday; index: number }[] = [];
  for (const weekday of WEEKDAYS)
    week[weekday].forEach((period, index) => {
      periods.push({
        weekday,
        opensAt: normalizedTime(period.opensAt),
        closesAt: normalizedTime(period.closesAt),
      });
      origin.push({ weekday, index });
    });
  return { periods, origin };
}

/** The problems of the week, keyed `weekday:index` for display beside each period. */
export function problemsByPeriod(
  week: WeekDraft,
  problems: readonly OpeningHoursProblem[] = openingHoursProblems(periodsOf(week).periods),
): Map<string, OpeningHoursProblem['problem'][]> {
  const { origin } = periodsOf(week);
  const byPeriod = new Map<string, OpeningHoursProblem['problem'][]>();
  for (const problem of problems) {
    const from = origin[problem.index];
    if (!from) continue;
    const key = `${from.weekday}:${from.index}`;
    byPeriod.set(key, [...(byPeriod.get(key) ?? []), problem.problem]);
  }
  return byPeriod;
}

/** Whether a period runs past midnight into the next day. */
export function overnight(period: PeriodDraft): boolean {
  const opens = normalizedTime(period.opensAt);
  const closes = normalizedTime(period.closesAt);
  return /^\d{2}:\d{2}$/.test(opens) && /^\d{2}:\d{2}$/.test(closes) && closes !== '24:00' && closes < opens;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Whether an answer is a complete opening-hours view of this shop (owner decision 60, D4; P06-08; the
 * convention of owner decision 53, P05-16): the same shop, a zone, a 16-digit revision, and a week the
 * domain accepts, with `configured` matching it. Used for reads and saves alike: anything else (empty, cut
 * off, malformed, or another shop's week) is never shown, and never ends a save without a confirmed result.
 */
export function isOpeningHoursView(value: unknown, shopId: string): value is OpeningHoursView {
  if (!isRecord(value) || !Array.isArray(value.periods)) return false;
  const periods = value.periods as unknown[];
  return (
    value.shopId === shopId &&
    typeof value.timeZone === 'string' &&
    value.timeZone.length > 0 &&
    typeof value.revision === 'string' &&
    /^[0-9a-f]{16}$/.test(value.revision) &&
    periods.every(
      (period) =>
        isRecord(period) &&
        typeof period.weekday === 'number' &&
        typeof period.opensAt === 'string' &&
        typeof period.closesAt === 'string' &&
        Object.keys(period).length === 3,
    ) &&
    openingHoursProblems(periods as OpeningPeriod[]).length === 0 &&
    value.configured === periods.length > 0
  );
}

/** Whether two weeks are the same, whatever the order of their periods. */
export const sameWeek = (a: readonly OpeningPeriod[], b: readonly OpeningPeriod[]): boolean =>
  canonicalWeekText(a) === canonicalWeekText(b);
