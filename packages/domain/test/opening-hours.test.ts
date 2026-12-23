import { describe, expect, it } from 'vitest';
import {
  canonicalWeek,
  canonicalWeekText,
  openingHoursProblems,
  openStateAt,
  type OpeningPeriod,
} from '../src/retail/index.js';

/** Weekly opening hours (owner decision 59, D15; TZ-03 opening-hour boundaries). Fixed instants only. */
const p = (weekday: number, opensAt: string, closesAt: string): OpeningPeriod => ({
  weekday,
  opensAt,
  closesAt,
});
const at = (iso: string) => new Date(iso);
const BEIRUT = 'Asia/Beirut';

// 11 January 2027 is a Monday; Beirut is +02:00 in January.
const WEEK: OpeningPeriod[] = [
  p(1, '09:00', '18:00'), // Monday
  p(2, '09:00', '13:00'), // Tuesday, split
  p(2, '15:00', '20:00'),
  p(5, '18:00', '02:00'), // Friday into Saturday
  p(7, '22:00', '02:00'), // Sunday into Monday
  // Wednesday, Thursday and Saturday closed.
];

describe('opening-hours validation', () => {
  it('accepts the practical week: single, split, overnight, Sunday into Monday, closed days', () => {
    expect(openingHoursProblems(WEEK)).toEqual([]);
    expect(openingHoursProblems([])).toEqual([]);
    expect(openingHoursProblems([p(3, '00:00', '24:00')])).toEqual([]); // open all day
    expect(openingHoursProblems([p(1, '18:00', '00:00')])).toEqual([]); // until midnight
  });

  it('refuses overlaps, also across midnight and from Sunday into Monday', () => {
    expect(openingHoursProblems([p(1, '09:00', '13:00'), p(1, '12:00', '18:00')])).toEqual([
      { index: 1, problem: 'overlap', with: 0 },
    ]);
    // Friday 18:00-02:00 runs into Saturday 01:00-05:00.
    expect(openingHoursProblems([p(5, '18:00', '02:00'), p(6, '01:00', '05:00')])).toEqual([
      { index: 1, problem: 'overlap', with: 0 },
    ]);
    // Sunday 22:00-02:00 runs into Monday 01:00-09:00, whichever is listed first.
    expect(openingHoursProblems([p(1, '01:00', '09:00'), p(7, '22:00', '02:00')])).toEqual([
      { index: 1, problem: 'overlap', with: 0 },
    ]);
    // Touching is not overlapping: Monday 09:00-13:00 and 13:00-18:00; Sunday 22:00-02:00 and Monday 02:00.
    expect(
      openingHoursProblems([
        p(1, '09:00', '13:00'),
        p(1, '13:00', '18:00'),
        p(7, '22:00', '02:00'),
        p(1, '02:00', '05:00'),
      ]),
    ).toEqual([]);
    expect(openingHoursProblems([p(1, '09:00', '13:00'), p(1, '09:00', '13:00')])).toEqual([
      { index: 1, problem: 'overlap', with: 0 },
    ]);
  });

  it('refuses invalid values, equal times and a fourth period in a day', () => {
    expect(
      openingHoursProblems([p(0, '09:00', '10:00'), p(8, '09:00', '10:00'), p(1.5, '09:00', '10:00')]),
    ).toEqual([
      { index: 0, problem: 'invalid_weekday' },
      { index: 1, problem: 'invalid_weekday' },
      { index: 2, problem: 'invalid_weekday' },
    ]);
    expect(
      openingHoursProblems([
        p(1, '24:00', '10:00'),
        p(2, '9:00', '10:00'),
        p(3, '09:60', '10:00'),
        p(4, '09:00', '24:01'),
        p(5, '09:00', '25:00'),
      ]),
    ).toEqual([
      { index: 0, problem: 'invalid_opens_at' },
      { index: 1, problem: 'invalid_opens_at' },
      { index: 2, problem: 'invalid_opens_at' },
      { index: 3, problem: 'invalid_closes_at' },
      { index: 4, problem: 'invalid_closes_at' },
    ]);
    expect(openingHoursProblems([p(1, '09:00', '09:00'), p(2, '00:00', '00:00')])).toEqual([
      { index: 0, problem: 'equal_times' },
      { index: 1, problem: 'equal_times' },
    ]);
    expect(
      openingHoursProblems([
        p(1, '06:00', '07:00'),
        p(1, '08:00', '09:00'),
        p(1, '10:00', '11:00'),
        p(1, '12:00', '13:00'),
      ]),
    ).toEqual([{ index: 3, problem: 'too_many_periods' }]);
  });

  it('orders the week deterministically and gives the same text whatever the input order', () => {
    const shuffled = [WEEK[4], WEEK[2], WEEK[0], WEEK[3], WEEK[1]] as OpeningPeriod[];
    expect(canonicalWeek(shuffled)).toEqual(WEEK);
    expect(canonicalWeekText(shuffled)).toBe(canonicalWeekText(WEEK));
    expect(canonicalWeekText(WEEK)).toBe(
      '1/09:00-18:00;2/09:00-13:00;2/15:00-20:00;5/18:00-02:00;7/22:00-02:00',
    );
  });
});

describe('open at an instant, in the shop zone (TZ-03)', () => {
  it('opening boundaries are inclusive, closing boundaries exclusive', () => {
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-11T06:59:59Z'))).toBe('closed'); // Mon 08:59:59
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-11T07:00:00Z'))).toBe('open'); // Mon 09:00
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-11T15:59:59Z'))).toBe('open'); // Mon 17:59:59
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-11T16:00:00Z'))).toBe('closed'); // Mon 18:00
  });

  it('split days, overnight periods and Sunday into Monday', () => {
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-12T12:00:00Z'))).toBe('closed'); // Tue 14:00, the break
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-12T13:00:00Z'))).toBe('open'); // Tue 15:00
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-13T10:00:00Z'))).toBe('closed'); // Wednesday
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-15T22:30:00Z'))).toBe('open'); // Sat 00:30, Friday's period
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-15T23:59:59Z'))).toBe('open'); // Sat 01:59:59
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-16T00:00:00Z'))).toBe('closed'); // Sat 02:00
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-17T20:00:00Z'))).toBe('open'); // Sun 22:00
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-17T23:30:00Z'))).toBe('open'); // Mon 01:30, Sunday's period
    expect(openStateAt(WEEK, BEIRUT, at('2027-01-18T00:00:00Z'))).toBe('closed'); // Mon 02:00
  });

  it('a shop without hours is not configured (rules needing hours fail closed)', () => {
    expect(openStateAt([], BEIRUT, at('2027-01-11T10:00:00Z'))).toBe('not_configured');
  });

  it('uses wall-clock time on DST days and the shop zone, not the host zone', () => {
    // Beirut skips 00:00-01:00 on Sunday 28 March 2027; Saturday 27th is Friday's-style overnight test.
    const sunday = [p(7, '00:30', '03:00')];
    expect(openStateAt(sunday, BEIRUT, at('2027-03-27T22:00:00Z'))).toBe('open'); // 01:00 local, first instant
    const paris = [p(1, '09:00', '18:00')];
    expect(openStateAt(paris, 'Europe/Paris', at('2027-01-11T08:00:00Z'))).toBe('open'); // Mon 09:00 Paris
    expect(openStateAt(paris, BEIRUT, at('2027-01-11T08:00:00Z'))).toBe('open'); // Mon 10:00 Beirut
    expect(openStateAt(paris, 'America/Los_Angeles', at('2027-01-11T08:00:00Z'))).toBe('closed'); // Mon 00:00 LA
  });
});
