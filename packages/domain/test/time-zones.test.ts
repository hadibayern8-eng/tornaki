import { describe, expect, it } from 'vitest';
import {
  canonicalTimeZone,
  isGeographicTimeZone,
  isoWeekdayOf,
  localDateOf,
  localTimeOf,
  resolveLocalTime,
  startOfLocalDate,
  startOfNextLocalDate,
} from '../src/programs/zoned-time.js';
import {
  isQuietHours,
  occurrenceDue,
  occurrenceKey,
  quietHoursEnd,
  resolveOneTimeSchedule,
  resolveRecurringOccurrence,
  selectCustomerZone,
  zoneReportOutcome,
  ZONE_REPORT_MAX_AGE_MS,
  type DeviceZoneReport,
} from '../src/messaging/index.js';

/** TZ-02, TZ-03 and the zone foundations (owner decision 59, D3, D4, D7 to D9). Fixed instants only. */
const at = (iso: string) => new Date(iso);
const iso = (date: Date | null) => date?.toISOString() ?? null;

describe('geographical IANA zones', () => {
  it('accepts geographical zones, normalizes case and aliases, refuses offsets and Etc zones', () => {
    for (const zone of [
      'Asia/Beirut',
      'Asia/Dubai',
      'Asia/Kuwait',
      'Europe/Paris',
      'America/New_York',
      'America/Los_Angeles',
    ])
      expect(canonicalTimeZone(zone)).toBe(zone);
    expect(canonicalTimeZone('asia/beirut')).toBe('Asia/Beirut');
    expect(canonicalTimeZone('Asia/Kolkata')).toBe(canonicalTimeZone('Asia/Calcutta'));
    expect(canonicalTimeZone('America/Argentina/Buenos_Aires')).not.toBeNull();
    for (const refused of [
      '+02:00',
      '-0500',
      'UTC',
      'GMT',
      'GMT+2',
      'UTC+3',
      'Etc/GMT-2',
      'Etc/UTC',
      'EST',
      'Z',
      'Mars/Olympus',
      '',
      'x'.repeat(65),
      'SystemV/AST4',
    ])
      expect({ refused, zone: canonicalTimeZone(refused) }).toEqual({ refused, zone: null });
    expect(canonicalTimeZone(42)).toBeNull();
    expect(isGeographicTimeZone('Pacific/Chatham')).toBe(true);
  });
});

describe('local dates and DST (TZ-02)', () => {
  it('local date, ISO weekday and first instant of a date, independent of the host zone', () => {
    expect(localDateOf(at('2027-01-12T22:00:00Z'), 'Asia/Beirut')).toBe('2027-01-13');
    expect(localDateOf(at('2027-01-12T22:00:00Z'), 'America/Los_Angeles')).toBe('2027-01-12');
    expect(isoWeekdayOf('2027-01-11')).toBe(1);
    expect(isoWeekdayOf('2027-01-17')).toBe(7);
    expect(iso(startOfLocalDate('2027-01-12', 'Asia/Beirut'))).toBe('2027-01-11T22:00:00.000Z');
    expect(iso(startOfNextLocalDate('2027-01-12', 'Asia/Beirut'))).toBe('2027-01-12T22:00:00.000Z');
  });

  it('spring-forward: Beirut skips midnight (the date starts at 01:00); Paris skips 02:00 to 03:00', () => {
    expect(iso(startOfLocalDate('2027-03-28', 'Asia/Beirut'))).toBe('2027-03-27T22:00:00.000Z');
    expect(resolveLocalTime('2027-03-28', '00:30', 'Asia/Beirut')).toEqual({
      kind: 'nonexistent',
      next: at('2027-03-27T22:00:00Z'),
    });
    expect(resolveLocalTime('2027-03-28', '02:30', 'Europe/Paris')).toEqual({
      kind: 'nonexistent',
      next: at('2027-03-28T01:00:00Z'),
    });
    expect(resolveLocalTime('2027-03-28', '03:00', 'Europe/Paris')).toEqual({
      kind: 'exact',
      instant: at('2027-03-28T01:00:00Z'),
    });
  });

  it('fall-back: the repeated hour has two instants (Beirut 23:00 on 30 October, Paris 02:00 on 31 October)', () => {
    expect(resolveLocalTime('2027-10-30', '23:30', 'Asia/Beirut')).toEqual({
      kind: 'ambiguous',
      earlier: at('2027-10-30T20:30:00Z'),
      later: at('2027-10-30T21:30:00Z'),
    });
    expect(resolveLocalTime('2027-10-31', '02:30', 'Europe/Paris')).toEqual({
      kind: 'ambiguous',
      earlier: at('2027-10-31T00:30:00Z'),
      later: at('2027-10-31T01:30:00Z'),
    });
  });

  it('half-hour DST (Lord Howe) and quarter-hour offsets (Kathmandu, Chatham)', () => {
    // Lord Howe: +10:30 standard, +11:00 summer; on 3 October 2027 02:00 becomes 02:30.
    expect(resolveLocalTime('2027-10-03', '02:15', 'Australia/Lord_Howe').kind).toBe('nonexistent');
    const start = startOfLocalDate('2027-10-03', 'Australia/Lord_Howe') as Date;
    const end = startOfNextLocalDate('2027-10-03', 'Australia/Lord_Howe');
    expect((end.getTime() - start.getTime()) / 3_600_000).toBe(23.5);
    // 4 April 2027: 02:00 becomes 01:30, a 24.5-hour day.
    const aprilStart = startOfLocalDate('2027-04-04', 'Australia/Lord_Howe') as Date;
    expect(
      (startOfNextLocalDate('2027-04-04', 'Australia/Lord_Howe').getTime() - aprilStart.getTime()) /
        3_600_000,
    ).toBe(24.5);
    expect(iso(startOfLocalDate('2027-01-12', 'Asia/Kathmandu'))).toBe('2027-01-11T18:15:00.000Z');
    expect(iso(startOfLocalDate('2027-01-12', 'Pacific/Chatham'))).toBe('2027-01-11T10:15:00.000Z');
  });

  it('a skipped date has no start (Apia, 30 December 2011)', () => {
    expect(startOfLocalDate('2011-12-30', 'Pacific/Apia')).toBeNull();
    expect(iso(startOfNextLocalDate('2011-12-29', 'Pacific/Apia'))).toBe('2011-12-30T10:00:00.000Z');
  });
});

describe('quiet hours per device (TZ-03)', () => {
  it('21:00:00 inclusive to 09:00:00 exclusive, local to the device', () => {
    // January: Beirut +02:00.
    expect(isQuietHours(at('2027-01-12T18:59:59Z'), 'Asia/Beirut')).toBe(false); // 20:59:59
    expect(isQuietHours(at('2027-01-12T19:00:00Z'), 'Asia/Beirut')).toBe(true); // 21:00:00
    expect(isQuietHours(at('2027-01-13T06:59:59Z'), 'Asia/Beirut')).toBe(true); // 08:59:59
    expect(isQuietHours(at('2027-01-13T07:00:00Z'), 'Asia/Beirut')).toBe(false); // 09:00:00
    // The same instant, two devices.
    expect(isQuietHours(at('2027-01-12T17:30:00Z'), 'Asia/Dubai')).toBe(true); // 21:30
    expect(isQuietHours(at('2027-01-12T17:30:00Z'), 'Asia/Beirut')).toBe(false); // 19:30
  });

  it('both copies of a repeated hour are quiet; quiet hours end at the next 09:00', () => {
    expect(isQuietHours(at('2027-10-30T20:30:00Z'), 'Asia/Beirut')).toBe(true);
    expect(isQuietHours(at('2027-10-30T21:30:00Z'), 'Asia/Beirut')).toBe(true);
    expect(iso(quietHoursEnd(at('2027-01-12T20:00:00Z'), 'Asia/Beirut'))).toBe('2027-01-13T07:00:00.000Z');
    expect(iso(quietHoursEnd(at('2027-01-13T03:00:00Z'), 'Asia/Beirut'))).toBe('2027-01-13T07:00:00.000Z');
    expect(quietHoursEnd(at('2027-01-13T10:00:00Z'), 'Asia/Beirut')).toBeNull();
    // 06:00Z Jan 13 is 22:00 in Los Angeles on 12 January: quiet until 09:00 LA on 13 January (17:00Z).
    expect(iso(quietHoursEnd(at('2027-01-13T06:00:00Z'), 'America/Los_Angeles'))).toBe(
      '2027-01-13T17:00:00.000Z',
    );
    expect(localTimeOf(at('2027-01-13T17:00:00Z'), 'America/Los_Angeles')).toBe('09:00');
  });
});

describe('local civil-time schedules (D9)', () => {
  it('one-time: a nonexistent time is refused, an ambiguous one takes the earlier instant', () => {
    expect(resolveOneTimeSchedule({ date: '2027-03-28', time: '00:30', zone: 'Asia/Beirut' })).toEqual({
      ok: false,
      problem: 'nonexistent_local_time',
    });
    expect(resolveOneTimeSchedule({ date: '2027-10-31', time: '02:30', zone: 'Europe/Paris' })).toEqual({
      ok: true,
      instant: at('2027-10-31T00:30:00Z'),
      ambiguous: true,
    });
    expect(resolveOneTimeSchedule({ date: '2027-01-12', time: '10:00', zone: 'Asia/Beirut' })).toEqual({
      ok: true,
      instant: at('2027-01-12T08:00:00Z'),
      ambiguous: false,
    });
    expect(resolveOneTimeSchedule({ date: '2027-01-12', time: '10:00', zone: '+02:00' })).toEqual({
      ok: false,
      problem: 'invalid_zone',
    });
    expect(resolveOneTimeSchedule({ date: '2027-02-30', time: '10:00', zone: 'Asia/Beirut' })).toEqual({
      ok: false,
      problem: 'invalid_local_time',
    });
  });

  it('recurring: the compatible policy moves a gap forward and takes the earlier instant of an overlap', () => {
    expect(resolveRecurringOccurrence({ date: '2027-03-28', time: '00:30', zone: 'Asia/Beirut' })).toEqual(
      at('2027-03-27T22:00:00Z'),
    );
    expect(resolveRecurringOccurrence({ date: '2027-10-30', time: '23:30', zone: 'Asia/Beirut' })).toEqual(
      at('2027-10-30T20:30:00Z'),
    );
  });

  it('an occurrence is keyed by its local intention, so a recalculated instant never runs it twice', () => {
    const key = occurrenceKey({ scheduleId: 'run-1', date: '2027-06-01', time: '10:00' });
    expect(key).toBe('run-1@2027-06-01T10:00');
    const now = at('2027-06-01T08:00:00Z');
    // The rules in force when it was planned put it at 07:00Z; a later rule change moved it to 08:00Z.
    expect(occurrenceDue({ key, instant: at('2027-06-01T07:00:00Z'), now, executedKeys: new Set() })).toBe(
      true,
    );
    expect(
      occurrenceDue({ key, instant: at('2027-06-01T08:00:00Z'), now, executedKeys: new Set([key]) }),
    ).toBe(false);
    expect(occurrenceDue({ key, instant: at('2027-06-01T09:00:00Z'), now, executedKeys: new Set() })).toBe(
      false,
    );
  });
});

describe('automatic customer zone (D3, D4; TZ-01 fallback)', () => {
  const now = at('2027-01-12T12:00:00Z');
  const report = (
    bindingId: string,
    zone: string | null,
    observed: string,
    extra: Partial<DeviceZoneReport> = {},
  ): DeviceZoneReport => ({
    bindingId,
    platform: 'android',
    attached: true,
    zone,
    observedAt: at(observed),
    ...extra,
  });

  it('follows the newest valid report of an attached mobile binding within 30 days', () => {
    expect(
      selectCustomerZone({
        now,
        reports: [
          report('phone', 'America/Los_Angeles', '2027-01-12T10:00:00Z'),
          report('tablet', 'Asia/Beirut', '2027-01-12T11:00:00Z', { platform: 'ios' }),
        ],
        established: { zone: 'Asia/Dubai', source: 'device', observedAt: at('2027-01-10T00:00:00Z') },
      }),
    ).toEqual({ zone: 'Asia/Beirut', source: 'device', observedAt: at('2027-01-12T11:00:00Z') });
  });

  it('a browser, a detached binding, a stale or future report never sets it; the established zone stays', () => {
    const established = {
      zone: 'Asia/Beirut',
      source: 'device' as const,
      observedAt: at('2027-01-01T00:00:00Z'),
    };
    const stale = new Date(now.getTime() - ZONE_REPORT_MAX_AGE_MS - 1).toISOString();
    expect(
      selectCustomerZone({
        now,
        reports: [
          report('browser', 'Europe/Paris', '2027-01-12T11:59:00Z', { platform: 'web' }),
          report('old-phone', 'Europe/Paris', '2027-01-12T11:58:00Z', { attached: false }),
          report('travel', 'America/New_York', stale),
          report('clock-ahead', 'Asia/Tokyo', '2027-01-13T12:00:00Z'),
        ],
        established,
      }),
    ).toEqual(established);
  });

  it('with no usable zone the fallback chain applies (40-day-old report ignored; shop, then market)', () => {
    const forty = new Date(now.getTime() - 40 * 24 * 3_600_000).toISOString();
    expect(
      selectCustomerZone({
        now,
        reports: [report('phone', 'Asia/Dubai', forty)],
        established: null,
        fallbacks: { marketZone: 'Asia/Beirut' },
      }),
    ).toEqual({ zone: 'Asia/Beirut', source: 'fallback', observedAt: null });
    expect(
      selectCustomerZone({
        now,
        reports: [],
        established: null,
        fallbacks: { shopOrProgramZone: 'Europe/Paris', marketZone: 'Asia/Beirut' },
      }),
    ).toEqual({ zone: 'Europe/Paris', source: 'fallback', observedAt: null });
    expect(selectCustomerZone({ now, reports: [], established: null })).toBeNull();
  });

  it('repeated reports: the newest wins; ties break on the binding ID', () => {
    const reports = [
      report('b', 'Asia/Dubai', '2027-01-12T09:00:00Z'),
      report('a', 'Europe/Paris', '2027-01-12T09:00:00Z'),
      report('c', 'Asia/Beirut', '2027-01-12T08:00:00Z'),
    ];
    expect(selectCustomerZone({ now, reports, established: null })?.zone).toBe('Europe/Paris');
  });

  it('a report is accepted only when its sequence is not older and its zone is valid; nothing else overwrites', () => {
    expect(
      zoneReportOutcome({ reportedZone: 'asia/dubai', registrationSequence: 5, storedSequence: 4 }),
    ).toEqual({
      kind: 'accepted',
      zone: 'Asia/Dubai',
    });
    expect(
      zoneReportOutcome({ reportedZone: 'Asia/Dubai', registrationSequence: 3, storedSequence: 4 }),
    ).toEqual({ kind: 'stale' });
    expect(zoneReportOutcome({ reportedZone: 'GMT+4', registrationSequence: 6, storedSequence: 4 })).toEqual({
      kind: 'invalid_zone',
    });
    expect(
      zoneReportOutcome({ reportedZone: undefined, registrationSequence: 0, storedSequence: null }),
    ).toEqual({ kind: 'invalid_zone' });
  });
});
