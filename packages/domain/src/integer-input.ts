/**
 * Typed whole numbers: counts, thresholds, percentages and amounts already in minor units. The
 * contract is docs/architecture/coding.md, "Integer input" (owner decisions 22 and 39). The whole
 * text is validated before anything is converted; anything that is not plain digits is refused,
 * never reinterpreted, truncated or stripped to a valid prefix. Conversion is exact (BigInt).
 *
 * Not for money typed in major units: that is `parseMoneyInput` (programs/spend.ts), whose locale
 * and currency give separators a meaning. Here no separator has one.
 */

export type IntegerInputProblem =
  /** Nothing entered (after trimming). Distinct from zero. */
  | 'empty'
  /** Not plain digits: signs, decimals, exponents, base prefixes, separators, inner spaces, letters, mixed or unsupported digit sets, or too long. */
  | 'malformed'
  /** Below the field's minimum. */
  | 'too_small'
  /** Above the field's maximum (never beyond 2^53 - 1). */
  | 'too_large';

export type IntegerInputResult = { ok: true; value: number } | { ok: false; problem: IntegerInputProblem };

export interface IntegerBounds {
  min: number;
  max: number;
}

/** Room for harmless leading zeros; longer text cannot be a supported value and is refused unread. */
export const INTEGER_INPUT_MAX_LENGTH = 32;

type DigitSet = 'ascii' | 'arabic' | 'extended';

/** 0-9, Arabic-Indic U+0660-0669, Extended Arabic-Indic U+06F0-06F9. Every other numeral is unsupported. */
function digitOf(char: string): { set: DigitSet; digit: string } | null {
  const code = char.charCodeAt(0);
  if (char.length !== 1) return null;
  if (code >= 0x30 && code <= 0x39) return { set: 'ascii', digit: char };
  if (code >= 0x0660 && code <= 0x0669) return { set: 'arabic', digit: String(code - 0x0660) };
  if (code >= 0x06f0 && code <= 0x06f9) return { set: 'extended', digit: String(code - 0x06f0) };
  return null;
}

/**
 * Parse a whole number typed into a field accepting `min` to `max` inclusive. Spaces before and
 * after are ignored; one digit set per value; leading zeros are harmless (`007` = 7). The bounds
 * are the caller's business limits and must be safe integers with `0 <= min <= max`.
 */
export function parseIntegerInput(input: string, bounds: IntegerBounds): IntegerInputResult {
  const { min, max } = bounds;
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || min > max)
    throw new RangeError('Integer input bounds must be safe integers with 0 <= min <= max');
  const text = input.trim();
  if (text === '') return { ok: false, problem: 'empty' };
  if (text.length > INTEGER_INPUT_MAX_LENGTH) return { ok: false, problem: 'malformed' };

  // Every character is a digit of the same set, checked before any normalization could hide a mix.
  let set: DigitSet | null = null;
  let digits = '';
  for (const char of text) {
    const read = digitOf(char);
    if (!read || (set !== null && read.set !== set)) return { ok: false, problem: 'malformed' };
    set = read.set;
    digits += read.digit;
  }

  const value = BigInt(digits);
  if (value < BigInt(min)) return { ok: false, problem: 'too_small' };
  if (value > BigInt(max)) return { ok: false, problem: 'too_large' };
  return { ok: true, value: Number(value) };
}
