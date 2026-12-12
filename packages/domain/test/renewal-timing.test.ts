import { describe, expect, it } from 'vitest';
import {
  UNCERTAIN_PAYMENT_POLICY,
  addMonths,
  availabilityIntervals,
  bankTransferCapture,
  compensationFor,
  compensationForIntervals,
  renewalTermStart,
  unavailableWithin,
  type HistoryFacts,
} from '../src/index.js';

/**
 * Owner decision 15 (business-flow revision R12): the verified successful-payment instant against
 * the original persisted renewal deadline R decides the term start; the confirmation grace never
 * does. Compensation comes from the actual availability that historical entitlement reconstructs
 * (docs/product/billing.md, "Renewal timing" and "Compensation").
 */
const HOUR = 60 * 60 * 1000;
const GRACE = UNCERTAIN_PAYMENT_POLICY.graceMs;
const R = new Date('2027-03-01T10:00:00.000Z'); // 12:00 in Beirut
const plus = (hours: number) => new Date(R.getTime() + hours * HOUR);
const PREVIOUS = new Date('2027-02-01T10:00:00.000Z');

describe('renewalTermStart (R12: the original deadline is the boundary)', () => {
  it('keeps R for a capture at or before R, however late the confirmation', () => {
    expect(renewalTermStart({ renewalFor: R, capturedAt: R })).toEqual({ onTime: true, start: R });
    expect(renewalTermStart({ renewalFor: R, capturedAt: plus(-5) })).toEqual({ onTime: true, start: R });
  });

  it('starts a full term at the capture one millisecond after R', () => {
    const late = new Date(R.getTime() + 1);
    expect(renewalTermStart({ renewalFor: R, capturedAt: late })).toEqual({ onTime: false, start: late });
  });

  it('treats a capture later on the same calendar day as R as late (the boundary is the instant)', () => {
    const sameDay = plus(9); // 21:00 Beirut on March 1, the deadline's own local date
    expect(renewalTermStart({ renewalFor: R, capturedAt: sameDay })).toEqual({
      onTime: false,
      start: sameDay,
    });
  });

  it('a late platform worker, a retry and a late manual payment all start at their capture', () => {
    for (const capturedAt of [plus(0.1), plus(24), plus(72), plus(120)]) {
      expect(renewalTermStart({ renewalFor: R, capturedAt })).toEqual({ onTime: false, start: capturedAt });
    }
  });

  it('dates a bank renewal by its cleared-funds value date: R’s own date is on time, the next day late', () => {
    const now = plus(96);
    const eligibleFrom = plus(-240);
    const onTime = bankTransferCapture({
      valueDate: '2027-03-01',
      timeZone: 'Asia/Beirut',
      eligibleFrom,
      now,
    });
    const late = bankTransferCapture({ valueDate: '2027-03-02', timeZone: 'Asia/Beirut', eligibleFrom, now });
    if (!onTime.ok || !late.ok) throw new Error('expected valid value dates');
    expect(renewalTermStart({ renewalFor: R, capturedAt: onTime.capturedAt })).toEqual({
      onTime: true,
      start: R,
    });
    expect(renewalTermStart({ renewalFor: R, capturedAt: late.capturedAt })).toEqual({
      onTime: false,
      start: new Date('2027-03-01T22:00:00.000Z'), // March 2, 00:00 Beirut
    });
  });
});

describe('unavailable time from historical availability (finding 4)', () => {
  const previous = { startsAt: PREVIOUS, endsAt: R, supersededAt: null, activatedAt: PREVIOUS };
  const facts = (
    graceAttempts: HistoryFacts['graceAttempts'],
    frozenAt: Date | null = null,
  ): HistoryFacts => ({
    subscription: { status: frozenAt ? 'frozen' : 'active', frozenAt, termStartedAt: PREVIOUS },
    coveredPeriods: [previous],
    graceAttempts,
  });
  const unavailable = (history: HistoryFacts, restoredAt: Date) =>
    unavailableWithin({ from: R, until: restoredAt }, availabilityIntervals(history));

  it('counts nothing when grace kept benefits until the confirmation', () => {
    expect(
      unavailable(facts([{ renewalFor: R, uncertainSince: R, resolvedAt: plus(30) }]), plus(30)),
    ).toEqual([]);
  });

  it('counts from R until the attempt actually became uncertain: creation is not grace', () => {
    // Attempt made at 10:00, uncertain from 12:00, confirmed at 30 h: 10:00 to 12:00 had no benefits.
    expect(
      unavailable(facts([{ renewalFor: R, uncertainSince: plus(2), resolvedAt: plus(30) }]), plus(30)),
    ).toEqual([{ from: R, until: plus(2) }]);
  });

  it('counts the time after the 72-hour grace, measured from R, not from the attempt (BILL-04)', () => {
    expect(
      unavailable(facts([{ renewalFor: R, uncertainSince: plus(2), resolvedAt: plus(80) }]), plus(80)),
    ).toEqual([
      { from: R, until: plus(2) },
      { from: plus(72), until: plus(80) },
    ]);
  });

  it('ends grace at a definitive failure: frozen until the capture is later found and settled', () => {
    const failedThenFound = facts([{ renewalFor: R, uncertainSince: R, resolvedAt: plus(20) }], plus(20));
    expect(unavailable(failedThenFound, plus(50))).toEqual([{ from: plus(20), until: plus(50) }]);
  });

  it('gives no grace without a qualifying uncertain attempt', () => {
    expect(unavailable(facts([]), plus(5))).toEqual([{ from: R, until: plus(5) }]);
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

  it('adds disjoint durations before rounding once, keeping each interval apart', () => {
    // $1,000.00 a month; 10 h + 18 h = 28 h of a 31-day March, with grace between them not counted.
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
    expect(result.intervals).toEqual([
      { from: R, until: plus(10) },
      { from: plus(72), until: plus(90) },
    ]);
  });

  it('rounds half up exactly once: $60 for 30 days, two days unavailable, is $4.00', () => {
    const start = new Date('2027-04-01T00:00:00.000Z');
    const result = compensationForIntervals({
      netChargeMinor: 6_000,
      serviceStart: start,
      serviceEnd: new Date('2027-05-01T00:00:00.000Z'),
      unavailable: [
        { from: start, until: new Date(start.getTime() + 24 * HOUR) },
        { from: new Date(start.getTime() + 48 * HOUR), until: new Date(start.getTime() + 72 * HOUR) },
      ],
    });
    expect(result.amountMinor).toBe(400);
    // 1 minor unit × 1/2 rounds up once; split as 1/4 + 1/4 it is still one rounding of 0.5.
    const half = compensationForIntervals({
      netChargeMinor: 1,
      serviceStart: start,
      serviceEnd: new Date(start.getTime() + 4 * HOUR),
      unavailable: [
        { from: start, until: new Date(start.getTime() + HOUR) },
        { from: new Date(start.getTime() + 2 * HOUR), until: new Date(start.getTime() + 3 * HOUR) },
      ],
    });
    expect(half.amountMinor).toBe(1);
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

  it('rounds a few seconds without benefits to nothing', () => {
    const result = compensationForIntervals({
      netChargeMinor: 1_000,
      serviceStart,
      serviceEnd,
      unavailable: [{ from: R, until: new Date(R.getTime() + 60_000) }],
    });
    expect(result.amountMinor).toBe(0);
  });

  it('keeps the confirmation grace at most 72 hours from R', () => {
    expect(GRACE).toBe(72 * HOUR);
  });
});
