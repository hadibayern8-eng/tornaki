import { describe, expect, it } from 'vitest';
import {
  HOUR_MS,
  PROGRAM_LIMITS,
  accountEntitlementAt,
  addMonths,
  availabilityIntervals,
  bankTransferCapture,
  earnedUnits,
  earningInputFor,
  earningRuleOf,
  localDateOf,
  shopCoverageAt,
  templateOf,
  templatesForPlan,
  termsProblems,
  unavailableWithin,
  versionAt,
  versionWindowAt,
  zonedToUtc,
  type HistoryFacts,
  type ProgramTerms,
} from '../src/index.js';

const d = (iso: string) => new Date(iso);
const h = (base: Date, hours: number) => new Date(base.getTime() + hours * HOUR_MS);

describe('Basic templates', () => {
  const visits = { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 } as const;

  it('catalogs exactly the three Basic templates, inherited by every plan', () => {
    for (const plan of ['basic', 'growth', 'platinum'] as const) {
      expect(templatesForPlan(plan).map((template) => template.id)).toEqual([
        'item_stamp_card',
        'visit_card',
        'spend_target',
      ]);
    }
    expect(templateOf('stamps')).toBe('item_stamp_card');
    expect(templateOf('visits')).toBe('visit_card');
    expect(templateOf('points')).toBe('spend_target');
  });

  it('item stamp card: stamps per qualifying item, three items earn three stamps', () => {
    const rule = { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee' } as const;
    expect(earnedUnits(rule, { itemCount: 3 })).toEqual({ ok: true, quantity: 3, inputs: { itemCount: 3 } });
    expect(earnedUnits({ ...rule, stampsPerItem: 2 }, { itemCount: 3 })).toMatchObject({ quantity: 6 });
    expect(earnedUnits(rule, { spendMinor: 100, currency: 'USD' })).toEqual({
      ok: false,
      reason: 'missing_item_count',
    });
  });

  it('visit card: below, at and above the inclusive minimum; one visit whatever the item count', () => {
    expect(earnedUnits(visits, { transactionSpendMinor: 499, currency: 'USD' })).toEqual({
      ok: false,
      reason: 'below_minimum_spend',
    });
    expect(earnedUnits(visits, { transactionSpendMinor: 500, currency: 'USD' })).toMatchObject({
      ok: true,
      quantity: 1,
    });
    expect(earnedUnits(visits, { transactionSpendMinor: 50_000, currency: 'USD', itemCount: 12 })).toEqual({
      ok: true,
      quantity: 1,
      inputs: { transactionSpendMinor: 50_000, currency: 'USD' },
    });
    expect(earnedUnits(visits, { transactionSpendMinor: 900, currency: 'LBP' })).toEqual({
      ok: false,
      reason: 'currency_mismatch',
    });
    expect(earnedUnits(visits, { itemCount: 2 })).toEqual({ ok: false, reason: 'missing_transaction_spend' });
    expect(earnedUnits(visits, { transactionSpendMinor: 1.5, currency: 'USD' })).toEqual({
      ok: false,
      reason: 'inputs_invalid',
    });
  });

  it('spend target: whole units, exact integers up to the largest LBP purchase', () => {
    const usd = {
      mechanic: 'points',
      threshold: 100,
      currency: 'USD',
      unitMinor: 100,
      pointsPerUnit: 1,
    } as const;
    expect(earnedUnits(usd, { spendMinor: 1_299, currency: 'USD' })).toMatchObject({ quantity: 12 });
    expect(earnedUnits(usd, { spendMinor: 99, currency: 'USD' })).toEqual({
      ok: false,
      reason: 'nothing_earned',
    });
    const lbp = {
      mechanic: 'points',
      threshold: 100,
      currency: 'LBP',
      unitMinor: 1,
      pointsPerUnit: 1000,
    } as const;
    expect(earnedUnits(lbp, { spendMinor: PROGRAM_LIMITS.spendMinorMax, currency: 'LBP' })).toMatchObject({
      quantity: 1e15,
    });
    expect(earnedUnits(lbp, { spendMinor: PROGRAM_LIMITS.spendMinorMax + 1, currency: 'LBP' })).toEqual({
      ok: false,
      reason: 'inputs_invalid',
    });
    expect(Number.isSafeInteger(PROGRAM_LIMITS.spendMinorMax * PROGRAM_LIMITS.pointsPerUnitMax)).toBe(true);
  });

  it('validates each template and reads published snapshots exactly, including older stamp cards', () => {
    const base: ProgramTerms = {
      name: 'Card',
      description: '',
      emblem: 'cup',
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1 },
      reward: { kind: 'item', description: 'Gift' },
      sharing: 'sharing',
      returnPolicy: 'honor_until_deadline',
      schedule: {
        timeZone: 'Asia/Beirut',
        startDate: '2027-06-01',
        endDate: '2027-06-30',
        endCutoff: '22:00',
      },
    };
    expect(termsProblems(base)).toEqual(['qualifying_item_required']);
    expect(termsProblems({ ...base, earning: { ...visits, minSpendMinor: 0 } })).toEqual([
      'min_spend_invalid',
    ]);
    expect(termsProblems({ ...base, earning: visits })).toEqual([]);
    expect(earningRuleOf({ mechanic: 'stamps', threshold: 10, stampsPerItem: 1 })).toEqual({
      mechanic: 'stamps',
      threshold: 10,
      stampsPerItem: 1,
    });
    expect(earningRuleOf(visits)).toEqual(visits);
    expect(earningRuleOf({ mechanic: 'wheel', threshold: 1 })).toBeNull();
    expect(earningRuleOf({ ...visits, minSpendMinor: '500' })).toBeNull();
    expect(earningInputFor(visits)).toEqual({
      kind: 'transaction_spend',
      scope: 'transaction',
      fields: ['transactionSpendMinor', 'currency'],
      currency: 'USD',
      minSpendMinor: 500,
      minimumInclusive: true,
      reuseKey: 'transaction_spend:USD',
    });
  });
});

describe('the version in force at an instant', () => {
  const published = d('2027-06-01T07:00:00Z');
  const versions = [
    { version: 1, createdAt: published, endsAt: d('2027-07-15T19:00:00Z') },
    { version: 2, createdAt: d('2027-06-05T09:00:00Z'), endsAt: d('2027-07-15T19:00:00Z') },
    { version: 3, createdAt: d('2027-07-10T09:00:00Z'), endsAt: d('2027-08-31T19:00:00Z') },
  ];
  const startsAt = d('2027-05-31T21:00:00Z'); // local midnight, before publication

  it('refuses before publication even inside the same local day', () => {
    expect(versionWindowAt({ versions, startsAt, at: d('2027-06-01T05:00:00Z') })).toEqual({
      ok: false,
      reason: 'before_publication',
    });
    expect(versionWindowAt({ versions, startsAt, at: published })).toMatchObject({
      ok: true,
      version: { version: 1 },
    });
  });

  it('applies corrections and extensions from their own publication, never retroactively', () => {
    expect(versionAt(versions, d('2027-06-05T08:59:59Z'))?.version).toBe(1);
    expect(versionAt(versions, d('2027-06-05T09:00:00Z'))?.version).toBe(2);
    expect(versionWindowAt({ versions, startsAt, at: d('2027-07-20T09:00:00Z') })).toMatchObject({
      ok: true,
      version: { version: 3 },
    });
    // Without the extension in force, the same instant was expired.
    expect(
      versionWindowAt({ versions: versions.slice(0, 2), startsAt, at: d('2027-07-20T09:00:00Z') }),
    ).toEqual({
      ok: false,
      reason: 'expired',
    });
  });

  it('orders equal creation times by version number', () => {
    const same = [
      { version: 2, createdAt: published, endsAt: d('2027-08-01T00:00:00Z') },
      { version: 1, createdAt: published, endsAt: d('2027-07-01T00:00:00Z') },
    ];
    expect(versionAt(same, published)?.version).toBe(2);
  });
});

describe('historical entitlement (pure)', () => {
  const R = d('2027-02-04T10:00:00Z');
  const facts = (overrides: Partial<HistoryFacts> = {}): HistoryFacts => ({
    subscription: { status: 'active', frozenAt: null, termStartedAt: d('2027-01-04T10:00:00Z') },
    coveredPeriods: [
      {
        startsAt: d('2027-01-04T10:00:00Z'),
        endsAt: R,
        supersededAt: null,
        activatedAt: d('2027-01-04T10:00:00Z'),
      },
    ],
    graceAttempts: [],
    ...overrides,
  });

  it('counts a backdated period only from its settlement', () => {
    const late = facts({
      coveredPeriods: [
        ...facts().coveredPeriods,
        { startsAt: R, endsAt: addMonths(R, 1), supersededAt: null, activatedAt: h(R, 90) },
      ],
      graceAttempts: [{ renewalFor: R, uncertainSince: R, resolvedAt: h(R, 90) }],
    });
    expect(accountEntitlementAt(late, h(R, 10))).toEqual({ status: 'eligible', basis: 'confirmation_grace' });
    expect(accountEntitlementAt(late, h(R, 80))).toEqual({
      status: 'ineligible',
      reason: 'benefits_unavailable',
    });
    expect(accountEntitlementAt(late, h(R, 91))).toEqual({ status: 'eligible', basis: 'paid_coverage' });
    expect(availabilityIntervals(late)).toEqual([
      { from: d('2027-01-04T10:00:00Z'), until: h(R, 72) },
      { from: h(R, 90), until: addMonths(R, 1) },
    ]);
    expect(unavailableWithin({ from: R, until: h(R, 90) }, availabilityIntervals(late))).toEqual([
      { from: h(R, 72), until: h(R, 90) },
    ]);
  });

  it('ends grace at the first resolution and honours the current freeze', () => {
    const failed = facts({
      subscription: { status: 'frozen', frozenAt: h(R, 20), termStartedAt: d('2027-01-04T10:00:00Z') },
      graceAttempts: [{ renewalFor: R, uncertainSince: R, resolvedAt: h(R, 20) }],
    });
    expect(accountEntitlementAt(failed, h(R, 19))).toMatchObject({ status: 'eligible' });
    expect(accountEntitlementAt(failed, h(R, 21))).toEqual({
      status: 'ineligible',
      reason: 'subscription_frozen',
    });
  });

  it('is unresolved, not eligible, when the settlement or a shop end date is missing', () => {
    const missing = facts({
      coveredPeriods: [{ startsAt: R, endsAt: addMonths(R, 1), supersededAt: null, activatedAt: null }],
    });
    expect(accountEntitlementAt(missing, h(R, 5))).toEqual({
      status: 'unresolved',
      reason: 'coverage_evidence_missing',
    });
    expect(
      shopCoverageAt(
        {
          shopActivatedAt: d('2027-01-01T00:00:00Z'),
          shopLifecycle: 'removed',
          slots: [
            { status: 'removed', subscribedAt: R, activatedAt: R, endedAt: null, removalEffectiveAt: null },
          ],
        },
        h(R, 5),
      ),
    ).toEqual({ status: 'unresolved', reason: 'shop_evidence_missing' });
    expect(
      shopCoverageAt(
        {
          shopActivatedAt: d('2027-01-01T00:00:00Z'),
          shopLifecycle: 'removed',
          slots: [
            {
              status: 'removed',
              subscribedAt: R,
              activatedAt: R,
              endedAt: h(R, 48),
              removalEffectiveAt: h(R, 24),
            },
          ],
        },
        h(R, 30),
      ),
    ).toEqual({ status: 'ineligible', reason: 'shop_not_covered' });
  });
});

describe('bank-transfer value date (owner decision 14)', () => {
  const now = d('2027-01-03T10:00:00Z');
  const eligibleFrom = d('2026-12-30T08:00:00Z');

  it('dates the payment at the start of the value date in the market zone: January 1 runs to April 1', () => {
    const decision = bankTransferCapture({
      valueDate: '2027-01-01',
      timeZone: 'Asia/Beirut',
      eligibleFrom,
      now,
    });
    expect(decision).toEqual({
      ok: true,
      capturedAt: d('2026-12-31T22:00:00Z'),
      valueInstant: d('2026-12-31T22:00:00Z'),
      basis: 'value_date',
    });
    if (!decision.ok) throw new Error('refused');
    expect(localDateOf(addMonths(decision.capturedAt, 3), 'Asia/Beirut')).toBe('2027-04-01');
  });

  it('refuses invalid and future dates and a missing zone; never substitutes the approval time', () => {
    for (const valueDate of ['2027-02-29', '2027-13-01', '01/01/2027', '']) {
      expect(bankTransferCapture({ valueDate, timeZone: 'Asia/Beirut', eligibleFrom, now })).toEqual({
        ok: false,
        reason: 'value_date_invalid',
      });
    }
    expect(
      bankTransferCapture({ valueDate: '2027-01-04', timeZone: 'Asia/Beirut', eligibleFrom, now }),
    ).toEqual({
      ok: false,
      reason: 'value_date_in_future',
    });
    expect(bankTransferCapture({ valueDate: '2027-01-01', timeZone: null, eligibleFrom, now })).toEqual({
      ok: false,
      reason: 'bank_time_zone_missing',
    });
    // Late on January 3 in UTC is already January 4 in Beirut: the 4th is then today, not future.
    expect(
      bankTransferCapture({
        valueDate: '2027-01-04',
        timeZone: 'Asia/Beirut',
        eligibleFrom,
        now: d('2027-01-03T23:00:00Z'),
      }),
    ).toMatchObject({ ok: true });
  });

  it('never dates an initial payment before payment eligibility', () => {
    const decision = bankTransferCapture({
      valueDate: '2026-12-01',
      timeZone: 'Asia/Beirut',
      eligibleFrom,
      now,
    });
    expect(decision).toEqual({
      ok: true,
      capturedAt: eligibleFrom,
      valueInstant: zonedToUtc('2026-12-01', '00:00', 'Asia/Beirut'),
      basis: 'payment_eligibility',
    });
  });
});
