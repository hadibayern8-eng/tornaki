import { describe, expect, it } from 'vitest';
import {
  UNCERTAIN_PAYMENT_POLICY,
  addMonths,
  compensationFor,
  compensationForIntervals,
  renewalTermStart,
  unavailableAfterRenewal,
} from '../src/index.js';

/**
 * Phase 02 closure: the renewal capture date (docs/product/billing.md, "Renewal timing"). On time
 * keeps the original renewal date; a genuinely late payment starts at its capture; a late worker
 * never costs the retailer prepaid days, and only time without benefits is compensated.
 */
const HOUR = 60 * 60 * 1000;
const GRACE = UNCERTAIN_PAYMENT_POLICY.graceMs;
const R = new Date('2027-03-01T10:00:00.000Z');
const plus = (hours: number) => new Date(R.getTime() + hours * HOUR);

describe('renewalTermStart', () => {
  const base = { renewalFor: R, graceMs: GRACE };

  it('keeps the renewal date for the original attempt captured on time, however late the confirmation', () => {
    // Captured at the renewal date; the timestamp is the provider's capture, not the callback.
    expect(renewalTermStart({ ...base, purpose: 'renewal', attemptCreatedAt: R, capturedAt: R })).toEqual({
      onTime: true,
      start: R,
    });
  });

  it('excuses a late worker: the window counts from when the platform made the attempt', () => {
    const made = plus(120); // the worker was down for five days
    const result = renewalTermStart({
      ...base,
      purpose: 'renewal',
      attemptCreatedAt: made,
      capturedAt: plus(120.1),
    });
    expect(result).toEqual({ onTime: true, start: R });
  });

  it('treats an original attempt captured beyond its 72-hour window as genuinely late', () => {
    const exactly = renewalTermStart({
      ...base,
      purpose: 'renewal',
      attemptCreatedAt: R,
      capturedAt: plus(72),
    });
    expect(exactly.onTime).toBe(true);
    const late = renewalTermStart({
      ...base,
      purpose: 'renewal',
      attemptCreatedAt: R,
      capturedAt: plus(72.001),
    });
    expect(late).toEqual({ onTime: false, start: plus(72.001) });
  });

  it('starts retries, Pay now and bank transfers after the renewal date at their capture', () => {
    for (const purpose of ['renewal_retry', 'pay_now']) {
      expect(
        renewalTermStart({ ...base, purpose, attemptCreatedAt: plus(24), capturedAt: plus(24) }),
      ).toEqual({
        onTime: false,
        start: plus(24),
      });
    }
  });

  it('keeps the renewal date for any payment captured at or before it', () => {
    expect(
      renewalTermStart({ ...base, purpose: 'pay_now', attemptCreatedAt: plus(-5), capturedAt: R }),
    ).toEqual({
      onTime: true,
      start: R,
    });
  });
});

describe('unavailableAfterRenewal', () => {
  const base = { renewalFor: R, graceMs: GRACE };

  it('counts nothing when the worker charged at the renewal date and it was captured', () => {
    expect(
      unavailableAfterRenewal({ ...base, attemptCreatedAt: R, graceApplies: true, restoredAt: R }),
    ).toEqual([]);
  });

  it('counts nothing while the confirmation grace kept benefits', () => {
    expect(
      unavailableAfterRenewal({ ...base, attemptCreatedAt: R, graceApplies: true, restoredAt: plus(30) }),
    ).toEqual([]);
  });

  it('counts the time after the grace ended (BILL-04)', () => {
    expect(
      unavailableAfterRenewal({ ...base, attemptCreatedAt: R, graceApplies: true, restoredAt: plus(80) }),
    ).toEqual([{ from: plus(72), until: plus(80) }]);
  });

  it('counts a late worker: no qualifying attempt existed, so benefits had lapsed', () => {
    expect(
      unavailableAfterRenewal({
        ...base,
        attemptCreatedAt: plus(120),
        graceApplies: true,
        restoredAt: plus(120),
      }),
    ).toEqual([{ from: R, until: plus(120) }]);
  });

  it('counts both a late worker and the time after grace, but never the grace between them', () => {
    expect(
      unavailableAfterRenewal({
        ...base,
        attemptCreatedAt: plus(10),
        graceApplies: true,
        restoredAt: plus(90),
      }),
    ).toEqual([
      { from: R, until: plus(10) },
      { from: plus(72), until: plus(90) },
    ]);
  });

  it('merges into one interval when the worker was later than the grace itself', () => {
    expect(
      unavailableAfterRenewal({
        ...base,
        attemptCreatedAt: plus(100),
        graceApplies: true,
        restoredAt: plus(110),
      }),
    ).toEqual([{ from: R, until: plus(110) }]);
  });

  it('gives no grace to an attempt that does not qualify (a zero-amount settlement)', () => {
    expect(
      unavailableAfterRenewal({
        ...base,
        attemptCreatedAt: plus(5),
        graceApplies: false,
        restoredAt: plus(5),
      }),
    ).toEqual([{ from: R, until: plus(5) }]);
  });
});

describe('compensationForIntervals (R6 over several intervals)', () => {
  const serviceStart = R;
  const serviceEnd = addMonths(R, 1);

  it('equals the single-interval formula for one interval', () => {
    const single = compensationFor({
      netChargeMinor: 1_000,
      serviceStart,
      serviceEnd,
      unavailableFrom: plus(72),
      unavailableUntil: plus(80),
    });
    const many = compensationForIntervals({
      netChargeMinor: 1_000,
      serviceStart,
      serviceEnd,
      unavailable: [{ from: plus(72), until: plus(80) }],
    });
    expect(many.amountMinor).toBe(single.amountMinor);
    expect(many.overlapMs).toBe(8 * HOUR);
  });

  it('adds the durations before rounding once, and spans the counted intervals', () => {
    // $1,000.00 a month; 10 h + 18 h = 28 h of a 31-day March.
    const result = compensationForIntervals({
      netChargeMinor: 100_000,
      serviceStart,
      serviceEnd,
      unavailable: [
        { from: R, until: plus(10) },
        { from: plus(72), until: plus(90) },
      ],
    });
    const periodMs = serviceEnd.getTime() - serviceStart.getTime();
    expect(result.overlapMs).toBe(28 * HOUR);
    expect(result.amountMinor).toBe(Math.round((100_000 * 28 * HOUR) / periodMs));
    expect(result.from).toEqual(R);
    expect(result.until).toEqual(plus(90));
  });

  it('ignores time outside the paid service period', () => {
    const result = compensationForIntervals({
      netChargeMinor: 1_000,
      serviceStart,
      serviceEnd,
      unavailable: [{ from: plus(-10), until: plus(2) }],
    });
    expect(result.overlapMs).toBe(2 * HOUR);
    expect(result.intervals).toEqual([{ from: R, until: plus(2) }]);
  });

  it('rounds a worker that ran a minute late to nothing', () => {
    const result = compensationForIntervals({
      netChargeMinor: 1_000,
      serviceStart,
      serviceEnd,
      unavailable: [{ from: R, until: new Date(R.getTime() + 60_000) }],
    });
    expect(result.amountMinor).toBe(0);
  });
});
