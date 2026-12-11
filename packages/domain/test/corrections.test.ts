import { describe, expect, it } from 'vitest';
import {
  addMonths,
  allocateFunding,
  compensationFor,
  effectiveEntitlement,
  graceEndsAt,
  intervalsOverlap,
  rejectedShopRefund,
  retryDecisionsAfterFailure,
  shopCovered,
  splitExactly,
  type RootRow,
} from '../src/index.js';

/** Phase 02 review corrections: decisions 8 to 12 (revisions R5 to R9) and finding 3. */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = (iso: string) => new Date(iso);

describe('compensation (R6)', () => {
  it('pays $4 for 2 frozen days of a $60, 30-day term', () => {
    const start = at('2027-04-01T00:00:00Z');
    const result = compensationFor({
      netChargeMinor: 6000,
      serviceStart: start,
      serviceEnd: new Date(start.getTime() + 30 * DAY),
      unavailableFrom: new Date(start.getTime() + 10 * DAY),
      unavailableUntil: new Date(start.getTime() + 12 * DAY),
    });
    expect(result.amountMinor).toBe(400);
    expect(result.overlapMs).toBe(2 * DAY);
  });

  it('uses the discounted annual net and the real length of the paid period', () => {
    // Annual pricing charges 10 months: 10 × 6000 = 60000 for a 365-day year.
    const start = at('2027-01-01T00:00:00Z');
    const end = addMonths(start, 12);
    const result = compensationFor({
      netChargeMinor: 60000,
      serviceStart: start,
      serviceEnd: end,
      unavailableFrom: at('2027-03-01T00:00:00Z'),
      unavailableUntil: at('2027-03-02T00:00:00Z'),
    });
    // 60000 × 1/365 = 164.38… → 164
    expect(result.amountMinor).toBe(164);
  });

  it('follows month length: one day of February is worth more than one day of March', () => {
    const feb = compensationFor({
      netChargeMinor: 6000,
      serviceStart: at('2027-02-01T00:00:00Z'),
      serviceEnd: at('2027-03-01T00:00:00Z'),
      unavailableFrom: at('2027-02-10T00:00:00Z'),
      unavailableUntil: at('2027-02-11T00:00:00Z'),
    });
    const mar = compensationFor({
      netChargeMinor: 6000,
      serviceStart: at('2027-03-01T00:00:00Z'),
      serviceEnd: at('2027-04-01T00:00:00Z'),
      unavailableFrom: at('2027-03-10T00:00:00Z'),
      unavailableUntil: at('2027-03-11T00:00:00Z'),
    });
    expect(feb.amountMinor).toBe(214); // 6000/28 = 214.28…
    expect(mar.amountMinor).toBe(194); // 6000/31 = 193.54… → 194 (half up once)
  });

  it('counts partial days exactly and rounds once, half up', () => {
    const start = at('2027-04-01T00:00:00Z');
    const result = compensationFor({
      netChargeMinor: 6000,
      serviceStart: start,
      serviceEnd: new Date(start.getTime() + 30 * DAY),
      unavailableFrom: new Date(start.getTime() + 5 * DAY),
      unavailableUntil: new Date(start.getTime() + 5 * DAY + 9 * HOUR),
    });
    // 6000 × 9 / 720 = 75 exactly
    expect(result.amountMinor).toBe(75);
    const half = compensationFor({
      netChargeMinor: 1,
      serviceStart: start,
      serviceEnd: new Date(start.getTime() + 2 * HOUR),
      unavailableFrom: start,
      unavailableUntil: new Date(start.getTime() + HOUR),
    });
    expect(half.amountMinor).toBe(1); // 0.5 → 1
  });

  it('counts only time inside paid coverage', () => {
    const start = at('2027-04-01T00:00:00Z');
    const end = new Date(start.getTime() + 30 * DAY);
    const outside = compensationFor({
      netChargeMinor: 6000,
      serviceStart: start,
      serviceEnd: end,
      unavailableFrom: new Date(end.getTime() + DAY),
      unavailableUntil: new Date(end.getTime() + 3 * DAY),
    });
    expect(outside.amountMinor).toBe(0);
    const straddling = compensationFor({
      netChargeMinor: 6000,
      serviceStart: start,
      serviceEnd: end,
      unavailableFrom: new Date(end.getTime() - DAY),
      unavailableUntil: new Date(end.getTime() + 5 * DAY),
    });
    expect(straddling.amountMinor).toBe(200);
    expect(straddling.until).toEqual(end);
  });

  it('detects overlapping periods so the same time is never compensated twice', () => {
    const a = { from: at('2027-04-10T00:00:00Z'), until: at('2027-04-12T00:00:00Z') };
    expect(intervalsOverlap(a, { from: at('2027-04-11T00:00:00Z'), until: at('2027-04-13T00:00:00Z') })).toBe(
      true,
    );
    expect(intervalsOverlap(a, { from: at('2027-04-12T00:00:00Z'), until: at('2027-04-13T00:00:00Z') })).toBe(
      false,
    );
  });
});

describe('invoice-line funding (R7)', () => {
  const sum = (rows: readonly { amountMinor: number }[]) =>
    rows.reduce((acc, row) => acc + row.amountMinor, 0);

  it('splits exactly with the largest remainder', () => {
    expect(splitExactly(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(splitExactly(7, [0, 0])).toEqual([7, 0]);
    expect(sum(splitExactly(999_999, [3, 5, 11, 13]).map((amountMinor) => ({ amountMinor })))).toBe(999_999);
  });

  it('all cash: each line is funded by the payment', () => {
    const rows = allocateFunding({
      charges: [
        { id: 'a-base', kind: 'base', slotId: null, amountMinor: 6000 },
        { id: 'b-addon', kind: 'addon', slotId: 's1', amountMinor: 3000 },
      ],
      unusedCredits: [],
      sourceRoots: new Map(),
      accountCredits: [],
      cash: { attemptId: 'pay1', amountMinor: 9000 },
    });
    expect(rows).toEqual([
      {
        lineId: 'a-base',
        rootKind: 'cash',
        attemptId: 'pay1',
        creditId: null,
        viaLineId: null,
        amountMinor: 6000,
      },
      {
        lineId: 'b-addon',
        rootKind: 'cash',
        attemptId: 'pay1',
        creditId: null,
        viaLineId: null,
        amountMinor: 3000,
      },
    ]);
  });

  it('all account credit: no cash root at all', () => {
    const rows = allocateFunding({
      charges: [{ id: 'b-addon', kind: 'addon', slotId: 's1', amountMinor: 3000 }],
      unusedCredits: [],
      sourceRoots: new Map(),
      accountCredits: [{ creditId: 'c1', amountMinor: 3000 }],
      cash: null,
    });
    expect(rows.map((row) => row.rootKind)).toEqual(['account_credit']);
    expect(sum(rows)).toBe(3000);
  });

  it('mixed credit and cash, several shops: conserves every unit', () => {
    const rows = allocateFunding({
      charges: [
        { id: 'a-base', kind: 'base', slotId: null, amountMinor: 6000 },
        { id: 'b-addon', kind: 'addon', slotId: 's1', amountMinor: 3000 },
        { id: 'c-addon', kind: 'addon', slotId: 's2', amountMinor: 3000 },
      ],
      unusedCredits: [],
      sourceRoots: new Map(),
      accountCredits: [{ creditId: 'c1', amountMinor: 1001 }],
      cash: { attemptId: 'pay1', amountMinor: 10_999 },
    });
    expect(sum(rows)).toBe(12_000);
    for (const id of ['a-base', 'b-addon', 'c-addon']) {
      const line = rows.filter((row) => row.lineId === id);
      expect(sum(line)).toBe(id === 'a-base' ? 6000 : 3000);
    }
    expect(sum(rows.filter((row) => row.rootKind === 'account_credit'))).toBe(1001);
  });

  it('after an upgrade, unused credit carries its original roots to the same shop', () => {
    const roots: RootRow[] = [
      {
        lineId: 'old-addon',
        rootKind: 'cash',
        attemptId: 'pay0',
        creditId: null,
        viaLineId: null,
        amountMinor: 2000,
      },
      {
        lineId: 'old-addon',
        rootKind: 'account_credit',
        attemptId: null,
        creditId: 'c0',
        viaLineId: null,
        amountMinor: 1000,
      },
    ];
    const rows = allocateFunding({
      charges: [
        { id: 'n-base', kind: 'base', slotId: null, amountMinor: 9000 },
        { id: 'n-addon', kind: 'addon', slotId: 's1', amountMinor: 4500 },
      ],
      unusedCredits: [{ id: 'u1', slotId: 's1', sourceLineId: 'old-addon', amountMinor: 1500 }],
      sourceRoots: new Map([['old-addon', roots]]),
      accountCredits: [],
      cash: { attemptId: 'pay1', amountMinor: 12_000 },
    });
    const via = rows.filter((row) => row.viaLineId === 'old-addon');
    expect(via.every((row) => row.lineId === 'n-addon')).toBe(true);
    expect(sum(via)).toBe(1500);
    expect(sum(via.filter((row) => row.rootKind === 'cash'))).toBe(1000);
    expect(sum(rows)).toBe(13_500);
  });

  it('a rejected shop gets back its roots, less value already moved on and earlier refunds', () => {
    const slotLineRows: RootRow[] = [
      {
        lineId: 'addon-1',
        rootKind: 'cash',
        attemptId: 'pay1',
        creditId: null,
        viaLineId: null,
        amountMinor: 3000,
      },
      {
        lineId: 'ext-addon',
        rootKind: 'cash',
        attemptId: 'pay2',
        creditId: null,
        viaLineId: null,
        amountMinor: 9000,
      },
      {
        lineId: 'ext-addon',
        rootKind: 'account_credit',
        attemptId: null,
        creditId: 'c1',
        viaLineId: null,
        amountMinor: 500,
      },
    ];
    const rowsViaSlotLines: RootRow[] = [
      {
        lineId: 'up-addon',
        rootKind: 'cash',
        attemptId: 'pay1',
        creditId: null,
        viaLineId: 'addon-1',
        amountMinor: 1200,
      },
    ];
    const refund = rejectedShopRefund({
      slotLineRows,
      rowsViaSlotLines,
      priorRefunds: [{ rootKind: 'cash', attemptId: 'pay2', creditId: null, amountMinor: 9500 }],
    });
    expect(refund).toEqual([
      { rootKind: 'cash', attemptId: 'pay1', creditId: null, amountMinor: 1800 },
      { rootKind: 'account_credit', attemptId: null, creditId: 'c1', amountMinor: 500 },
    ]);
  });
});

describe('retry decisions (R8)', () => {
  const t0 = at('2027-05-01T00:00:00Z');
  const plus = (ms: number) => new Date(t0.getTime() + ms);

  it('a prompt failure schedules both retries at their thresholds', () => {
    expect(
      retryDecisionsAfterFailure({ originalAttemptAt: t0, failedAt: plus(HOUR), failedRetryNumber: 0 }),
    ).toEqual([
      { kind: 'schedule', retryNumber: 1, dueAt: plus(DAY), thresholdAt: plus(DAY) },
      { kind: 'schedule', retryNumber: 2, dueAt: plus(3 * DAY), thresholdAt: plus(3 * DAY) },
    ]);
  });

  it('a failure confirmed between the thresholds runs one overdue retry now', () => {
    const decisions = retryDecisionsAfterFailure({
      originalAttemptAt: t0,
      failedAt: plus(30 * HOUR),
      failedRetryNumber: 0,
    });
    expect(decisions[0]).toEqual({
      kind: 'schedule',
      retryNumber: 1,
      dueAt: plus(30 * HOUR),
      thresholdAt: plus(DAY),
    });
    expect(decisions[1]?.kind).toBe('schedule');
  });

  it('both thresholds passed during uncertainty: one overdue retry only', () => {
    const decisions = retryDecisionsAfterFailure({
      originalAttemptAt: t0,
      failedAt: plus(80 * HOUR),
      failedRetryNumber: 0,
    });
    expect(decisions).toEqual([
      { kind: 'schedule', retryNumber: 1, dueAt: plus(80 * HOUR), thresholdAt: plus(DAY) },
      {
        kind: 'skip',
        retryNumber: 2,
        thresholdAt: plus(3 * DAY),
        reason: 'thresholds_passed_while_uncertain',
      },
    ]);
  });

  it('an overdue retry failing after the final threshold skips the remaining retry', () => {
    expect(
      retryDecisionsAfterFailure({ originalAttemptAt: t0, failedAt: plus(75 * HOUR), failedRetryNumber: 1 }),
    ).toEqual([
      {
        kind: 'skip',
        retryNumber: 2,
        thresholdAt: plus(3 * DAY),
        reason: 'final_threshold_passed_while_retry_unresolved',
      },
    ]);
    expect(
      retryDecisionsAfterFailure({ originalAttemptAt: t0, failedAt: plus(30 * HOUR), failedRetryNumber: 1 }),
    ).toEqual([]);
  });

  it('the last retry failing exhausts retries: Pay now only', () => {
    expect(
      retryDecisionsAfterFailure({ originalAttemptAt: t0, failedAt: plus(73 * HOUR), failedRetryNumber: 2 }),
    ).toEqual([{ kind: 'exhausted', reason: 'last_retry_failed' }]);
  });
});

describe('effective entitlement (finding 3)', () => {
  const paid = at('2027-06-01T00:00:00Z');
  const facts = (
    status: 'active' | 'renewal_pending_confirmation' | 'frozen',
    now: Date,
    uncertain: Date | null,
  ) =>
    effectiveEntitlement({
      status,
      paidThrough: paid,
      cancelAtPeriodEnd: false,
      uncertainRenewalFor: uncertain,
      now,
    });

  it('active up to the last millisecond of paid coverage', () => {
    const view = facts('active', new Date(paid.getTime() - 1), null);
    expect(view.state).toBe('active');
    expect(view.entitlements.earning).toBe(true);
    expect(view.stale).toBe(false);
  });

  it('a stale active status grants nothing once coverage ends without a qualifying attempt', () => {
    const view = facts('active', paid, null);
    expect(view.state).toBe('lapsed');
    expect(view.entitlements.earning).toBe(false);
    expect(view.entitlements.collection).toBe(true);
    expect(view.stale).toBe(true);
  });

  it('grace lasts 72 hours from the renewal date with a qualifying uncertain attempt', () => {
    expect(graceEndsAt(paid)).toEqual(new Date(paid.getTime() + 72 * HOUR));
    expect(facts('active', new Date(paid.getTime() + 71 * HOUR), paid).state).toBe('grace');
    expect(
      facts('renewal_pending_confirmation', new Date(paid.getTime() + 72 * HOUR - 1), paid).entitlements
        .earning,
    ).toBe(true);
    const over = facts('renewal_pending_confirmation', new Date(paid.getTime() + 72 * HOUR), paid);
    expect(over.state).toBe('lapsed');
    expect(over.entitlements.earning).toBe(false);
  });

  it('an uncertain attempt for another renewal date does not qualify', () => {
    const view = facts(
      'renewal_pending_confirmation',
      new Date(paid.getTime() + HOUR),
      new Date(paid.getTime() - 30 * DAY),
    );
    expect(view.state).toBe('lapsed');
  });

  it('a cancelled subscription ends at paid-through', () => {
    const view = effectiveEntitlement({
      status: 'active',
      paidThrough: paid,
      cancelAtPeriodEnd: true,
      uncertainRenewalFor: null,
      now: paid,
    });
    expect(view.state).toBe('ended');
  });

  it('a shop scheduled for removal stays covered until its removal date only (R9)', () => {
    const slot = { status: 'removal_scheduled', removalEffectiveAt: paid };
    expect(shopCovered(slot, new Date(paid.getTime() - 1))).toBe(true);
    expect(shopCovered(slot, paid)).toBe(false);
  });
});

describe('initial term starts on payment (R5)', () => {
  it('approved Jan 1, paid Jan 21: the term runs Jan 21 to Feb 21', () => {
    const paidAt = at('2027-01-21T10:00:00Z');
    expect(addMonths(paidAt, 1).toISOString()).toBe('2027-02-21T10:00:00.000Z');
  });

  it('paid on Jan 31 for a month ends at the end of February', () => {
    expect(addMonths(at('2027-01-31T08:00:00Z'), 1).toISOString().slice(0, 10)).toBe('2027-02-28');
  });
});
