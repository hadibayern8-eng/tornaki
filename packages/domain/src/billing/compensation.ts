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

/** Two half-open intervals overlap. Used to refuse compensating the same period twice. */
export function intervalsOverlap(a: { from: Date; until: Date }, b: { from: Date; until: Date }): boolean {
  return a.from.getTime() < b.until.getTime() && b.from.getTime() < a.until.getTime();
}
