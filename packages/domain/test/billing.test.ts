import { describe, expect, it } from 'vitest';
import {
  PLAN_CATALOG_V1,
  addBusinessDays,
  addMonths,
  addonProration,
  canTransition,
  earnedRewardRemainsValid,
  entitlementsFor,
  fullTermQuote,
  invoiceTotals,
  isUpgrade,
  mulDivRoundHalfUp,
  nextLookupAt,
  prorate,
  purchaseBlockedReason,
  reminderLeadMs,
  termPrices,
  transition,
  unusedCredits,
  UNCERTAIN_PAYMENT_POLICY,
} from '../src/billing/index.js';

const HOUR = 60 * 60 * 1000;

describe('catalog and term prices (provisional pilot prices)', () => {
  it('keeps the catalog provisional, with an annual term at ten monthly fees', () => {
    expect(PLAN_CATALOG_V1.status).toBe('provisional');
    expect(termPrices('basic', 1)).toEqual({ baseMinor: 1_000, addonMinor: 500 });
    expect(termPrices('basic', 3)).toEqual({ baseMinor: 3_000, addonMinor: 1_500 });
    expect(termPrices('basic', 12)).toEqual({ baseMinor: 10_000, addonMinor: 5_000 });
    expect(termPrices('platinum', 12)).toEqual({ baseMinor: 30_000, addonMinor: 12_000 });
  });

  it('BILL-01: BRF with six Basic shops costs $35 a month and $350 a year', () => {
    expect(fullTermQuote('basic', 1, 6).totalMinor).toBe(3_500);
    const annual = fullTermQuote('basic', 12, 6);
    expect(annual.totalMinor).toBe(35_000);
    expect(annual.savingsMinor).toBe(7_000);
    expect(fullTermQuote('growth', 1, 6).totalMinor).toBe(6_000);
    expect(fullTermQuote('platinum', 1, 6).totalMinor).toBe(9_000);
  });

  it('ranks plans for upgrades', () => {
    expect(isUpgrade('basic', 'growth')).toBe(true);
    expect(isUpgrade('platinum', 'growth')).toBe(false);
  });
});

describe('proration and credits in integer minor units', () => {
  it('rounds once, half up', () => {
    expect(mulDivRoundHalfUp(35_000, 10n, 12n)).toBe(29_167); // $291.666… → $291.67
    expect(mulDivRoundHalfUp(5, 1n, 2n)).toBe(3);
    expect(mulDivRoundHalfUp(5, 1n, 3n)).toBe(2);
    expect(() => mulDivRoundHalfUp(1.5, 1n, 2n)).toThrow();
  });

  it('half a year left of a $50 annual add-on is $25', () => {
    const start = new Date('2027-01-01T00:00:00Z');
    const end = new Date('2028-01-01T00:00:00Z');
    const middle = new Date((start.getTime() + end.getTime()) / 2);
    expect(prorate(5_000, start, end, middle)).toBe(2_500);
    const lines = addonProration([{ start, end, term: 12, plan: 'basic' }], middle);
    expect(lines.map((line) => line.amountMinor)).toEqual([2_500]);
  });

  it('counts a future stacked extension in full for a new add-on', () => {
    const start = new Date('2027-01-01T00:00:00Z');
    const end = new Date('2028-01-01T00:00:00Z');
    const extensionEnd = addMonths(end, 3);
    const middle = new Date((start.getTime() + end.getTime()) / 2);
    const lines = addonProration(
      [
        { start, end, term: 12, plan: 'basic' },
        { start: end, end: extensionEnd, term: 3, plan: 'basic' },
      ],
      middle,
    );
    expect(lines.map((line) => line.amountMinor)).toEqual([2_500, 1_500]);
  });

  it('credits unused value on upgrade: ten twelfths of a $350 term, and future lines in full', () => {
    const start = new Date('2027-01-01T00:00:00Z');
    const end = new Date(start.getTime() + 12 * 1_000_000);
    const at = new Date(start.getTime() + 2 * 1_000_000);
    const credits = unusedCredits(
      [
        { id: 'base', start, end, amountMinor: 35_000 },
        { id: 'future', start: end, end: new Date(end.getTime() + 1_000), amountMinor: 3_000 },
        { id: 'past', start: new Date(0), end: start, amountMinor: 999 },
      ],
      at,
    );
    expect(credits).toEqual([
      expect.objectContaining({ sourceLineId: 'base', amountMinor: 29_167 }),
      expect.objectContaining({ sourceLineId: 'future', amountMinor: 3_000 }),
    ]);
  });

  it('carries excess unused credit forward and applies account credit once', () => {
    expect(invoiceTotals({ chargesMinor: 10_000, unusedCreditMinor: 12_000 })).toMatchObject({
      totalMinor: 0,
      excessCreditMinor: 2_000,
    });
    expect(
      invoiceTotals({ chargesMinor: 10_000, unusedCreditMinor: 3_000, accountCreditAvailableMinor: 9_000 }),
    ).toMatchObject({
      accountCreditMinor: 7_000,
      totalMinor: 0,
    });
    expect(invoiceTotals({ chargesMinor: 10_000, taxRateBps: 1_100 }).taxMinor).toBe(1_100);
  });
});

describe('dates', () => {
  it('renews a monthly term on the same day next month, clamped at month end', () => {
    expect(addMonths(new Date('2027-07-04T08:00:00Z'), 1).toISOString()).toBe('2027-08-04T08:00:00.000Z');
    expect(addMonths(new Date('2027-01-31T00:00:00Z'), 1).toISOString()).toBe('2027-02-28T00:00:00.000Z');
  });

  it('counts two business days from a Friday to Tuesday', () => {
    expect(addBusinessDays(new Date('2027-01-08T12:00:00Z'), 2).toISOString()).toBe(
      '2027-01-12T12:00:00.000Z',
    );
  });

  it('reminds 3, 7 and 14 days ahead by term', () => {
    expect([1, 3, 12].map((term) => reminderLeadMs(term as 1 | 3 | 12) / (24 * HOUR))).toEqual([3, 7, 14]);
  });
});

describe('uncertain renewal policy (revision R3)', () => {
  it('looks up at 15 min, 1 h, 6 h and 24 h, then stops; escalates at 24 h; grace is 72 h', () => {
    const since = new Date('2027-01-01T00:00:00Z');
    const offsets = [0, 1, 2, 3].map(
      (done) => (nextLookupAt(since, done) as Date).getTime() - since.getTime(),
    );
    expect(offsets).toEqual([15 * 60 * 1000, HOUR, 6 * HOUR, 24 * HOUR]);
    expect(nextLookupAt(since, 4)).toBeNull();
    expect(UNCERTAIN_PAYMENT_POLICY.escalateAfterMs).toBe(24 * HOUR);
    expect(UNCERTAIN_PAYMENT_POLICY.graceMs).toBe(72 * HOUR);
    expect(UNCERTAIN_PAYMENT_POLICY.financeTargetBusinessDays).toBe(2);
  });

  it('keeps benefits during grace, and rewards earned in grace stay valid whatever the outcome', () => {
    expect(entitlementsFor('renewal_pending_confirmation')).toMatchObject({
      earning: true,
      newPurchaseQr: true,
      operationalStatus: 'payment_pending',
    });
    expect(earnedRewardRemainsValid('renewal_pending_confirmation')).toBe(true);
    expect(entitlementsFor('frozen')).toMatchObject({
      earning: false,
      publishing: false,
      newPurchaseQr: false,
      collection: true,
    });
    expect(entitlementsFor('awaiting_initial_payment').benefitsActive).toBe(false); // no grace for initial
  });

  it('blocks upgrades, extensions and add-ons while uncertain; a frozen retailer may only upgrade', () => {
    expect(purchaseBlockedReason('active', 'addon', true)).toBe('payment_confirmation_pending');
    expect(purchaseBlockedReason('renewal_pending_confirmation', 'upgrade', false)).toBe(
      'payment_confirmation_pending',
    );
    expect(purchaseBlockedReason('frozen', 'upgrade', false)).toBeNull();
    expect(purchaseBlockedReason('frozen', 'extension', false)).toBe('subscription_frozen');
    expect(purchaseBlockedReason('active', 'extension', false)).toBeNull();
  });

  it('allows only the approved transitions', () => {
    expect(transition('active', 'renewal_uncertain')).toBe('renewal_pending_confirmation');
    expect(transition('renewal_pending_confirmation', 'confirmation_grace_expired')).toBe('frozen');
    expect(transition('frozen', 'renewal_confirmed_captured')).toBe('active');
    expect(canTransition('awaiting_initial_payment', 'renewal_uncertain')).toBe(false);
    expect(() => transition('ended', 'late_payment_settled')).toThrow(/not allowed/);
  });
});
