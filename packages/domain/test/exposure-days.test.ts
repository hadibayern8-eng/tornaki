import { describe, expect, it } from 'vitest';
import {
  decision57ExposureDay,
  exposureDayContains,
  inAuthorizationGuard,
  leaseAllowedInDay,
  openExposureDay,
  retryAllowed,
  type ExposureDay,
} from '../src/messaging/index.js';
import { localTimeOf, startOfLocalDate } from '../src/programs/zoned-time.js';

/**
 * TZ-04 (pure part) and TZ-01/TZ-02 (owner decisions 58 and 59): the exposure-day rule of
 * docs/decisions/0022, section 8.4, on the exact UTC instants of its 18 examples. Fixed instants only;
 * nothing depends on the machine's zone or date. The decision 57 rule is the negative control.
 */
const at = (iso: string) => new Date(iso);
const hours = (day: ExposureDay) => (day.endsAt.getTime() - day.startsAt.getTime()) / 3_600_000;
const row = (day: ExposureDay) => ({
  startsAt: day.startsAt.toISOString(),
  endsAt: day.endsAt.toISOString(),
  localDate: day.localDate,
  hours: hours(day),
});
const BEIRUT = 'Asia/Beirut';
const PARIS = 'Europe/Paris';
const DUBAI = 'Asia/Dubai';
const NEW_YORK = 'America/New_York';
const LA = 'America/Los_Angeles';
const AUCKLAND = 'Pacific/Auckland';
const HONOLULU = 'Pacific/Honolulu';

/** The Beirut day of 12 January 2027, opened during that date with no earlier row. */
const beirutJan12 = () =>
  openExposureDay({ now: at('2027-01-12T08:00:00Z'), zone: BEIRUT, previousEnd: null });

describe('exposure-day transitions: the 18 examples of ADR 0022, section 8.4', () => {
  it('1. Beirut to Paris: the remainder is absorbed; the decision 57 rule gave a 1-hour day', () => {
    expect(row(beirutJan12())).toEqual({
      startsAt: '2027-01-11T22:00:00.000Z',
      endsAt: '2027-01-12T22:00:00.000Z',
      localDate: '2027-01-12',
      hours: 24,
    });
    const previousEnd = at('2027-01-12T22:00:00Z');
    expect(row(openExposureDay({ now: at('2027-01-12T22:30:00Z'), zone: PARIS, previousEnd }))).toEqual({
      startsAt: '2027-01-12T22:00:00.000Z',
      endsAt: '2027-01-13T23:00:00.000Z',
      localDate: '2027-01-13',
      hours: 25,
    });
    expect(row(openExposureDay({ now: at('2027-01-13T08:00:00Z'), zone: PARIS, previousEnd }))).toEqual({
      startsAt: '2027-01-12T23:00:00.000Z',
      endsAt: '2027-01-13T23:00:00.000Z',
      localDate: '2027-01-13',
      hours: 24,
    });
    // Negative control: a 1-hour day with a fresh allowance.
    expect(row(decision57ExposureDay({ now: at('2027-01-12T22:30:00Z'), zone: PARIS, previousEnd }))).toEqual(
      {
        startsAt: '2027-01-12T22:00:00.000Z',
        endsAt: '2027-01-12T23:00:00.000Z',
        localDate: '2027-01-12',
        hours: 1,
      },
    );
  });

  it('2. Paris to Beirut: a 23-hour day is not merged', () => {
    const paris = openExposureDay({ now: at('2027-01-12T08:00:00Z'), zone: PARIS, previousEnd: null });
    expect(row(paris).startsAt).toBe('2027-01-11T23:00:00.000Z');
    expect(row(paris).endsAt).toBe('2027-01-12T23:00:00.000Z');
    expect(
      row(openExposureDay({ now: at('2027-01-12T23:30:00Z'), zone: BEIRUT, previousEnd: paris.endsAt })),
    ).toEqual({
      startsAt: '2027-01-12T23:00:00.000Z',
      endsAt: '2027-01-13T22:00:00.000Z',
      localDate: '2027-01-13',
      hours: 23,
    });
  });

  it('3. Beirut to Dubai: a 46-hour transition day; the 22-hour decision 57 day is merged', () => {
    const previousEnd = beirutJan12().endsAt;
    expect(row(openExposureDay({ now: at('2027-01-13T05:00:00Z'), zone: DUBAI, previousEnd }))).toEqual({
      startsAt: '2027-01-12T22:00:00.000Z',
      endsAt: '2027-01-14T20:00:00.000Z',
      localDate: '2027-01-14',
      hours: 46,
    });
    expect(hours(decision57ExposureDay({ now: at('2027-01-13T05:00:00Z'), zone: DUBAI, previousEnd }))).toBe(
      22,
    );
  });

  it('4. New York to Dubai: 39 hours instead of a 15-hour day', () => {
    const ny = openExposureDay({ now: at('2027-01-12T12:00:00Z'), zone: NEW_YORK, previousEnd: null });
    expect([ny.startsAt.toISOString(), ny.endsAt.toISOString()]).toEqual([
      '2027-01-12T05:00:00.000Z',
      '2027-01-13T05:00:00.000Z',
    ]);
    expect(
      row(openExposureDay({ now: at('2027-01-13T06:00:00Z'), zone: DUBAI, previousEnd: ny.endsAt })),
    ).toEqual({
      startsAt: '2027-01-13T05:00:00.000Z',
      endsAt: '2027-01-14T20:00:00.000Z',
      localDate: '2027-01-14',
      hours: 39,
    });
    expect(
      hours(decision57ExposureDay({ now: at('2027-01-13T06:00:00Z'), zone: DUBAI, previousEnd: ny.endsAt })),
    ).toBe(15);
  });

  it('5. Beirut to Los Angeles: 34 hours instead of a 10-hour day', () => {
    const previousEnd = beirutJan12().endsAt;
    expect(row(openExposureDay({ now: at('2027-01-12T23:00:00Z'), zone: LA, previousEnd }))).toEqual({
      startsAt: '2027-01-12T22:00:00.000Z',
      endsAt: '2027-01-14T08:00:00.000Z',
      localDate: '2027-01-13',
      hours: 34,
    });
    expect(row(decision57ExposureDay({ now: at('2027-01-12T23:00:00Z'), zone: LA, previousEnd }))).toEqual({
      startsAt: '2027-01-12T22:00:00.000Z',
      endsAt: '2027-01-13T08:00:00.000Z',
      localDate: '2027-01-12',
      hours: 10,
    });
  });

  it('5b. Los Angeles to Beirut: 38 hours instead of a 14-hour day', () => {
    const la = openExposureDay({ now: at('2027-01-12T20:00:00Z'), zone: LA, previousEnd: null });
    expect([la.startsAt.toISOString(), la.endsAt.toISOString()]).toEqual([
      '2027-01-12T08:00:00.000Z',
      '2027-01-13T08:00:00.000Z',
    ]);
    expect(
      row(openExposureDay({ now: at('2027-01-13T08:30:00Z'), zone: BEIRUT, previousEnd: la.endsAt })),
    ).toEqual({
      startsAt: '2027-01-13T08:00:00.000Z',
      endsAt: '2027-01-14T22:00:00.000Z',
      localDate: '2027-01-14',
      hours: 38,
    });
    expect(
      hours(decision57ExposureDay({ now: at('2027-01-13T08:30:00Z'), zone: BEIRUT, previousEnd: la.endsAt })),
    ).toBe(14);
  });

  it('6. Auckland to Honolulu across the date line, and back: every row at least 23 hours', () => {
    const auckland = openExposureDay({ now: at('2027-01-11T20:00:00Z'), zone: AUCKLAND, previousEnd: null });
    expect([auckland.startsAt.toISOString(), auckland.endsAt.toISOString()]).toEqual([
      '2027-01-11T11:00:00.000Z',
      '2027-01-12T11:00:00.000Z',
    ]);
    const honolulu = openExposureDay({
      now: at('2027-01-12T19:00:00Z'),
      zone: HONOLULU,
      previousEnd: auckland.endsAt,
    });
    expect(row(honolulu)).toEqual({
      startsAt: '2027-01-12T11:00:00.000Z',
      endsAt: '2027-01-13T10:00:00.000Z',
      localDate: '2027-01-12', // the label repeats after crossing eastward
      hours: 23,
    });
    const back = openExposureDay({
      now: at('2027-01-13T10:30:00Z'),
      zone: AUCKLAND,
      previousEnd: honolulu.endsAt,
    });
    expect(row(back)).toEqual({
      startsAt: '2027-01-13T10:00:00.000Z',
      endsAt: '2027-01-14T11:00:00.000Z',
      localDate: '2027-01-14',
      hours: 25,
    });
    expect(
      hours(
        decision57ExposureDay({
          now: at('2027-01-13T10:30:00Z'),
          zone: AUCKLAND,
          previousEnd: honolulu.endsAt,
        }),
      ),
    ).toBe(1);
  });

  it('7. repeated switching opens no extra allowance (Beirut and Dubai; Beirut and Los Angeles)', () => {
    const series = (zones: string[], rule: typeof openExposureDay) => {
      const lengths: number[] = [];
      let previousEnd: Date | null = null;
      let now = at('2027-01-11T22:00:00Z');
      for (const zone of zones) {
        const day: ExposureDay = rule({ now, zone, previousEnd });
        lengths.push(hours(day));
        previousEnd = day.endsAt;
        now = day.endsAt; // a row opened at every boundary
      }
      return lengths;
    };
    const alternate = (a: string, b: string, n: number) =>
      Array.from({ length: n }, (_, i) => (i % 2 === 0 ? a : b));
    const dubai = series(alternate(BEIRUT, DUBAI, 8), openExposureDay);
    expect(dubai).toEqual([24, 46, 26, 46, 26, 46, 26, 46]);
    expect(dubai.reduce((sum, h) => sum + h, 0) / dubai.length).toBe(35.75);
    expect(series(alternate(BEIRUT, LA, 6), openExposureDay)).toEqual([24, 34, 38, 34, 38, 34]);
    // Negative control: a fresh allowance every 2 hours on alternate days.
    expect(series(alternate(BEIRUT, DUBAI, 6), decision57ExposureDay)).toEqual([24, 22, 2, 22, 2, 22]);
    expect(Math.min(...series(alternate(BEIRUT, LA, 6), decision57ExposureDay))).toBe(10);
  });

  it('8. two devices in two countries: one row in the authoritative zone (allowance in allowance.test.ts)', () => {
    const day = openExposureDay({ now: at('2027-01-12T17:30:00Z'), zone: DUBAI, previousEnd: null });
    expect(row(day)).toEqual({
      startsAt: '2027-01-11T20:00:00.000Z',
      endsAt: '2027-01-12T20:00:00.000Z',
      localDate: '2027-01-12',
      hours: 24,
    });
  });

  it('9 and 10. a zone change after the slots were used changes nothing until the row ends', () => {
    const beirut = beirutJan12();
    // At 19:30Z the zone becomes Paris; the open row keeps Beirut until 22:00Z.
    expect(exposureDayContains(beirut, at('2027-01-12T19:30:00Z'))).toBe(true);
    expect(beirut.zone).toBe(BEIRUT);
    expect(() =>
      openExposureDay({ now: at('2027-01-12T19:30:00Z'), zone: PARIS, previousEnd: beirut.endsAt }),
    ).toThrow(RangeError);
    const next = openExposureDay({
      now: at('2027-01-12T22:00:00Z'),
      zone: PARIS,
      previousEnd: beirut.endsAt,
    });
    expect(next.endsAt.toISOString()).toBe('2027-01-13T23:00:00.000Z');
  });

  it('11. shortened DST days are ordinary 23-hour days (Beirut and Paris, 28 March 2027)', () => {
    const beirut = openExposureDay({
      now: at('2027-03-28T10:00:00Z'),
      zone: BEIRUT,
      previousEnd: at('2027-03-27T22:00:00Z'),
    });
    expect(row(beirut)).toEqual({
      startsAt: '2027-03-27T22:00:00.000Z',
      endsAt: '2027-03-28T21:00:00.000Z',
      localDate: '2027-03-28',
      hours: 23,
    });
    const paris = openExposureDay({ now: at('2027-03-28T10:00:00Z'), zone: PARIS, previousEnd: null });
    expect(row(paris)).toEqual({
      startsAt: '2027-03-27T23:00:00.000Z',
      endsAt: '2027-03-28T22:00:00.000Z',
      localDate: '2027-03-28',
      hours: 23,
    });
  });

  it('12. extended DST days are ordinary 25-hour days (Paris 31 October, Beirut 30 October 2027)', () => {
    expect(row(openExposureDay({ now: at('2027-10-31T10:00:00Z'), zone: PARIS, previousEnd: null }))).toEqual(
      {
        startsAt: '2027-10-30T22:00:00.000Z',
        endsAt: '2027-10-31T23:00:00.000Z',
        localDate: '2027-10-31',
        hours: 25,
      },
    );
    expect(
      row(openExposureDay({ now: at('2027-10-30T10:00:00Z'), zone: BEIRUT, previousEnd: null })),
    ).toEqual({
      startsAt: '2027-10-29T21:00:00.000Z',
      endsAt: '2027-10-30T22:00:00.000Z',
      localDate: '2027-10-30',
      hours: 25,
    });
  });

  it('13. a date whose midnight does not exist starts at its first instant; a skipped date has none', () => {
    const march28 = startOfLocalDate('2027-03-28', BEIRUT) as Date;
    expect(march28.toISOString()).toBe('2027-03-27T22:00:00.000Z');
    expect(localTimeOf(march28, BEIRUT)).toBe('01:00');
    expect(
      row(openExposureDay({ now: at('2027-03-27T10:00:00Z'), zone: BEIRUT, previousEnd: null })),
    ).toEqual({
      startsAt: '2027-03-26T22:00:00.000Z',
      endsAt: '2027-03-27T22:00:00.000Z',
      localDate: '2027-03-27',
      hours: 24,
    });
    expect(startOfLocalDate('2011-12-30', 'Pacific/Apia')).toBeNull();
    const before = openExposureDay({
      now: at('2011-12-29T12:00:00Z'),
      zone: 'Pacific/Apia',
      previousEnd: null,
    });
    expect(before.localDate).toBe('2011-12-29');
    expect(before.endsAt.toISOString()).toBe('2011-12-30T10:00:00.000Z'); // 31 December 00:00 (+14)
  });

  it('14. a fallback zone follows the same rule (zone selection in zone-selection.test.ts)', () => {
    const fallback = openExposureDay({ now: at('2027-01-12T08:00:00Z'), zone: BEIRUT, previousEnd: null });
    expect(hours(fallback)).toBe(24);
    const real = openExposureDay({
      now: at('2027-01-13T08:00:00Z'),
      zone: DUBAI,
      previousEnd: fallback.endsAt,
    });
    expect(hours(real)).toBeGreaterThanOrEqual(23);
  });

  it('15. authorized before a boundary, leased after it: the guard defers, the lease is refused', () => {
    const day = beirutJan12();
    expect(inAuthorizationGuard(day, at('2027-01-12T21:57:00Z'))).toBe(false);
    expect(inAuthorizationGuard(day, at('2027-01-12T21:57:59.999Z'))).toBe(false);
    expect(inAuthorizationGuard(day, at('2027-01-12T21:58:00Z'))).toBe(true);
    expect(inAuthorizationGuard(day, at('2027-01-12T21:58:30Z'))).toBe(true);
    expect(leaseAllowedInDay(day, at('2027-01-12T21:59:59.999Z'))).toBe(true);
    expect(leaseAllowedInDay(day, at('2027-01-12T22:00:05Z'))).toBe(false);
  });

  it('16. a retry whose backoff passes the day end is not scheduled', () => {
    const day = beirutJan12();
    const windowEnd = at('2027-01-13T06:00:00Z');
    expect(retryAllowed({ notBefore: at('2027-01-12T22:02:10Z'), windowEnd, dayEnd: day.endsAt })).toBe(
      false,
    );
    expect(retryAllowed({ notBefore: at('2027-01-12T21:58:10Z'), windowEnd, dayEnd: day.endsAt })).toBe(true);
    expect(
      retryAllowed({
        notBefore: at('2027-01-12T21:58:10Z'),
        windowEnd: at('2027-01-12T21:58:00Z'),
        dayEnd: day.endsAt,
      }),
    ).toBe(false);
  });

  it('17. a release after the day ended belongs to that day only (counts in allowance.test.ts)', () => {
    const old = beirutJan12();
    const next = openExposureDay({ now: at('2027-01-12T22:30:00Z'), zone: BEIRUT, previousEnd: old.endsAt });
    expect(exposureDayContains(old, at('2027-01-12T19:00:00Z'))).toBe(true);
    expect(exposureDayContains(next, at('2027-01-12T19:00:00Z'))).toBe(false);
  });

  it('18. two workers at the same instant compute the same row; a row is never opened inside another', () => {
    const previousEnd = beirutJan12().endsAt;
    const one = openExposureDay({ now: at('2027-01-12T22:00:01Z'), zone: BEIRUT, previousEnd });
    const two = openExposureDay({ now: at('2027-01-12T22:00:01Z'), zone: BEIRUT, previousEnd });
    expect(row(one)).toEqual(row(two));
    expect(() => openExposureDay({ now: at('2027-01-12T21:59:59Z'), zone: BEIRUT, previousEnd })).toThrow(
      RangeError,
    );
  });
});

describe('exposure-day invariants over 2027 for many zone pairs', () => {
  it('no row is shorter than 23 hours, rows never overlap, and each row ends at a local date start', () => {
    const zones = [
      BEIRUT,
      PARIS,
      DUBAI,
      NEW_YORK,
      LA,
      AUCKLAND,
      HONOLULU,
      'Asia/Kathmandu',
      'Australia/Lord_Howe',
      'Pacific/Chatham',
      'America/St_Johns',
      'Asia/Kolkata',
      'Europe/London',
      'Pacific/Kiritimati',
    ];
    let checked = 0;
    for (const from of zones)
      for (const to of zones) {
        let previousEnd: Date | null = null;
        let now = at('2027-01-01T12:00:00Z');
        for (let step = 0; step < 6; step += 1) {
          const zone = step % 2 === 0 ? from : to;
          const day: ExposureDay = openExposureDay({ now, zone, previousEnd });
          expect(hours(day)).toBeGreaterThanOrEqual(23);
          expect(hours(day)).toBeLessThanOrEqual(48);
          if (previousEnd) expect(day.startsAt.getTime()).toBeGreaterThanOrEqual(previousEnd.getTime());
          expect(startOfLocalDate(day.localDate, zone)?.getTime()).toBeLessThan(day.endsAt.getTime());
          previousEnd = day.endsAt;
          // Open the next row some hours after this one ends (a quiet stretch belongs to no row).
          now = new Date(day.endsAt.getTime() + (step * 5 + 1) * 3_600_000);
          checked += 1;
        }
      }
    expect(checked).toBe(zones.length * zones.length * 6);
  });
});
