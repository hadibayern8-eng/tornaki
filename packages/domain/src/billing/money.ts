/**
 * Money in integer minor units (docs/architecture/coding.md). Proration is an exact rational
 * computed with BigInt and rounded once, half up, to the currency's minor unit.
 */

export interface Money {
  amountMinor: number;
  currency: string;
}

export function assertMinor(value: number, what = 'amount'): number {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${what} must be an integer number of minor units`);
  return value;
}

/** round(amount × numerator / denominator), half up, for non-negative inputs. */
export function mulDivRoundHalfUp(amountMinor: number, numerator: bigint, denominator: bigint): number {
  assertMinor(amountMinor);
  if (amountMinor < 0 || numerator < 0n || denominator <= 0n) {
    throw new RangeError('mulDivRoundHalfUp needs a non-negative amount and fraction');
  }
  const product = BigInt(amountMinor) * numerator;
  const quotient = product / denominator;
  const remainder = product % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  const result = Number(rounded);
  return assertMinor(result);
}

/**
 * The part of a prepaid charge that covers [from, periodEnd) out of [periodStart, periodEnd),
 * time-proportional to the millisecond. Clamped: nothing before the period starts counts as
 * used, nothing after it ends is left.
 */
export function prorate(amountMinor: number, periodStart: Date, periodEnd: Date, from: Date): number {
  const start = periodStart.getTime();
  const end = periodEnd.getTime();
  if (!(end > start)) throw new RangeError('A service period must end after it starts');
  const effective = Math.min(Math.max(from.getTime(), start), end);
  return mulDivRoundHalfUp(amountMinor, BigInt(end - effective), BigInt(end - start));
}

/** Format for display only; amounts are never parsed back from text. */
export function formatMinor(amountMinor: number, currency: string, locale = 'en'): string {
  return new Intl.NumberFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: amountMinor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100);
}
