import { describe, expect, it } from 'vitest';
import {
  addLocalDays,
  coverageLimit,
  decideExtension,
  earnedUnits,
  isOfferedChoice,
  isValidTimeZone,
  localDateOf,
  localTimeOf,
  maxEndDate,
  programPhase,
  programWindow,
  scheduleProblems,
  selectPrograms,
  termsProblems,
  zonedToUtc,
  type EarningRule,
  type ProgramTerms,
  type PurchaseInputs,
  type SelectionCandidate,
} from '../src/index.js';

/**
 * Phase 03: program terms, schedule, coverage, extension and the sharing/exclusive selection
 * (business flow: Creating a loyalty program; docs/delivery/phases/03-programs.md).
 */
const BEIRUT = 'Asia/Beirut';
const at = (iso: string) => new Date(iso);

const stamps: EarningRule = {
  mechanic: 'stamps',
  threshold: 10,
  stampsPerItem: 1,
  qualifyingItem: 'Coffee cup',
};
const points: EarningRule = {
  mechanic: 'points',
  threshold: 100,
  currency: 'USD',
  unitMinor: 100,
  pointsPerUnit: 1,
};

const terms = (overrides: Partial<ProgramTerms> = {}): ProgramTerms => ({
  name: 'Christmas Royal',
  description: 'Ten coffees, one on us.',
  emblem: 'cup',
  earning: stamps,
  reward: { kind: 'item', description: 'Free coffee' },
  sharing: 'sharing',
  returnPolicy: 'honor_until_deadline',
  schedule: { timeZone: BEIRUT, startDate: '2027-06-15', endDate: '2027-07-15', endCutoff: '22:00' },
  ...overrides,
});

describe('local dates and time zones', () => {
  it('accepts IANA zones and rejects nonsense', () => {
    expect(isValidTimeZone('Asia/Beirut')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });

  it('converts a local cutoff to UTC with the summer offset (Beirut, UTC+3)', () => {
    expect(zonedToUtc('2027-07-15', '22:00', BEIRUT).toISOString()).toBe('2027-07-15T19:00:00.000Z');
    expect(zonedToUtc('2027-01-15', '22:00', BEIRUT).toISOString()).toBe('2027-01-15T20:00:00.000Z');
  });

  it('moves a local time inside a spring-forward gap to the first valid instant', () => {
    // Europe/London: 01:30 on March 28, 2027 does not exist (01:00 → 02:00).
    const london = zonedToUtc('2027-03-28', '01:30', 'Europe/London');
    expect(localTimeOf(london, 'Europe/London')).toBe('02:00');
    expect(london.toISOString()).toBe('2027-03-28T01:00:00.000Z');
    // Beirut springs forward at midnight: a program starting that day opens at 01:00 local.
    const beirut = zonedToUtc('2027-03-28', '00:00', BEIRUT);
    expect(localDateOf(beirut, BEIRUT)).toBe('2027-03-28');
    expect(localTimeOf(beirut, BEIRUT)).toBe('01:00');
  });

  it('takes the first occurrence of an ambiguous fall-back time', () => {
    // Europe/London: 01:30 on October 31, 2027 happens twice; the first is still UTC+1.
    expect(zonedToUtc('2027-10-31', '01:30', 'Europe/London').toISOString()).toBe('2027-10-31T00:30:00.000Z');
  });

  it('reads local calendar dates across the date line', () => {
    const instant = at('2027-06-30T22:30:00.000Z');
    expect(localDateOf(instant, 'Asia/Tokyo')).toBe('2027-07-01');
    expect(localDateOf(instant, 'America/New_York')).toBe('2027-06-30');
    expect(addLocalDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addLocalDays('2028-02-28', 1)).toBe('2028-02-29');
  });
});

describe('terms validation', () => {
  it('accepts a complete stamp program and a complete points program', () => {
    expect(termsProblems(terms())).toEqual([]);
    expect(
      termsProblems(
        terms({ earning: points, reward: { kind: 'discount', description: '20% off', percent: 20 } }),
      ),
    ).toEqual([]);
  });

  it('names every structural problem', () => {
    const broken = termsProblems(
      terms({
        name: ' ',
        earning: {
          mechanic: 'points',
          threshold: 0,
          currency: 'EUR' as 'USD',
          unitMinor: 0,
          pointsPerUnit: 1.5,
        },
        reward: { kind: 'discount', description: '', percent: 120 },
        schedule: { timeZone: 'Nowhere', startDate: '2027-02-30', endDate: '2027-01-01', endCutoff: '24:00' },
      }),
    );
    expect(broken).toEqual(
      expect.arrayContaining([
        'name_required',
        'threshold_invalid',
        'currency_unsupported',
        'unit_invalid',
        'points_per_unit_invalid',
        'reward_description_required',
        'reward_percent_invalid',
        'time_zone_invalid',
        'start_date_invalid',
        'cutoff_invalid',
      ]),
    );
  });

  it('refuses an end before the start and a program longer than a year', () => {
    expect(
      termsProblems(
        terms({
          schedule: { timeZone: BEIRUT, startDate: '2027-07-15', endDate: '2027-07-14', endCutoff: '22:00' },
        }),
      ),
    ).toContain('end_before_start');
    expect(
      termsProblems(
        terms({
          schedule: { timeZone: BEIRUT, startDate: '2027-01-01', endDate: '2028-01-05', endCutoff: '22:00' },
        }),
      ),
    ).toContain('program_too_long');
  });
});

describe('window, lifecycle and local cutoff', () => {
  const window = programWindow(terms().schedule);

  it('opens at local midnight on the start date and closes at the local cutoff on the end date', () => {
    expect(window.startsAt.toISOString()).toBe('2027-06-14T21:00:00.000Z');
    expect(window.endsAt.toISOString()).toBe('2027-07-15T19:00:00.000Z');
  });

  it('is scheduled, active, then expired exactly at the cutoff, from the clock alone', () => {
    const phase = (iso: string) => programPhase({ status: 'published', ...window, now: at(iso) });
    expect(phase('2027-06-14T20:59:59.999Z')).toBe('scheduled');
    expect(phase('2027-06-14T21:00:00.000Z')).toBe('active');
    expect(phase('2027-07-15T18:59:59.999Z')).toBe('active'); // 21:59:59 local
    expect(phase('2027-07-15T19:00:00.000Z')).toBe('expired'); // 22:00 local
    expect(programPhase({ status: 'draft', ...window, now: at('2027-07-01T00:00:00.000Z') })).toBe('draft');
  });
});

describe('paid coverage and the maximum end date', () => {
  it('limits the end to the paid-through date and to any participating shop removal', () => {
    const paidThrough = at('2027-06-30T21:00:00.000Z'); // July 1 00:00 Beirut
    expect(coverageLimit({ paidThrough, shopRemovals: [null] })).toEqual(paidThrough);
    const removal = at('2027-06-20T10:00:00.000Z');
    expect(coverageLimit({ paidThrough, shopRemovals: [null, removal] })).toEqual(removal);
    expect(coverageLimit({ paidThrough: null, shopRemovals: [] })).toBeNull();
  });

  it('BRF example: a term ending June 30 allows June 30 as the latest end date, not later', () => {
    const limit = at('2027-06-30T21:00:00.000Z'); // end of June 30 in Beirut
    expect(maxEndDate(limit, BEIRUT, '22:00')).toBe('2027-06-30');
    // A cutoff after the coverage instant moves the latest date one day earlier.
    const morning = at('2027-06-30T07:00:00.000Z'); // 10:00 local on June 30
    expect(maxEndDate(morning, BEIRUT, '22:00')).toBe('2027-06-29');
  });

  it('refuses publication beyond paid coverage, without coverage, or starting in the past', () => {
    const schedule = { timeZone: BEIRUT, startDate: '2027-06-25', endDate: '2027-07-01', endCutoff: '22:00' };
    const now = at('2027-06-25T08:00:00.000Z');
    expect(scheduleProblems({ schedule, now, limit: at('2027-06-30T21:00:00.000Z') })).toEqual([
      'beyond_paid_coverage',
    ]);
    expect(scheduleProblems({ schedule, now, limit: null })).toEqual(['no_paid_coverage']);
    expect(
      scheduleProblems({
        schedule,
        now: at('2027-06-26T08:00:00.000Z'),
        limit: at('2027-07-31T00:00:00.000Z'),
      }),
    ).toEqual(['start_in_past']);
    expect(
      scheduleProblems({
        schedule: { ...schedule, endDate: '2027-06-30' },
        now,
        limit: at('2027-06-30T21:00:00.000Z'),
      }),
    ).toEqual([]);
  });
});

describe('extension', () => {
  const schedule = terms().schedule;
  const { endsAt } = programWindow(schedule);
  const base = {
    status: 'published' as const,
    schedule,
    currentEndsAt: endsAt,
    limit: at('2027-08-31T21:00:00.000Z'),
  };

  it('extends a live program within coverage', () => {
    const decision = decideExtension({
      ...base,
      newEndDate: '2027-08-15',
      now: at('2027-07-01T00:00:00.000Z'),
    });
    expect(decision).toEqual({ kind: 'extend', newEndsAt: zonedToUtc('2027-08-15', '22:00', BEIRUT) });
  });

  it('is unchanged for the same end date, and refuses shortening, expiry, drafts and missing coverage', () => {
    const now = at('2027-07-01T00:00:00.000Z');
    expect(decideExtension({ ...base, newEndDate: '2027-07-15', now })).toEqual({ kind: 'unchanged' });
    expect(decideExtension({ ...base, newEndDate: '2027-07-10', now })).toEqual({
      kind: 'refused',
      reason: 'shortening',
    });
    expect(decideExtension({ ...base, newEndDate: '2027-09-15', now })).toEqual({
      kind: 'refused',
      reason: 'beyond_paid_coverage',
    });
    expect(decideExtension({ ...base, newEndDate: '2027-08-15', now: endsAt })).toEqual({
      kind: 'refused',
      reason: 'program_expired',
    });
    expect(decideExtension({ ...base, status: 'draft', newEndDate: '2027-08-15', now })).toEqual({
      kind: 'refused',
      reason: 'program_not_published',
    });
    expect(decideExtension({ ...base, limit: null, newEndDate: '2027-08-15', now })).toEqual({
      kind: 'refused',
      reason: 'no_paid_coverage',
    });
  });
});

describe('earning arithmetic (integers only)', () => {
  it('stamps per item', () => {
    expect(
      earnedUnits({ ...stamps, stampsPerItem: 2, qualifyingItem: 'Coffee cup' }, { itemCount: 3 }),
    ).toEqual({
      ok: true,
      quantity: 6,
      inputs: { itemCount: 3 },
    });
    expect(earnedUnits(stamps, {})).toEqual({ ok: false, reason: 'missing_item_count' });
    expect(earnedUnits(stamps, { itemCount: 0 })).toEqual({ ok: false, reason: 'nothing_earned' });
    expect(earnedUnits(stamps, { itemCount: 1.5 })).toEqual({ ok: false, reason: 'inputs_invalid' });
  });

  it('points per whole spend unit, in the program currency', () => {
    expect(earnedUnits(points, { spendMinor: 1_299, currency: 'USD' })).toEqual({
      ok: true,
      quantity: 12,
      inputs: { spendMinor: 1_299, currency: 'USD' },
    });
    expect(earnedUnits(points, { spendMinor: 99, currency: 'USD' })).toEqual({
      ok: false,
      reason: 'nothing_earned',
    });
    expect(earnedUnits(points, { spendMinor: 1_000, currency: 'LBP' })).toEqual({
      ok: false,
      reason: 'currency_mismatch',
    });
    expect(earnedUnits(points, { itemCount: 2 })).toEqual({ ok: false, reason: 'missing_spend' });
    const lbp: EarningRule = {
      mechanic: 'points',
      threshold: 50,
      currency: 'LBP',
      unitMinor: 100_000,
      pointsPerUnit: 1,
    };
    expect(earnedUnits(lbp, { spendMinor: 2_500_000, currency: 'LBP' })).toMatchObject({
      ok: true,
      quantity: 25,
    });
  });
});

describe('sharing and exclusive selection', () => {
  const now = at('2027-07-01T10:00:00.000Z');
  const window = programWindow(terms().schedule);
  const candidate = (id: string, overrides: Partial<SelectionCandidate> = {}): SelectionCandidate => ({
    programId: id,
    version: 1,
    status: 'published',
    ...window,
    sharing: 'sharing',
    earning: stamps,
    participating: true,
    earningAllowed: true,
    ...overrides,
  });

  /** One item count per program: each stamp card states its own qualifying quantity. */
  const items = (count: number, ...ids: string[]): PurchaseInputs => ({
    programs: ids.map((programId) => ({ programId, itemCount: count })),
  });

  it('three programs: sharing A and B, exclusive C give exactly two choices, A+B or C alone', () => {
    const result = selectPrograms(
      [candidate('a'), candidate('b'), candidate('c', { sharing: 'exclusive' })],
      items(2, 'a', 'b', 'c'),
      now,
    );
    expect(result.automatic).toBe(false);
    expect(
      result.options.map((option) => [option.kind, option.programs.map((program) => program.programId)]),
    ).toEqual([
      ['sharing_set', ['a', 'b']],
      ['exclusive', ['c']],
    ]);
    expect(isOfferedChoice(result, ['b', 'a'])?.kind).toBe('sharing_set');
    expect(isOfferedChoice(result, ['c'])?.kind).toBe('exclusive');
    // An exclusive choice cannot also credit the sharing set, nor a part of it.
    expect(isOfferedChoice(result, ['a', 'b', 'c'])).toBeNull();
    expect(isOfferedChoice(result, ['a', 'c'])).toBeNull();
    expect(isOfferedChoice(result, ['a'])).toBeNull();
  });

  it('keeps each program its own version, inputs and quantity', () => {
    const result = selectPrograms(
      [candidate('a', { version: 3 }), candidate('p', { earning: points })],
      {
        currency: 'USD',
        programs: [
          { programId: 'a', itemCount: 2 },
          { programId: 'p', eligibleSpendMinor: 2_050 },
        ],
      },
      now,
    );
    expect(result.automatic).toBe(true);
    expect(result.options[0]?.programs).toEqual([
      { programId: 'a', version: 3, quantity: 2, inputs: { itemCount: 2 } },
      { programId: 'p', version: 1, quantity: 20, inputs: { spendMinor: 2_050, currency: 'USD' } },
    ]);
  });

  it('credits all sharing programs automatically; offers each exclusive program alone', () => {
    expect(selectPrograms([candidate('a'), candidate('b')], items(1, 'a', 'b'), now)).toMatchObject({
      automatic: true,
      options: [{ kind: 'sharing_set' }],
    });
    const allExclusive = selectPrograms(
      [candidate('a', { sharing: 'exclusive' }), candidate('b', { sharing: 'exclusive' })],
      items(1, 'a', 'b'),
      now,
    );
    expect(allExclusive.automatic).toBe(false);
    expect(allExclusive.options.map((option) => option.kind)).toEqual(['exclusive', 'exclusive']);
    // A single eligible exclusive program needs no choice.
    expect(selectPrograms([candidate('c', { sharing: 'exclusive' })], items(1, 'c'), now).automatic).toBe(
      true,
    );
  });

  it('excludes expired, scheduled, draft, nonparticipating, frozen and input-less programs, with reasons', () => {
    const later = programWindow({ ...terms().schedule, startDate: '2027-07-10' });
    const result = selectPrograms(
      [
        candidate('expired', { endsAt: at('2027-06-30T00:00:00.000Z') }),
        candidate('scheduled', later),
        candidate('draft', { status: 'draft' }),
        candidate('other-shop', { participating: false }),
        candidate('frozen', { earningAllowed: false }),
        candidate('points', { earning: points }),
        candidate('snapshot', { snapshotInvalid: true }),
        candidate('ok'),
      ],
      items(1, 'expired', 'scheduled', 'draft', 'other-shop', 'frozen', 'snapshot', 'ok'),
      now,
    );
    expect(result.options).toEqual([
      {
        kind: 'sharing_set',
        programs: [{ programId: 'ok', version: 1, quantity: 1, inputs: { itemCount: 1 } }],
      },
    ]);
    expect(Object.fromEntries(result.excluded.map((entry) => [entry.programId, entry.reason]))).toEqual({
      expired: 'expired',
      scheduled: 'not_started',
      draft: 'not_published',
      'other-shop': 'shop_not_participating',
      frozen: 'subscription_inactive',
      points: 'missing_spend',
      snapshot: 'version_snapshot_invalid',
    });
  });

  it('offers nothing when no program is eligible', () => {
    expect(selectPrograms([candidate('a', { earningAllowed: false })], items(1, 'a'), now)).toMatchObject({
      automatic: false,
      options: [],
    });
  });
});

describe('spend amounts', () => {
  it('parses decimal strings into minor units without floating point', async () => {
    const { parseSpend, formatSpend } = await import('../src/index.js');
    // The full input matrix is money-input.test.ts.
    expect(parseSpend('12.5', 'USD', 'en')).toBe(1_250);
    expect(parseSpend('0.07', 'USD', 'en')).toBe(7);
    expect(parseSpend('١٠٫', 'USD', 'en')).toBeNull();
    expect(parseSpend('١٠', 'USD', 'en')).toBe(1_000);
    expect(parseSpend('1.234', 'USD', 'en')).toBeNull();
    expect(parseSpend('100000', 'LBP', 'en')).toBe(100_000);
    expect(parseSpend('1.5', 'LBP', 'en')).toBeNull();
    expect(formatSpend(1_250, 'USD')).toBe('$12.50');
    expect(formatSpend(100_000, 'LBP')).toMatch(/100,000/);
  });
});
