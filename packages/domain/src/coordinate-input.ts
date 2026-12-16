/**
 * Typed map-pin coordinates in decimal degrees: a shop's latitude and longitude (owner decision 40,
 * MI-05). The contract is docs/architecture/coding.md, "Coordinate input". The whole text is
 * validated before anything is converted; anything outside the grammar is refused, never stripped,
 * guessed or read as a valid prefix. A blank field is `empty`, never zero.
 *
 * Grammar: an optional leading `-`, one or more digits, then optionally one decimal separator and
 * 1 to 6 digits. Digits 0-9, Arabic-Indic or Extended Arabic-Indic, one set per value. The decimal
 * separator is `.` or the Arabic decimal separator `٫` (U+066B), in any language: a coordinate has no
 * grouping, so neither can mean anything else. Commas are refused, never interpreted.
 *
 * Precision: `shops.latitude` and `shops.longitude` are `numeric(9, 6)`, so at most 6 decimal places
 * are accepted (`precision` beyond that), and nothing typed is ever rounded by the database.
 *
 * Not for money (`parseMoneyInput`) or whole numbers (`parseIntegerInput`), whose contracts differ.
 */

export type CoordinateAxis = 'latitude' | 'longitude';

export type CoordinateInputProblem =
  /** Nothing entered (after trimming). Distinct from zero. */
  | 'empty'
  /** Outside the grammar: signs other than one leading `-`, grouping, commas, exponents, base prefixes, inner spaces, letters, mixed or unsupported digits, a bare or repeated separator, or too long. */
  | 'malformed'
  /** More than 6 decimal places: more than the database stores. */
  | 'precision'
  /** Outside -90 to 90 (latitude) or -180 to 180 (longitude), inclusive. */
  | 'out_of_range';

export type CoordinateInputResult =
  | {
      ok: true;
      /** Decimal degrees, never -0. */
      value: number;
      /** The value as validated, in Western digits with `.` as the decimal separator: what the field shows. */
      text: string;
    }
  | { ok: false; problem: CoordinateInputProblem };

/** Decimal places `shops.latitude` and `shops.longitude` store (`numeric(9, 6)`, migration 0004). */
export const COORDINATE_DECIMALS = 6;

/** The API's and the database's inclusive bounds, in degrees (packages/contracts `createShopRequest`). */
export const COORDINATE_BOUNDS: Record<CoordinateAxis, number> = { latitude: 90, longitude: 180 };

/** Longer text cannot be a supported value and is refused unread. */
export const COORDINATE_INPUT_MAX_LENGTH = 32;

type DigitSet = 'ascii' | 'arabic' | 'extended';

/** 0-9, Arabic-Indic U+0660-0669, Extended Arabic-Indic U+06F0-06F9. Every other numeral is unsupported. */
function digitOf(char: string): { set: DigitSet; digit: string } | null {
  if (char.length !== 1) return null;
  const code = char.charCodeAt(0);
  if (code >= 0x30 && code <= 0x39) return { set: 'ascii', digit: char };
  if (code >= 0x0660 && code <= 0x0669) return { set: 'arabic', digit: String(code - 0x0660) };
  if (code >= 0x06f0 && code <= 0x06f9) return { set: 'extended', digit: String(code - 0x06f0) };
  return null;
}

const DECIMAL_SEPARATORS = new Set(['.', '٫']);

/**
 * Parse one coordinate typed into the latitude or longitude field. Spaces before and after are
 * ignored. The range check is exact, on the decimal digits (BigInt micro-degrees), before any
 * floating-point conversion; the number is then read from the validated Western text.
 */
export function parseCoordinateInput(input: string, axis: CoordinateAxis): CoordinateInputResult {
  const text = input.trim();
  if (text === '') return { ok: false, problem: 'empty' };
  if (text.length > COORDINATE_INPUT_MAX_LENGTH) return { ok: false, problem: 'malformed' };

  const chars = [...text];
  let index = 0;
  const negative = chars[0] === '-';
  if (negative) index = 1;

  let set: DigitSet | null = null;
  let whole = '';
  let fraction: string | null = null;
  for (; index < chars.length; index += 1) {
    const char = chars[index] as string;
    if (DECIMAL_SEPARATORS.has(char)) {
      // One separator, with digits before it.
      if (fraction !== null || whole === '') return { ok: false, problem: 'malformed' };
      fraction = '';
      continue;
    }
    const read = digitOf(char);
    if (!read || (set !== null && read.set !== set)) return { ok: false, problem: 'malformed' };
    set = read.set;
    if (fraction === null) whole += read.digit;
    else fraction += read.digit;
  }
  // A sign or separator with no digits after it (`-`, `33.`) is incomplete.
  if (whole === '' || fraction === '') return { ok: false, problem: 'malformed' };
  if (fraction !== null && fraction.length > COORDINATE_DECIMALS) return { ok: false, problem: 'precision' };

  const frac = (fraction ?? '').padEnd(COORDINATE_DECIMALS, '0');
  const micro = BigInt(whole) * 10n ** BigInt(COORDINATE_DECIMALS) + BigInt(frac);
  if (micro > BigInt(COORDINATE_BOUNDS[axis]) * 10n ** BigInt(COORDINATE_DECIMALS))
    return { ok: false, problem: 'out_of_range' };

  const isZero = micro === 0n;
  const western = `${negative && !isZero ? '-' : ''}${whole}${fraction !== null ? `.${fraction}` : ''}`;
  const value = Number(western);
  return { ok: true, value: value === 0 ? 0 : value, text: western };
}
