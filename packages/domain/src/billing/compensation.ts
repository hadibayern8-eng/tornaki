import { mulDivRoundHalfUp } from './money.js';

/**
 * Compensation for benefits incorrectly frozen while the renewal had been paid (business-flow
 * revision R6): net eligible charge × actual unavailable duration ÷ paid service duration, exact
 * elapsed time, rounded once half up. Only the part of the unavailable interval inside the paid
 * service period counts.
 */
export interface CompensationInput {
  /** Charges minus unused-value credit, tax excluded, after discounts (annual pricing included). */
  netChargeMinor: number;
  serviceStart: Date;
  serviceEnd: Date;
  unavailableFrom: Date;
  unavailableUntil: Date;
}

export interface Compensation {
  amountMinor: number;
  from: Date;
  until: Date;
  overlapMs: number;
  periodMs: number;
}

export function compensationFor(input: CompensationInput): Compensation {
  const periodMs = input.serviceEnd.getTime() - input.serviceStart.getTime();
  if (!(periodMs > 0)) throw new RangeError('The paid service period must have a positive length');
  const from = Math.max(input.unavailableFrom.getTime(), input.serviceStart.getTime());
  const until = Math.min(input.unavailableUntil.getTime(), input.serviceEnd.getTime());
  const overlapMs = Math.max(until - from, 0);
  return {
    amountMinor: mulDivRoundHalfUp(input.netChargeMinor, BigInt(overlapMs), BigInt(periodMs)),
    from: new Date(from),
    until: new Date(Math.max(until, from)),
    overlapMs,
    periodMs,
  };
}

/** A half-open time interval [from, until). */
export interface Interval {
  from: Date;
  until: Date;
}

export interface IntervalCompensation extends Compensation {
  /** The unavailable intervals that count, clipped to the paid service period. */
  intervals: Interval[];
}

/**
 * Revision R6 over several unavailable intervals (for example a lapse before an attempt became
 * uncertain and another after the confirmation grace): the overlapping durations are added first
 * and the result is rounded once, half up. `from` and `until` span the counted intervals; the
 * intervals themselves are what counts (and what later overlap checks compare).
 */
export function compensationForIntervals(input: {
  netChargeMinor: number;
  serviceStart: Date;
  serviceEnd: Date;
  unavailable: Interval[];
}): IntervalCompensation {
  const periodMs = input.serviceEnd.getTime() - input.serviceStart.getTime();
  if (!(periodMs > 0)) throw new RangeError('The paid service period must have a positive length');
  const intervals: Interval[] = [];
  for (const interval of input.unavailable) {
    const from = Math.max(interval.from.getTime(), input.serviceStart.getTime());
    const until = Math.min(interval.until.getTime(), input.serviceEnd.getTime());
    if (until > from) intervals.push({ from: new Date(from), until: new Date(until) });
  }
  const overlapMs = intervals.reduce(
    (total, interval) => total + (interval.until.getTime() - interval.from.getTime()),
    0,
  );
  const first = intervals[0];
  const last = intervals[intervals.length - 1];
  return {
    amountMinor: mulDivRoundHalfUp(input.netChargeMinor, BigInt(overlapMs), BigInt(periodMs)),
    from: first ? first.from : input.serviceStart,
    until: last ? last.until : input.serviceStart,
    overlapMs,
    periodMs,
    intervals,
  };
}

/**
 * When a renewal payment keeps the original renewal date (owner decision 15, business-flow
 * revision R12, which settles R3's "captured on the original renewal date"):
 *
 * - the boundary is the original persisted renewal deadline `R` (`invoices.renewal_for`, the old
 *   paid-through instant), compared to the exact verified successful-payment instant;
 * - captured at or before `R`: on time, the new term starts at `R`, however late the
 *   confirmation arrives;
 * - captured after `R`, even seconds later on the same calendar day: genuinely late, the new term
 *   starts at the capture (a full term from the payment), whoever was late (the retailer, a retry,
 *   a manual payment, or a platform worker that charged late).
 *
 * `capturedAt` is the provider's capture time, or for a bank transfer its dated cleared-funds
 * value date (R11). It is never the attempt's creation, a notification, a webhook, a worker run,
 * a reconciliation or a finance approval. The 72-hour confirmation grace only keeps benefits
 * available while a payment is uncertain; it never changes when the payment happened.
 */
export function renewalTermStart(input: { renewalFor: Date; capturedAt: Date }): {
  onTime: boolean;
  start: Date;
} {
  const onTime = input.capturedAt.getTime() <= input.renewalFor.getTime();
  return { onTime, start: onTime ? input.renewalFor : input.capturedAt };
}

/** Two half-open intervals overlap. Used to refuse compensating the same period twice. */
export function intervalsOverlap(a: { from: Date; until: Date }, b: { from: Date; until: Date }): boolean {
  return a.from.getTime() < b.until.getTime() && b.from.getTime() < a.until.getTime();
}
