import { CURRENCY_MINOR_DIGITS, type SpendCurrency } from './terms.js';

/**
 * Spend amounts for program terms, in each currency's own minor units (USD 2 digits, LBP none).
 * Parsing works on the decimal string, never through floating point.
 */
export function parseSpend(input: string, currency: SpendCurrency): number | null {
  const digits = CURRENCY_MINOR_DIGITS[currency];
  const normalized = input
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[,\s]/g, '');
  const pattern = digits === 0 ? /^(\d{1,12})$/ : new RegExp(`^(\\d{1,12})(?:\\.(\\d{1,${digits}}))?$`);
  const match = pattern.exec(normalized);
  if (!match) return null;
  const whole = BigInt(match[1] as string) * 10n ** BigInt(digits);
  const fraction = digits === 0 ? 0n : BigInt((match[2] ?? '').padEnd(digits, '0') || '0');
  const minor = whole + fraction;
  return minor > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(minor);
}

export function formatSpend(minor: number, currency: SpendCurrency, locale: 'en' | 'ar' = 'en'): string {
  const digits = CURRENCY_MINOR_DIGITS[currency];
  const major =
    Number(BigInt(minor) / 10n ** BigInt(digits)) +
    Number(BigInt(minor) % 10n ** BigInt(digits)) / 10 ** digits;
  return new Intl.NumberFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: minor % 10 ** digits === 0 ? 0 : digits,
    maximumFractionDigits: digits,
  }).format(major);
}
