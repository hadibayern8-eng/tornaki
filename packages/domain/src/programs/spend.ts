import { CURRENCY_MINOR_DIGITS, type SpendCurrency } from './terms.js';

/**
 * Monetary input and spend display for program terms, in each currency's own minor units (USD 2
 * digits, LBP none). The input contract is docs/architecture/coding.md, "Monetary input" (owner
 * decision 22): the field's locale and currency decide what the text means; the whole text is
 * validated before any separator is removed; anything ambiguous or malformed is refused, never
 * reinterpreted. Conversion is exact (BigInt on the digit strings), never through floating point.
 */

/** The locales whose monetary input conventions are defined. Add a row to support another. */
export type MoneyInputLocale = 'en' | 'ar';

/**
 * Each locale's ASCII separators, the same ones its display formatter prints (en-US, and
 * ar-LB-u-nu-latn: "4,50 US$", "450.000 ل.ل."). Grouping is allowed only in the whole part,
 * between groups of exactly three digits.
 */
export const MONEY_INPUT_SEPARATORS: Readonly<Record<MoneyInputLocale, { decimal: string; group: string }>> =
  {
    en: { decimal: '.', group: ',' },
    ar: { decimal: ',', group: '.' },
  };

/** U+066B and U+066C have one meaning in every locale, so they are accepted in every field. */
const ARABIC_DECIMAL = '٫';
const ARABIC_GROUP = '٬';

/** Longer text cannot be a supported amount; refused before any work on it. */
const MAX_INPUT_LENGTH = 40;

export type MoneyInputProblem =
  /** Nothing entered (after trimming). Distinct from a valid zero. */
  | 'empty'
  /** Not an amount in this field's grammar: wrong grouping, mixed or repeated separators, signs, symbols, spaces, mixed digit sets. */
  | 'malformed'
  /** More decimal places than the currency has (any decimals for LBP). */
  | 'precision'
  /** Beyond what JavaScript and the API carry exactly (2^53 - 1 minor units). */
  | 'too_large';

export type MoneyInputResult = { ok: true; minor: number } | { ok: false; problem: MoneyInputProblem };

type DigitSet = 'ascii' | 'arabic' | 'extended';

function digitSetOf(char: string): DigitSet | null {
  if (char >= '0' && char <= '9') return 'ascii';
  if (char >= '٠' && char <= '٩') return 'arabic';
  if (char >= '۰' && char <= '۹') return 'extended';
  return null;
}

function asciiDigit(char: string, set: DigitSet): string {
  if (set === 'ascii') return char;
  return String(char.charCodeAt(0) - (set === 'arabic' ? 0x0660 : 0x06f0));
}

const ALL_DIGITS = /^[0-9]+$/;

/** The whole part: plain digits, or groups of three after a first group of one to three (no leading zero). */
function wholeDigits(text: string, group: string): string | null {
  if (!text.includes(group)) return ALL_DIGITS.test(text) ? text : null;
  const groups = text.split(group);
  const [first, ...rest] = groups as [string, ...string[]];
  if (!/^[1-9][0-9]{0,2}$/.test(first)) return null;
  if (!rest.every((part) => /^[0-9]{3}$/.test(part))) return null;
  return groups.join('');
}

/**
 * Parse what a person typed into a money field of `currency`, under the field's `locale`.
 * Syntax only: field minimums, maximums and business rules are the caller's.
 */
export function parseMoneyInput(
  input: string,
  currency: SpendCurrency,
  locale: MoneyInputLocale,
): MoneyInputResult {
  const text = input.trim();
  if (text === '') return { ok: false, problem: 'empty' };
  if (text.length > MAX_INPUT_LENGTH) return { ok: false, problem: 'malformed' };

  // One digit set per amount; every other character must be a separator this field knows.
  const local = MONEY_INPUT_SEPARATORS[locale];
  let digitSet: DigitSet | null = null;
  let native = false;
  let ascii = false;
  let normalized = '';
  for (const char of text) {
    const set = digitSetOf(char);
    if (set) {
      if (digitSet && digitSet !== set) return { ok: false, problem: 'malformed' };
      digitSet = set;
      normalized += asciiDigit(char, set);
    } else if (char === ARABIC_DECIMAL || char === ARABIC_GROUP) {
      native = true;
      normalized += char;
    } else if (char === local.decimal || char === local.group) {
      ascii = true;
      normalized += char;
    } else {
      return { ok: false, problem: 'malformed' };
    }
  }
  // Arabic and ASCII separators never mix in one amount.
  if (native && ascii) return { ok: false, problem: 'malformed' };
  const { decimal, group } = native ? { decimal: ARABIC_DECIMAL, group: ARABIC_GROUP } : local;

  const parts = normalized.split(decimal);
  if (parts.length > 2) return { ok: false, problem: 'malformed' };
  const [wholeText, fraction] = parts as [string, string | undefined];
  const whole = wholeDigits(wholeText, group);
  if (whole === null) return { ok: false, problem: 'malformed' };
  if (fraction !== undefined && !ALL_DIGITS.test(fraction)) return { ok: false, problem: 'malformed' };

  const digits = CURRENCY_MINOR_DIGITS[currency];
  const fractionDigits = fraction ?? '';
  if (fraction !== undefined && (digits === 0 || fractionDigits.length > digits))
    return { ok: false, problem: 'precision' };

  const minor = BigInt(whole) * 10n ** BigInt(digits) + BigInt(fractionDigits.padEnd(digits, '0') || '0');
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, problem: 'too_large' };
  return { ok: true, minor: Number(minor) };
}

/** `parseMoneyInput` for callers that only need the amount: null when it is not one. */
export function parseSpend(input: string, currency: SpendCurrency, locale: MoneyInputLocale): number | null {
  const result = parseMoneyInput(input, currency, locale);
  return result.ok ? result.minor : null;
}

/**
 * The editable text for a stored amount, in the field's own input grammar: Western digits, the
 * locale's decimal separator, every minor digit kept ("5.00", "5,00"), grouping only when asked.
 * `parseMoneyInput` reads it back to exactly `minor`. For prefilling inputs, never for display.
 */
export function moneyInputText(
  minor: number,
  currency: SpendCurrency,
  locale: MoneyInputLocale,
  options: { grouped?: boolean } = {},
): string {
  if (!Number.isSafeInteger(minor) || minor < 0)
    throw new RangeError('Amount must be non-negative minor units');
  const digits = CURRENCY_MINOR_DIGITS[currency];
  const { decimal, group } = MONEY_INPUT_SEPARATORS[locale];
  const text = String(minor).padStart(digits + 1, '0');
  const wholeText = text.slice(0, text.length - digits);
  const whole = options.grouped ? wholeText.replace(/\B(?=(\d{3})+$)/g, group) : wholeText;
  return digits === 0 ? whole : `${whole}${decimal}${text.slice(text.length - digits)}`;
}

/** Display only: a localized currency string, never parsed back for calculations. */
export function formatSpend(minor: number, currency: SpendCurrency, locale: MoneyInputLocale = 'en'): string {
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
