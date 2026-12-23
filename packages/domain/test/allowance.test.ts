import { describe, expect, it } from 'vitest';
import {
  accountingWindowOnly,
  evaluateMarketingAllowance,
  openExposureDay,
  type AllowanceInput,
  type DispatchEvidence,
} from '../src/messaging/index.js';

/**
 * P06-TZ01 (owner decision 59, D5): the three coordinated allowance checks, on fixed instants.
 *
 * Mandatory regression, January 12, 2027 (January offsets: Los Angeles −08:00, Beirut +02:00):
 *   17:00Z = 09:00 LA · 17:30Z = 09:30 LA · 18:00Z = 10:00 LA · 22:00Z = 14:00 LA = 00:00 Beirut (Jan 13)
 *   23:00Z = 15:00 LA · 00:00Z Jan 13 = 16:00 LA Jan 12 · 01:00Z Jan 13 = 17:00 LA Jan 12
 *
 * Assumptions, stated once:
 * - The customer has a phone reporting America/Los_Angeles and a tablet reporting Asia/Beirut; the tablet
 *   reported last, so the customer's current zone (check 2) is Asia/Beirut (P06-D06 option (a)).
 * - The accounting window (check 1) is the Beirut exposure day of 12 January, [22:00Z Jan 11, 22:00Z Jan 12);
 *   at 22:00Z the next row opens in Beirut, [22:00Z Jan 12, 22:00Z Jan 13).
 * - Every candidate is otherwise eligible (consent, mutes, plan, subscription, opening hours) and from a
 *   different brand; limits are 3 a day and 1 per brand; quiet hours 21:00 to 09:00 per device.
 * - Each authorized dispatch is sent (its exposure stays held) and leased at its authorization instant.
 */
const at = (iso: string) => new Date(iso);
const LA = 'America/Los_Angeles';
const BEIRUT = 'Asia/Beirut';
const PHONE = { bindingId: 'phone-la', zone: LA };
const TABLET = { bindingId: 'tablet-beirut', zone: BEIRUT };

const beirutDay1 = openExposureDay({ now: at('2027-01-12T08:00:00Z'), zone: BEIRUT, previousEnd: null });
const beirutDay2 = openExposureDay({
  now: at('2027-01-12T22:00:00Z'),
  zone: BEIRUT,
  previousEnd: beirutDay1.endsAt,
});

const sent = (
  id: string,
  iso: string,
  brand: string,
  extra: Partial<DispatchEvidence> = {},
): DispatchEvidence => ({
  id,
  authorizedAt: at(iso),
  lastLeasedAt: at(iso),
  brandIds: [brand],
  exposure: 'held',
  ...extra,
});

const input = (
  now: string,
  brand: string,
  history: DispatchEvidence[],
  overrides: Partial<AllowanceInput> = {},
) => {
  const instant = at(now);
  return {
    now: instant,
    candidate: { brandIds: [brand] },
    history,
    accountingDay: instant < beirutDay1.endsAt ? beirutDay1 : beirutDay2,
    customerZone: BEIRUT,
    devices: [PHONE, TABLET],
    ...overrides,
  } satisfies AllowanceInput;
};

/** Drive one day of candidates through a rule; record what each device received. */
function drive(rule: (value: AllowanceInput) => { eligible: boolean; devices: string[] }) {
  const history: DispatchEvidence[] = [];
  const received: Record<string, string[]> = { [PHONE.bindingId]: [], [TABLET.bindingId]: [] };
  const plan: [string, string][] = [
    ['2027-01-12T17:00:00Z', 'brand-a'],
    ['2027-01-12T17:30:00Z', 'brand-b'],
    ['2027-01-12T18:00:00Z', 'brand-c'],
    ['2027-01-12T22:00:00Z', 'brand-d'],
    ['2027-01-12T23:00:00Z', 'brand-e'],
    ['2027-01-13T00:00:00Z', 'brand-f'],
    ['2027-01-13T01:00:00Z', 'brand-g'],
  ];
  for (const [now, brand] of plan) {
    const decision = rule(input(now, brand, history));
    if (!decision.eligible) continue;
    const id = `dispatch-${brand}`;
    history.push(sent(id, now, brand));
    for (const device of decision.devices) received[device]?.push(now);
  }
  return received;
}

const fullRule = (value: AllowanceInput) => {
  const decision = evaluateMarketingAllowance(value);
  return { eligible: decision.eligible, devices: decision.eligibleDevices };
};

describe('P06-TZ01 mandatory regression: a Los Angeles phone and a Beirut tablet on 12 January 2027', () => {
  it('1. the accounting-window-only rule lets the phone receive six on its local date of 12 January', () => {
    const received = drive(accountingWindowOnly);
    expect(received[PHONE.bindingId]).toEqual([
      '2027-01-12T17:00:00Z',
      '2027-01-12T17:30:00Z',
      '2027-01-12T18:00:00Z',
      '2027-01-12T22:00:00Z',
      '2027-01-12T23:00:00Z',
      '2027-01-13T00:00:00Z',
    ]);
    // The tablet was in quiet hours (00:00 to 02:00 Beirut) for the second three.
    expect(received[TABLET.bindingId]).toEqual([
      '2027-01-12T17:00:00Z',
      '2027-01-12T17:30:00Z',
      '2027-01-12T18:00:00Z',
    ]);
  });

  it('2. the customer-current-zone check alone passes at 22:00Z, because the Beirut tablet reported last', () => {
    const history = [
      sent('d1', '2027-01-12T17:00:00Z', 'brand-a'),
      sent('d2', '2027-01-12T17:30:00Z', 'brand-b'),
      sent('d3', '2027-01-12T18:00:00Z', 'brand-c'),
    ];
    const decision = evaluateMarketingAllowance(input('2027-01-12T22:00:00Z', 'brand-d', history));
    // Checks 1 and 2 pass: a new Beirut row, and a new Beirut local date (13 January) with nothing in it.
    expect(decision.accounting.count).toBe(0);
    expect(decision.customerDay).toMatchObject({
      zone: BEIRUT,
      localDate: '2027-01-13',
      count: 0,
      takenBrands: [],
    });
    expect(decision.customerDay.from.toISOString()).toBe('2027-01-12T22:00:00.000Z');
    // Only the receiving-device check stops the phone; the tablet is in quiet hours.
    expect(decision.devices).toEqual([
      expect.objectContaining({
        bindingId: PHONE.bindingId,
        localDate: '2027-01-12',
        eligible: false,
        reasons: ['device_day_cap'],
      }),
      expect.objectContaining({
        bindingId: TABLET.bindingId,
        localDate: '2027-01-13',
        eligible: false,
        reasons: ['quiet_hours'],
      }),
    ]);
    expect(decision.devices[0]?.window.count).toBe(3);
    expect(decision.devices[0]?.window.from.toISOString()).toBe('2027-01-12T08:00:00.000Z');
  });

  it('3. the receiving-device check keeps the phone at three on its local date; it receives again after its midnight', () => {
    const received = drive(fullRule);
    expect(received[PHONE.bindingId]).toEqual([
      '2027-01-12T17:00:00Z',
      '2027-01-12T17:30:00Z',
      '2027-01-12T18:00:00Z',
    ]);
    const history = [
      sent('d1', '2027-01-12T17:00:00Z', 'brand-a'),
      sent('d2', '2027-01-12T17:30:00Z', 'brand-b'),
      sent('d3', '2027-01-12T18:00:00Z', 'brand-c'),
    ];
    for (const now of [
      '2027-01-12T22:00:00Z',
      '2027-01-12T23:00:00Z',
      '2027-01-13T00:00:00Z',
      '2027-01-13T01:00:00Z',
    ]) {
      const decision = evaluateMarketingAllowance(input(now, 'brand-x', history));
      expect({ now, reason: decision.reason, devices: decision.eligibleDevices }).toEqual({
        now,
        reason: 'no_eligible_device',
        devices: [],
      });
    }
    // 08:00Z Jan 13 is midnight in Los Angeles: the phone's new local date is empty, but quiet until 09:00 LA.
    const midnight = evaluateMarketingAllowance(input('2027-01-13T08:00:00Z', 'brand-x', history));
    expect(midnight.devices[0]).toMatchObject({ localDate: '2027-01-13', reasons: ['quiet_hours'] });
    expect(midnight.devices[0]?.window.count).toBe(0);
    expect(midnight.eligibleDevices).toEqual([TABLET.bindingId]);
    // 17:00Z Jan 13 is 09:00 in Los Angeles (19:00 Beirut): both devices may receive.
    const morning = evaluateMarketingAllowance(input('2027-01-13T17:00:00Z', 'brand-x', history));
    expect(morning.eligibleDevices).toEqual([PHONE.bindingId, TABLET.bindingId]);
  });

  it('4. the same protection applies to the brand allowance', () => {
    const history = [sent('d1', '2027-01-12T17:00:00Z', 'brand-a')];
    // Within the Beirut row, the accounting window refuses brand A again.
    expect(evaluateMarketingAllowance(input('2027-01-12T19:00:00Z', 'brand-a', history)).reason).toBe(
      'accounting_brand_cap',
    );
    // In the next row, checks 1 and 2 are clear for brand A, but the phone's 12 January already holds it.
    const decision = evaluateMarketingAllowance(input('2027-01-12T22:00:00Z', 'brand-a', history));
    expect(decision.accounting.takenBrands).toEqual([]);
    expect(decision.customerDay.takenBrands).toEqual([]);
    expect(decision.devices[0]).toMatchObject({ bindingId: PHONE.bindingId, reasons: ['device_brand_cap'] });
    expect(decision.reason).toBe('no_eligible_device');
    // Another brand reaches the phone at the same moment.
    expect(
      evaluateMarketingAllowance(input('2027-01-12T22:00:00Z', 'brand-b', history)).eligibleDevices,
    ).toEqual([PHONE.bindingId]);
    // The accounting-only rule would have sent brand A twice on the phone's local date.
    expect(accountingWindowOnly(input('2027-01-12T22:00:00Z', 'brand-a', history)).devices).toEqual([
      PHONE.bindingId,
    ]);
  });

  it('5. a device or zone switch does not reset an allowance already consumed', () => {
    const history = [
      sent('d1', '2027-01-12T17:00:00Z', 'brand-a'),
      sent('d2', '2027-01-12T17:30:00Z', 'brand-b'),
      sent('d3', '2027-01-12T18:00:00Z', 'brand-c'),
    ];
    // Inside the open Beirut row: whichever zone the customer reports now, and whichever devices.
    for (const customerZone of [BEIRUT, LA, 'Europe/Paris'])
      for (const devices of [[PHONE, TABLET], [TABLET], [{ bindingId: 'new-phone', zone: LA }]])
        expect(
          evaluateMarketingAllowance(
            input('2027-01-12T19:00:00Z', 'brand-d', history, { customerZone, devices }),
          ).reason,
        ).toBe('accounting_day_cap');
    // After the row ends, a newly registered Los Angeles device still counts the customer's logical history.
    const fresh = evaluateMarketingAllowance(
      input('2027-01-12T22:00:00Z', 'brand-d', history, { devices: [{ bindingId: 'new-phone', zone: LA }] }),
    );
    expect(fresh.devices[0]).toMatchObject({ reasons: ['device_day_cap'] });
    expect(fresh.reason).toBe('no_eligible_device');
  });

  it('6. the current dispatch is not counted against itself at its lease recheck, nor twice', () => {
    const third = sent('d3', '2027-01-12T18:00:00Z', 'brand-c');
    const history = [
      sent('d1', '2027-01-12T17:00:00Z', 'brand-a'),
      sent('d2', '2027-01-12T17:30:00Z', 'brand-b'),
      third,
    ];
    const recheck = evaluateMarketingAllowance({
      ...input('2027-01-12T18:00:05Z', 'brand-c', [...history, third]),
      candidate: { dispatchId: 'd3', brandIds: ['brand-c'] },
      stage: 'lease',
    });
    expect(recheck.eligible).toBe(true);
    expect(recheck.accounting.count).toBe(2);
    expect(recheck.devices.map((device) => device.window.count)).toEqual([2, 2]);
    // Without its identity it would look like a fourth notification.
    expect(evaluateMarketingAllowance(input('2027-01-12T18:00:05Z', 'brand-c', history)).reason).toBe(
      'accounting_day_cap',
    );
  });
});

describe('allowance accounting edge cases', () => {
  const base = [sent('d1', '2027-01-12T09:00:00Z', 'brand-a'), sent('d2', '2027-01-12T10:00:00Z', 'brand-b')];

  it('released exposure never counts; held (accepted or uncertain) always does', () => {
    const released = [...base, sent('d3', '2027-01-12T11:00:00Z', 'brand-c', { exposure: 'released' })];
    expect(evaluateMarketingAllowance(input('2027-01-12T17:00:00Z', 'brand-d', released)).eligible).toBe(
      true,
    );
    const uncertain = [...base, sent('d3', '2027-01-12T11:00:00Z', 'brand-c')];
    expect(evaluateMarketingAllowance(input('2027-01-12T17:00:00Z', 'brand-d', uncertain)).reason).toBe(
      'accounting_day_cap',
    );
  });

  it('a duplicate logical dispatch counts once; a conflicting copy counts as held', () => {
    const duplicated = [...base, base[0] as DispatchEvidence, { ...(base[0] as DispatchEvidence) }];
    expect(
      evaluateMarketingAllowance(input('2027-01-12T17:00:00Z', 'brand-d', duplicated)).accounting.count,
    ).toBe(2);
    const conflicting = [
      sent('d1', '2027-01-12T09:00:00Z', 'brand-a', { exposure: 'released' }),
      sent('d1', '2027-01-12T09:00:00Z', 'brand-a'),
    ];
    expect(evaluateMarketingAllowance(input('2027-01-12T17:00:00Z', 'brand-a', conflicting)).reason).toBe(
      'accounting_brand_cap',
    );
  });

  it('a grouped brand that consumes no slot (P06-D07 option b) still counts toward the daily three', () => {
    const grouped = [
      sent('d1', '2027-01-12T09:00:00Z', 'brand-a', {
        brandIds: ['brand-a', 'brand-b'],
        consumesBrandSlot: false,
      }),
    ];
    const decision = evaluateMarketingAllowance(input('2027-01-12T17:00:00Z', 'brand-b', grouped));
    expect(decision.eligible).toBe(true);
    expect(decision.accounting.count).toBe(1);
  });

  it('authorization before a device midnight and revalidation after it: the dispatch counts in both local dates', () => {
    // Authorized 07:59Z Jan 13 (23:59 LA Jan 12), leased at 08:01Z (00:01 LA Jan 13).
    const late = sent('late', '2027-01-13T07:59:00Z', 'brand-a', {
      lastLeasedAt: at('2027-01-13T08:01:00Z'),
    });
    const day2 = (iso: string, id: string) => sent(id, iso, `brand-${id}`);
    const history = [late, day2('2027-01-13T08:30:00Z', 'b'), day2('2027-01-13T09:00:00Z', 'c')];
    const decision = evaluateMarketingAllowance(
      input('2027-01-13T17:00:00Z', 'brand-d', history, { devices: [PHONE], customerZone: LA }),
    );
    expect(decision.devices[0]).toMatchObject({ localDate: '2027-01-13', reasons: ['device_day_cap'] });
    // The recheck at its own lease does not count the late dispatch against itself.
    const recheck = evaluateMarketingAllowance({
      ...input('2027-01-13T08:01:00Z', 'brand-a', [late], { devices: [PHONE], customerZone: LA }),
      candidate: { dispatchId: 'late', brandIds: ['brand-a'] },
      stage: 'lease',
    });
    expect(recheck.devices[0]?.window.count).toBe(0);
  });

  it('the 2-minute guard refuses authorization but not a lease recheck; no lease after the row ends', () => {
    expect(evaluateMarketingAllowance(input('2027-01-12T21:58:30Z', 'brand-z', [])).reason).toBe(
      'authorization_guard',
    );
    const lease = evaluateMarketingAllowance({
      ...input('2027-01-12T21:58:30Z', 'brand-z', []),
      stage: 'lease',
      devices: [PHONE],
    });
    expect(lease.reason).toBe(null);
    const afterEnd = evaluateMarketingAllowance({
      ...input('2027-01-12T22:00:05Z', 'brand-z', []),
      accountingDay: beirutDay1,
      stage: 'lease',
    });
    expect(afterEnd.reason).toBe('accounting_day_cap');
  });

  it('two devices in Dubai and Beirut (ADR 0022 example 8): the quiet phone is skipped, the tablet receives', () => {
    const dubaiDay = openExposureDay({
      now: at('2027-01-12T17:30:00Z'),
      zone: 'Asia/Dubai',
      previousEnd: null,
    });
    const decision = evaluateMarketingAllowance({
      now: at('2027-01-12T17:30:00Z'),
      candidate: { brandIds: ['brand-a'] },
      history: [],
      accountingDay: dubaiDay,
      customerZone: 'Asia/Dubai',
      devices: [
        { bindingId: 'phone-dubai', zone: 'Asia/Dubai' },
        { bindingId: 'tablet-beirut', zone: BEIRUT },
      ],
    });
    expect(decision.eligibleDevices).toEqual(['tablet-beirut']);
    expect(decision.devices[0]?.reasons).toEqual(['quiet_hours']);
  });

  it('a device without a zone uses the customer zone; no device at all is refused', () => {
    const decision = evaluateMarketingAllowance(
      input('2027-01-12T17:00:00Z', 'brand-a', [], { devices: [{ bindingId: 'unknown', zone: null }] }),
    );
    expect(decision.devices[0]?.zone).toBe(BEIRUT);
    expect(
      evaluateMarketingAllowance(input('2027-01-12T17:00:00Z', 'brand-a', [], { devices: [] })).reason,
    ).toBe('no_device');
  });

  it('a zone change after three in Beirut (examples 9 and 10): checks 2 and 3 hold until the new local dates begin', () => {
    const history = [sent('d1', '2027-01-12T08:00:00Z', 'cedar-cup')];
    const paris = { customerZone: 'Europe/Paris', devices: [{ bindingId: 'phone', zone: 'Europe/Paris' }] };
    // 19:30Z: the zone became Paris; Cedar Cup still refused in the Beirut row; other brands may go.
    expect(
      evaluateMarketingAllowance(input('2027-01-12T19:30:00Z', 'cedar-cup', history, paris)).reason,
    ).toBe('accounting_brand_cap');
    expect(evaluateMarketingAllowance(input('2027-01-12T19:30:00Z', 'olive', history, paris)).eligible).toBe(
      true,
    );
    // 22:30Z: a new accounting row, but Paris is still on 12 January (until 23:00Z): check 2 still holds Cedar Cup.
    const parisRow = openExposureDay({
      now: at('2027-01-12T22:30:00Z'),
      zone: 'Europe/Paris',
      previousEnd: beirutDay1.endsAt,
    });
    const late = evaluateMarketingAllowance({
      ...input('2027-01-12T22:30:00Z', 'cedar-cup', history, paris),
      accountingDay: parisRow,
    });
    expect(late.reason).toBe('customer_brand_cap');
    // Quiet in Paris from 20:00Z anyway; at 08:00Z on 13 January Cedar Cup is free in every check.
    const morning = evaluateMarketingAllowance({
      ...input('2027-01-13T08:00:00Z', 'cedar-cup', history, paris),
      accountingDay: parisRow,
    });
    expect(morning.eligible).toBe(true);
  });

  it('a manual change of the phone clock changes nothing: only the server instant is an input', () => {
    // The same server instant gives the same answer whatever the device believes the time is; there is no
    // device-clock field to supply.
    const one = evaluateMarketingAllowance(input('2027-01-12T17:00:00Z', 'brand-a', base));
    const two = evaluateMarketingAllowance(input('2027-01-12T17:00:00Z', 'brand-a', base));
    expect(one).toEqual(two);
    expect(Object.keys(input('2027-01-12T17:00:00Z', 'brand-a', base)).sort()).toEqual(
      ['accountingDay', 'candidate', 'customerZone', 'devices', 'history', 'now'].sort(),
    );
  });

  it('refuses a fixed offset or Etc zone instead of guessing', () => {
    expect(() =>
      evaluateMarketingAllowance(input('2027-01-12T17:00:00Z', 'brand-a', [], { customerZone: '+02:00' })),
    ).toThrow(RangeError);
    expect(() =>
      evaluateMarketingAllowance(
        input('2027-01-12T17:00:00Z', 'brand-a', [], { devices: [{ bindingId: 'x', zone: 'Etc/GMT-2' }] }),
      ),
    ).toThrow(RangeError);
  });
});
