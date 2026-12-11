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
 * Revision R6 over several unavailable intervals (for example a lapse before the renewal attempt
 * existed and another after the confirmation grace): the overlapping durations are added first
 * and the result is rounded once, half up. `from` and `until` span the counted intervals.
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
 * When an automatic renewal's original attempt (made by the platform for the renewal date `R`)
 * counts as paid on time (business flow revision R3, rules 9 to 11; Phase 02 closure):
 *
 * - any payment captured at or before `R` is on time;
 * - the original renewal attempt is also on time when its capture happened within the 72-hour
 *   confirmation window counted from when the platform actually made the attempt. A late worker
 *   is the platform's delay, never the retailer's; a slow *confirmation* never matters because
 *   the provider's capture time is used.
 *
 * Anything else (a retry, Pay now, a bank transfer after `R`, or an original attempt captured
 * beyond its window) is a genuinely late payment: the new term starts at the capture.
 */
export function renewalTermStart(input: {
  purpose: string;
  renewalFor: Date;
  capturedAt: Date;
  attemptCreatedAt: Date;
  graceMs: number;
}): { onTime: boolean; start: Date } {
  const renewal = input.renewalFor.getTime();
  const captured = input.capturedAt.getTime();
  const madeAt = Math.max(input.attemptCreatedAt.getTime(), renewal);
  const onTime = captured <= renewal || (input.purpose === 'renewal' && captured - madeAt <= input.graceMs);
  return { onTime, start: onTime ? input.renewalFor : input.capturedAt };
}

/**
 * The time a retailer whose original renewal was paid on time actually had no benefits, judged
 * as effective entitlement judges it (docs/product/billing.md, "Effective entitlement"):
 *
 * - from the renewal date until the platform made the attempt (no qualifying attempt existed, so
 *   benefits had lapsed: a late worker);
 * - after the confirmation grace (72 hours from the renewal date, only for an attempt that
 *   qualifies for grace), or after the attempt if none applied, until benefits were restored.
 *
 * Grace time, when benefits continued, is never counted.
 */
export function unavailableAfterRenewal(input: {
  renewalFor: Date;
  attemptCreatedAt: Date;
  graceApplies: boolean;
  graceMs: number;
  restoredAt: Date;
}): Interval[] {
  const renewal = input.renewalFor.getTime();
  const restored = input.restoredAt.getTime();
  const made = Math.max(input.attemptCreatedAt.getTime(), renewal);
  const lapseResumes = input.graceApplies ? Math.max(renewal + input.graceMs, made) : made;
  const result: Interval[] = [];
  const push = (from: number, until: number) => {
    if (until <= from) return;
    const previous = result[result.length - 1];
    if (previous && previous.until.getTime() === from) previous.until = new Date(until);
    else result.push({ from: new Date(from), until: new Date(until) });
  };
  push(renewal, Math.min(made, restored));
  push(lapseResumes, restored);
  return result;
}

/** Two half-open intervals overlap. Used to refuse compensating the same period twice. */
export function intervalsOverlap(a: { from: Date; until: Date }, b: { from: Date; until: Date }): boolean {
  return a.from.getTime() < b.until.getTime() && b.from.getTime() < a.until.getTime();
}
