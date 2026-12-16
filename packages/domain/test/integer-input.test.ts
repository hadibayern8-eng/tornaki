import { describe, expect, it } from 'vitest';
import { INTEGER_INPUT_MAX_LENGTH, parseIntegerInput } from '../src/integer-input.js';
import * as billing from '../src/billing/index.js';
import * as programs from '../src/programs/index.js';

/**
 * The whole-number input grammar (docs/architecture/coding.md, "Integer input"; owner decision 39):
 * plain digits of one supported set, validated as a whole before conversion, converted exactly and
 * checked against the field's bounds. Nothing malformed is stripped, truncated or reinterpreted.
 */
const ANY = { min: 0, max: Number.MAX_SAFE_INTEGER };
const POSITIVE = { min: 1, max: Number.MAX_SAFE_INTEGER };

describe('accepted: the exact value', () => {
  it.each([
    ['0', 0],
    ['7', 7],
    ['1250', 1250],
    ['١٢٥٠', 1250], // Arabic-Indic
    ['۱۲۵۰', 1250], // Extended Arabic-Indic
    ['١٠', 10],
    ['۱۰', 10],
    ['٥', 5],
    ['٢٠', 20],
    ['٠١٢٣٤٥٦٧٨٩', 123_456_789],
    ['۰۱۲۳۴۵۶۷۸۹', 123_456_789],
    ['007', 7], // harmless leading zeros
    ['٠٠٧', 7],
    ['0000000000000000000000000000001', 1],
    ['  42  ', 42], // spaces around
    ['\t42\n', 42],
    [' 42 ', 42], // no-break spaces around, as String.prototype.trim and parseMoneyInput
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
    ['٩٠٠٧١٩٩٢٥٤٧٤٠٩٩١', Number.MAX_SAFE_INTEGER],
  ])('%j → %d', (text, value) => {
    expect(parseIntegerInput(text, ANY)).toEqual({ ok: true, value });
  });
});

describe('refused as malformed: never a prefix, a truncation or another reading', () => {
  it.each([
    '-5',
    '+5',
    '−5', // U+2212 minus
    '(5)',
    '4.5',
    '4,5',
    '4.0',
    '٤٫٥', // Arabic decimal separator
    '1e3',
    '1E3',
    '0x10',
    '0X10',
    '0b11',
    '0o17',
    '1,000',
    '1.000',
    '1٬000', // Arabic thousands separator
    '1_000',
    "1'000",
    '1 000',
    '1 000', // inner no-break space
    '1 000', // inner narrow no-break space
    '1\t0',
    '$5',
    '5$',
    'USD 5',
    '5 ل.ل.',
    'abc',
    '5a',
    'Infinity',
    'NaN',
    '1٢3', // mixed ASCII and Arabic-Indic
    '١۲', // mixed Arabic-Indic and Extended
    '۱2',
    '१२', // Devanagari: unsupported numerals
    '１２', // full-width digits
    '𝟏𝟐', // mathematical bold digits (surrogate pairs)
    '²',
    'Ⅻ',
    '‎12', // a bidirectional mark
    '⁦12⁩', // an isolate
    '1'.repeat(INTEGER_INPUT_MAX_LENGTH + 1),
    '0'.repeat(INTEGER_INPUT_MAX_LENGTH) + '1',
  ])('%j', (text) => {
    expect(parseIntegerInput(text, ANY)).toEqual({ ok: false, problem: 'malformed' });
  });
});

describe('empty and bounds', () => {
  it.each(['', '   ', '\t', ' '])('%j is empty, not zero', (text) => {
    expect(parseIntegerInput(text, ANY)).toEqual({ ok: false, problem: 'empty' });
  });

  it('zero is refused where the minimum is one', () => {
    expect(parseIntegerInput('0', POSITIVE)).toEqual({ ok: false, problem: 'too_small' });
    expect(parseIntegerInput('٠', POSITIVE)).toEqual({ ok: false, problem: 'too_small' });
    expect(parseIntegerInput('000', POSITIVE)).toEqual({ ok: false, problem: 'too_small' });
  });

  it('beyond 2^53 - 1 is refused, exactly at the boundary', () => {
    expect(parseIntegerInput('9007199254740992', POSITIVE)).toEqual({ ok: false, problem: 'too_large' });
    expect(parseIntegerInput('99999999999999999999', POSITIVE)).toEqual({ ok: false, problem: 'too_large' });
    expect(parseIntegerInput('9007199254740991', POSITIVE)).toEqual({ ok: true, value: 9007199254740991 });
  });

  it.each([
    [{ min: 1, max: 10 }, '1', { ok: true, value: 1 }],
    [{ min: 1, max: 10 }, '10', { ok: true, value: 10 }],
    [{ min: 1, max: 10 }, '١٠', { ok: true, value: 10 }],
    [{ min: 1, max: 10 }, '0', { ok: false, problem: 'too_small' }],
    [{ min: 1, max: 10 }, '11', { ok: false, problem: 'too_large' }],
    [{ min: 1, max: 100 }, '۱۰۰', { ok: true, value: 100 }],
    [{ min: 1, max: 100 }, '101', { ok: false, problem: 'too_large' }],
    [{ min: 1, max: 1_000_000 }, '1000000', { ok: true, value: 1_000_000 }],
    [{ min: 1, max: 1_000_000 }, '1000001', { ok: false, problem: 'too_large' }],
    [{ min: 5, max: 5 }, '5', { ok: true, value: 5 }],
    [{ min: 5, max: 5 }, '4', { ok: false, problem: 'too_small' }],
  ] as const)('%j %j → %j', (bounds, text, result) => {
    expect(parseIntegerInput(text, bounds)).toEqual(result);
  });

  it('the syntax is judged before the bounds', () => {
    expect(parseIntegerInput('-0', POSITIVE)).toEqual({ ok: false, problem: 'malformed' });
    expect(parseIntegerInput('1e20', { min: 1, max: 10 })).toEqual({ ok: false, problem: 'malformed' });
  });

  it.each([
    { min: -1, max: 5 },
    { min: 6, max: 5 },
    { min: 0, max: Number.MAX_SAFE_INTEGER + 1 },
    { min: 0.5, max: 5 },
  ])('bounds %j are a programming error', (bounds) => {
    expect(() => parseIntegerInput('1', bounds)).toThrow(RangeError);
  });
});

describe('one parser for every caller', () => {
  it('the billing and programs entry points export the same function', () => {
    expect(billing.parseIntegerInput).toBe(parseIntegerInput);
    expect(programs.parseIntegerInput).toBe(parseIntegerInput);
  });

  it('a value it returns is a safe integer equal to the typed digits', () => {
    // Deterministic spread across every length up to 16 digits.
    for (let value = 1, step = 7; value <= Number.MAX_SAFE_INTEGER; value = value * 3 + step++) {
      expect(parseIntegerInput(String(value), ANY)).toEqual({ ok: true, value });
    }
  });
});
