import { afterEach, describe, expect, it } from 'vitest';
import {
  acceptedEarningInputs,
  addMonths,
  addMonthsInZone,
  addTermMonths,
  bankTransferCapture,
  earnedUnits,
  earningInputFor,
  localDateOf,
  localTimeOf,
  programEarningInputs,
  selectPrograms,
  shopCoverageAt,
  snapshotProblems,
  type EarningRule,
  type ProgramTerms,
  type SelectionCandidate,
  type ShopHistoryFacts,
} from '../src/index.js';

/**
 * Final phase 03 corrections: market-calendar terms (finding 1), program-specific purchase inputs
 * (finding 2), slot activation in historical shop coverage (finding 3), complete snapshots
 * (finding 5) and the inclusive Visit card minimum (owner decision 16, R13).
 */
const d = (iso: string) => new Date(iso);
const BEIRUT = 'Asia/Beirut';
const local = (instant: Date, zone = BEIRUT) => `${localDateOf(instant, zone)} ${localTimeOf(instant, zone)}`;

/** A bank value date's instant: 00:00 local in the zone (revision R11). */
function valueInstant(valueDate: string, zone = BEIRUT): Date {
  const capture = bankTransferCapture({
    valueDate,
    timeZone: zone,
    eligibleFrom: d('2020-01-01T00:00:00Z'),
    now: d('2035-01-01T00:00:00Z'),
  });
  if (!capture.ok) throw new Error(capture.reason);
  return capture.capturedAt;
}

describe('market-calendar terms for date-only bank payments (finding 1)', () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it('March 1 in Beirut plus three months is June 1, 00:00 Beirut (UTC arithmetic gave May 29)', () => {
    const start = valueInstant('2027-03-01');
    expect(start).toEqual(d('2027-02-28T22:00:00.000Z'));
    const end = addTermMonths(start, 3, BEIRUT);
    expect(local(end)).toBe('2027-06-01 00:00');
    expect(end).toEqual(d('2027-05-31T21:00:00.000Z'));
    // The defect this replaces: UTC fields of local midnight belong to the previous day.
    expect(local(addMonths(start, 3))).toBe('2027-05-29 01:00');
  });

  it('January 1 to April 1 across the March clock change', () => {
    const end = addTermMonths(valueInstant('2027-01-01'), 3, BEIRUT);
    expect(local(end)).toBe('2027-04-01 00:00');
    expect(end).toEqual(d('2027-03-31T21:00:00.000Z'));
  });

  it('clamps month ends: January 31 plus one and three months; leap and non-leap February', () => {
    expect(local(addTermMonths(valueInstant('2027-01-31'), 3, BEIRUT))).toBe('2027-04-30 00:00');
    expect(local(addMonthsInZone(valueInstant('2027-01-31'), 1, BEIRUT))).toBe('2027-02-28 00:00');
    expect(local(addMonthsInZone(valueInstant('2028-01-31'), 1, BEIRUT))).toBe('2028-02-29 00:00');
    expect(local(addTermMonths(valueInstant('2027-11-29'), 3, BEIRUT))).toBe('2028-02-29 00:00');
    expect(local(addTermMonths(valueInstant('2028-02-29'), 12, BEIRUT))).toBe('2029-02-28 00:00');
  });

  it('twelve-month terms keep the local date', () => {
    expect(local(addTermMonths(valueInstant('2027-03-01'), 12, BEIRUT))).toBe('2028-03-01 00:00');
    expect(local(addTermMonths(valueInstant('2027-10-31'), 12, BEIRUT))).toBe('2028-10-31 00:00');
  });

  it('works for positive and negative offsets and half-hour zones', () => {
    for (const zone of [
      'America/New_York',
      'America/Sao_Paulo',
      'Asia/Dubai',
      'Asia/Kolkata',
      'Pacific/Auckland',
    ]) {
      const end = addTermMonths(valueInstant('2027-03-01', zone), 3, zone);
      expect(local(end, zone)).toBe('2027-06-01 00:00');
    }
  });

  it('does not depend on the process time zone', () => {
    const start = valueInstant('2027-03-01');
    const results = ['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Beirut'].map((zone) => {
      process.env.TZ = zone;
      return addTermMonths(start, 3, BEIRUT).toISOString();
    });
    expect(new Set(results).size).toBe(1);
  });

  it('resolves a nonexistent local midnight to the first instant after the gap', () => {
    // Beirut springs forward at 00:00 on the last Sunday of March (March 28, 2027).
    const end = addTermMonths(valueInstant('2026-12-28'), 3, BEIRUT);
    expect(local(end)).toBe('2027-03-28 01:00');
  });

  it('resolves an ambiguous local time to its first occurrence and keeps seconds and milliseconds', () => {
    // 23:30 on October 30, 2027 occurs twice in Beirut (clocks fall back at 00:00 on October 31).
    const start = d('2027-07-30T20:30:15.250Z'); // 23:30:15.250 Beirut (UTC+3)
    const end = addMonthsInZone(start, 3, BEIRUT);
    expect(end).toEqual(d('2027-10-30T20:30:15.250Z'));
  });

  it('keeps the UTC calendar for timestamped card terms (unchanged since phase 02)', () => {
    const capture = d('2027-01-31T10:15:00.000Z');
    expect(addTermMonths(capture, 1, null)).toEqual(addMonths(capture, 1));
    expect(addTermMonths(capture, 1, null)).toEqual(d('2027-02-28T10:15:00.000Z'));
  });

  it('appends an extension to a bank-dated boundary in that boundary’s calendar, whoever pays', () => {
    const paidThrough = addTermMonths(valueInstant('2026-12-01'), 3, BEIRUT);
    expect(local(paidThrough)).toBe('2027-03-01 00:00');
    expect(local(addTermMonths(paidThrough, 3, BEIRUT))).toBe('2027-06-01 00:00');
    // The UTC calendar on the same boundary would drift to May 29.
    expect(local(addTermMonths(paidThrough, 3, null))).toBe('2027-05-29 01:00');
  });
});

describe('historical shop coverage: slot activation and shop activation (finding 3)', () => {
  const activated = d('2027-01-01T08:00:00Z');
  const shop = (
    slots: ShopHistoryFacts['slots'],
    overrides: Partial<ShopHistoryFacts> = {},
  ): ShopHistoryFacts => ({
    shopActivatedAt: activated,
    shopLifecycle: 'active',
    slots,
    ...overrides,
  });
  const paid = d('2027-02-01T10:00:00Z');
  const confirmed = d('2027-02-03T10:00:00Z');

  it('counts an add-on from its settlement, not from a capture confirmed later', () => {
    const facts = shop([
      {
        status: 'active',
        subscribedAt: paid,
        activatedAt: confirmed,
        endedAt: null,
        removalEffectiveAt: null,
      },
    ]);
    expect(shopCoverageAt(facts, d('2027-02-02T10:00:00Z'))).toEqual({
      status: 'ineligible',
      reason: 'shop_not_covered',
    });
    expect(shopCoverageAt(facts, confirmed)).toEqual({ status: 'eligible', basis: 'paid_coverage' });
  });

  it('never fills the gap between a removal and a new slot for the same shop', () => {
    const facts = shop(
      [
        {
          status: 'removed',
          subscribedAt: paid,
          activatedAt: paid,
          endedAt: d('2027-03-01T10:00:00Z'),
          removalEffectiveAt: d('2027-03-01T10:00:00Z'),
        },
        {
          status: 'active',
          subscribedAt: d('2027-04-01T10:00:00Z'),
          activatedAt: d('2027-04-02T10:00:00Z'),
          endedAt: null,
          removalEffectiveAt: null,
        },
      ],
      { shopLifecycle: 'active' },
    );
    expect(shopCoverageAt(facts, d('2027-02-15T10:00:00Z'))).toMatchObject({ status: 'eligible' });
    // The exact removal boundary is excluded.
    expect(shopCoverageAt(facts, d('2027-03-01T10:00:00Z'))).toMatchObject({ status: 'ineligible' });
    expect(shopCoverageAt(facts, d('2027-03-20T10:00:00Z'))).toMatchObject({ status: 'ineligible' });
    expect(shopCoverageAt(facts, d('2027-04-01T12:00:00Z'))).toMatchObject({ status: 'ineligible' });
    expect(shopCoverageAt(facts, d('2027-04-02T10:00:00Z'))).toMatchObject({ status: 'eligible' });
  });

  it('is unresolved when a paid slot has no recorded activation, never eligible', () => {
    const facts = shop([
      { status: 'active', subscribedAt: paid, activatedAt: null, endedAt: null, removalEffectiveAt: null },
    ]);
    expect(shopCoverageAt(facts, confirmed)).toEqual({
      status: 'unresolved',
      reason: 'shop_evidence_missing',
    });
    expect(shopCoverageAt(facts, d('2027-01-15T00:00:00Z'))).toEqual({
      status: 'ineligible',
      reason: 'shop_not_covered',
    });
  });

  it('requires the shop to have been verified and activated by then', () => {
    const slot = {
      status: 'active',
      subscribedAt: paid,
      activatedAt: paid,
      endedAt: null,
      removalEffectiveAt: null,
    };
    expect(
      shopCoverageAt(
        shop([slot], { shopActivatedAt: null, shopLifecycle: 'pending_verification' }),
        confirmed,
      ),
    ).toEqual({
      status: 'ineligible',
      reason: 'shop_not_active',
    });
    // Active today without the activation record: cannot be judged, never assumed.
    expect(
      shopCoverageAt(shop([slot], { shopActivatedAt: null, shopLifecycle: 'active' }), confirmed),
    ).toEqual({
      status: 'unresolved',
      reason: 'shop_evidence_missing',
    });
    expect(shopCoverageAt(shop([slot], { shopActivatedAt: d('2027-02-05T00:00:00Z') }), confirmed)).toEqual({
      status: 'ineligible',
      reason: 'shop_not_active',
    });
  });
});

describe('program-specific purchase inputs (finding 2)', () => {
  const now = d('2027-07-01T10:00:00.000Z');
  const window = { startsAt: d('2027-06-01T00:00:00Z'), endsAt: d('2027-08-01T00:00:00Z') };
  const coffee: EarningRule = {
    mechanic: 'stamps',
    threshold: 10,
    stampsPerItem: 1,
    qualifyingItem: 'Coffee',
  };
  const sandwich: EarningRule = {
    mechanic: 'stamps',
    threshold: 8,
    stampsPerItem: 1,
    qualifyingItem: 'Sandwich',
  };
  const visit = (minSpendMinor: number): EarningRule => ({
    mechanic: 'visits',
    threshold: 5,
    currency: 'USD',
    minSpendMinor,
  });
  const spend: EarningRule = {
    mechanic: 'points',
    threshold: 100,
    currency: 'USD',
    unitMinor: 100,
    pointsPerUnit: 1,
  };
  const candidate = (
    id: string,
    earning: EarningRule,
    overrides: Partial<SelectionCandidate> = {},
  ): SelectionCandidate => ({
    programId: id,
    version: 1,
    status: 'published',
    ...window,
    sharing: 'sharing',
    earning,
    participating: true,
    earningAllowed: true,
    ...overrides,
  });
  const credited = (result: ReturnType<typeof selectPrograms>) =>
    Object.fromEntries(
      result.options.flatMap((option) => option.programs).map((p) => [p.programId, p.quantity]),
    );
  const reasons = (result: ReturnType<typeof selectPrograms>) =>
    Object.fromEntries(result.excluded.map((entry) => [entry.programId, entry.reason]));

  it('three coffees credit the coffee card only, never the sandwich card', () => {
    const result = selectPrograms(
      [candidate('coffee', coffee), candidate('sandwich', sandwich)],
      { programs: [{ programId: 'coffee', itemCount: 3 }] },
      now,
    );
    expect(credited(result)).toEqual({ coffee: 3 });
    expect(reasons(result)).toEqual({ sandwich: 'missing_item_count' });
    // An explicit zero for the sandwich card earns nothing either.
    const zero = selectPrograms(
      [candidate('coffee', coffee), candidate('sandwich', sandwich)],
      {
        programs: [
          { programId: 'coffee', itemCount: 3 },
          { programId: 'sandwich', itemCount: 0 },
        ],
      },
      now,
    );
    expect(credited(zero)).toEqual({ coffee: 3 });
    expect(reasons(zero)).toEqual({ sandwich: 'nothing_earned' });
  });

  it('two stamp cards with the identical qualifying item share a reuse key; each still states its value', () => {
    const second: EarningRule = { ...coffee, stampsPerItem: 2, qualifyingItem: ' Coffee ' };
    expect(earningInputFor(coffee).reuseKey).toBe('item:Coffee');
    expect(earningInputFor(second).reuseKey).toBe('item:Coffee');
    expect(earningInputFor(sandwich).reuseKey).not.toBe(earningInputFor(coffee).reuseKey);
    expect(earningInputFor({ ...coffee, qualifyingItem: 'Coffee cup' }).reuseKey).not.toBe('item:Coffee');
    expect(earningInputFor({ mechanic: 'stamps', threshold: 5, stampsPerItem: 1 }).reuseKey).toBeNull();
    const result = selectPrograms(
      [candidate('a', coffee), candidate('b', second)],
      {
        programs: [
          { programId: 'a', itemCount: 2 },
          { programId: 'b', itemCount: 2 },
        ],
      },
      now,
    );
    expect(credited(result)).toEqual({ a: 2, b: 4 });
  });

  it('spend targets take their own eligible spend; it is never shared', () => {
    expect(earningInputFor(spend).reuseKey).toBeNull();
    const result = selectPrograms(
      [candidate('p1', spend), candidate('p2', { ...spend, pointsPerUnit: 2 })],
      {
        currency: 'USD',
        transactionSpendMinor: 5_000,
        programs: [
          { programId: 'p1', eligibleSpendMinor: 3_000 },
          { programId: 'p2', eligibleSpendMinor: 1_250 },
        ],
      },
      now,
    );
    expect(credited(result)).toEqual({ p1: 30, p2: 24 });
    // The transaction total is not an eligible spend: without its own entry a spend target earns nothing.
    const missing = selectPrograms(
      [candidate('p1', spend)],
      { currency: 'USD', transactionSpendMinor: 5_000 },
      now,
    );
    expect(reasons(missing)).toEqual({ p1: 'missing_spend' });
  });

  it('visit cards share the transaction total and apply their own inclusive minimums (decision 16)', () => {
    const cards = [
      candidate('v499', visit(499)),
      candidate('v500', visit(500)),
      candidate('v501', visit(501)),
    ];
    const result = selectPrograms(cards, { currency: 'USD', transactionSpendMinor: 500 }, now);
    expect(credited(result)).toEqual({ v499: 1, v500: 1 });
    expect(reasons(result)).toEqual({ v501: 'below_minimum_spend' });
  });

  it('decision 16 boundary table for a $5.00 minimum, one visit whatever the amount', () => {
    for (const [spent, visits] of [
      [499, 0],
      [500, 1],
      [501, 1],
      [5_000, 1],
    ] as const) {
      const earned = earnedUnits(visit(500), { transactionSpendMinor: spent, currency: 'USD' });
      expect(earned.ok ? earned.quantity : 0).toBe(visits);
    }
  });

  it('refuses a wrong currency per program', () => {
    const result = selectPrograms(
      [candidate('v', visit(500)), candidate('p', spend)],
      {
        currency: 'LBP',
        transactionSpendMinor: 900_000,
        programs: [{ programId: 'p', eligibleSpendMinor: 900_000 }],
      },
      now,
    );
    expect(reasons(result)).toEqual({ v: 'currency_mismatch', p: 'currency_mismatch' });
  });

  it('refuses inputs for unknown or other programs, repeats and misrouted fields as a whole', () => {
    const candidates = [candidate('coffee', coffee), candidate('v', visit(500)), candidate('p', spend)];
    expect(selectPrograms(candidates, { programs: [{ programId: 'elsewhere', itemCount: 1 }] }, now)).toEqual(
      {
        automatic: false,
        options: [],
        excluded: [],
        inputProblems: [{ programId: 'elsewhere', problem: 'unknown_program_input' }],
      },
    );
    expect(
      selectPrograms(
        candidates,
        {
          programs: [
            { programId: 'coffee', itemCount: 1 },
            { programId: 'coffee', itemCount: 2 },
          ],
        },
        now,
      ).inputProblems,
    ).toEqual([{ programId: 'coffee', problem: 'duplicate_program_input' }]);
    expect(
      selectPrograms(
        candidates,
        {
          programs: [
            { programId: 'coffee', eligibleSpendMinor: 100 },
            { programId: 'v', itemCount: 1 },
            { programId: 'p', itemCount: 1 },
          ],
        },
        now,
      ).inputProblems.map((problem) => problem.problem),
    ).toEqual(['input_not_applicable', 'input_not_applicable', 'input_not_applicable']);
  });

  it('excludes an unauthorized or other-brand candidate (not participating) even with inputs', () => {
    const result = selectPrograms(
      [candidate('own', coffee), candidate('foreign', coffee, { participating: false })],
      {
        programs: [
          { programId: 'own', itemCount: 1 },
          { programId: 'foreign', itemCount: 1 },
        ],
      },
      now,
    );
    expect(credited(result)).toEqual({ own: 1 });
    expect(reasons(result)).toEqual({ foreign: 'shop_not_participating' });
  });

  it('mixes sharing and exclusive programs with their own inputs, deterministically', () => {
    const candidates = [
      candidate('z-visit', visit(500)),
      candidate('a-coffee', coffee),
      candidate('m-spend', spend, { sharing: 'exclusive' }),
    ];
    const inputs = {
      currency: 'USD',
      transactionSpendMinor: 1_200,
      programs: [
        { programId: 'm-spend', eligibleSpendMinor: 800 },
        { programId: 'a-coffee', itemCount: 2 },
      ],
    };
    const first = selectPrograms(candidates, inputs, now);
    expect(first.automatic).toBe(false);
    expect(
      first.options.map((option) => [option.kind, option.programs.map((p) => [p.programId, p.quantity])]),
    ).toEqual([
      [
        'sharing_set',
        [
          ['a-coffee', 2],
          ['z-visit', 1],
        ],
      ],
      ['exclusive', [['m-spend', 8]]],
    ]);
    expect(selectPrograms([...candidates].reverse(), inputs, now)).toEqual(first);
  });

  it('derives each program’s own inputs and the ledger’s accepted facts', () => {
    const purchase = {
      currency: 'USD',
      transactionSpendMinor: 900,
      programs: [{ programId: 'c', itemCount: 4 }],
    };
    expect(programEarningInputs(coffee, 'c', purchase)).toEqual({ ok: true, inputs: { itemCount: 4 } });
    expect(programEarningInputs(sandwich, 's', purchase)).toEqual({ ok: true, inputs: {} });
    expect(programEarningInputs(visit(500), 'v', purchase)).toEqual({
      ok: true,
      inputs: { transactionSpendMinor: 900, currency: 'USD' },
    });
    expect(acceptedEarningInputs('stamps', { itemCount: 4, currency: 'USD' })).toEqual({
      ok: true,
      inputs: { itemCount: 4 },
    });
    expect(acceptedEarningInputs('stamps', { itemCount: 4, spendMinor: 10 })).toEqual({ ok: false });
    expect(
      acceptedEarningInputs('visits', { transactionSpendMinor: 500, currency: 'USD', itemCount: 1 }),
    ).toEqual({ ok: false });
    expect(acceptedEarningInputs('points', { spendMinor: 500, currency: 'USD' })).toEqual({
      ok: true,
      inputs: { spendMinor: 500, currency: 'USD' },
    });
  });
});

describe('complete snapshot checks (finding 5)', () => {
  const program: ProgramTerms = {
    name: 'Coffee card',
    description: '',
    emblem: 'cup',
    earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee' },
    reward: { kind: 'item', description: 'Free coffee' },
    sharing: 'sharing',
    returnPolicy: 'honor_until_deadline',
    schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '22:00' },
  };
  const endsAt = d('2027-07-15T19:00:00Z');

  it('accepts the snapshot itself, a content correction and an extension version', () => {
    expect(snapshotProblems(program, program, endsAt)).toEqual([]);
    expect(snapshotProblems({ ...program, name: 'Old name', emblem: 'star' }, program, endsAt)).toEqual([]);
    expect(
      snapshotProblems(
        { ...program, schedule: { ...program.schedule, endDate: '2027-07-01' } },
        program,
        d('2027-07-01T19:00:00Z'),
      ),
    ).toEqual([]);
  });

  it('accepts a legacy stamp card without a qualifying item when the program has none', () => {
    const legacy = {
      ...program,
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1 } as EarningRule,
    };
    expect(snapshotProblems(legacy, legacy, endsAt)).toEqual([]);
  });

  it('names every contradicted commercial field', () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ earning: { ...program.earning, stampsPerItem: 2 } }, 'earning'],
      [{ earning: { ...program.earning, qualifyingItem: 'Tea' } }, 'earning'],
      [{ reward: { kind: 'item', description: 'Free tea' } }, 'reward'],
      [{ sharing: 'exclusive' }, 'sharing'],
      [{ returnPolicy: 'pause_until_requalified' }, 'returnPolicy'],
      [{ schedule: { ...program.schedule, timeZone: 'Asia/Dubai' } }, 'schedule.timeZone'],
      [{ schedule: { ...program.schedule, startDate: '2027-05-01' } }, 'schedule.startDate'],
      [{ schedule: { ...program.schedule, endCutoff: '23:00' } }, 'schedule.endCutoff'],
      [{ schedule: { ...program.schedule, endDate: '2027-08-15' } }, 'schedule.endDate'],
    ];
    for (const [change, field] of cases) {
      expect(snapshotProblems({ ...program, ...change }, program, endsAt)).toContain(field);
    }
    const visits: ProgramTerms = {
      ...program,
      earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
    };
    expect(
      snapshotProblems({ ...visits, earning: { ...visits.earning, minSpendMinor: 501 } }, visits, endsAt),
    ).toEqual(['earning']);
    const points: ProgramTerms = {
      ...program,
      earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
    };
    expect(
      snapshotProblems({ ...points, earning: { ...points.earning, unitMinor: 50 } }, points, endsAt),
    ).toEqual(['earning']);
    expect(
      snapshotProblems({ ...points, earning: { ...points.earning, currency: 'LBP' } }, points, endsAt),
    ).toEqual(['earning']);
    expect(snapshotProblems(null, program, endsAt)).toEqual(['terms']);
  });
});
