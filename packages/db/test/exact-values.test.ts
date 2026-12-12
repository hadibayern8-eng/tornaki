import { afterEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { MAX_EXACT_INTEGER, localDateText, safeInteger } from '../src/index.js';

/**
 * Date-only columns and bigint columns as JavaScript values (docs/decisions/0015): a `date` reads
 * the same calendar day in every process time zone; an int8 converts exactly or not at all.
 */
const originalTz = process.env.TZ;

afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

describe('localDateText', () => {
  it('reads a pg date as the same calendar day in any process time zone', () => {
    const parseDate = pg.types.getTypeParser(1082, 'text');
    const offsets = new Set<number>();
    for (const zone of [
      'UTC',
      'Pacific/Kiritimati',
      'Pacific/Pago_Pago',
      'Asia/Beirut',
      'America/Los_Angeles',
    ]) {
      process.env.TZ = zone;
      const parsed = parseDate('2027-01-01') as unknown as Date;
      offsets.add(parsed.getTimezoneOffset());
      expect(parsed).toBeInstanceOf(Date);
      expect(localDateText(parsed)).toBe('2027-01-01');
    }
    expect(offsets.size).toBeGreaterThan(1); // the process zone really changed
    expect(localDateText('2027-01-01')).toBe('2027-01-01');
  });

  it('refuses a value that is not a date instead of guessing', () => {
    expect(() => localDateText(new Date('nonsense'))).toThrow(RangeError);
    expect(() => localDateText('2027/01/01')).toThrow(RangeError);
  });
});

describe('safeInteger', () => {
  it('converts int8 text exactly within ±(2^53 - 1) and refuses anything else', () => {
    expect(safeInteger('9007199254740991')).toBe(MAX_EXACT_INTEGER);
    expect(safeInteger('-9007199254740991')).toBe(-MAX_EXACT_INTEGER);
    expect(safeInteger(42n)).toBe(42);
    expect(() => safeInteger('9007199254740992')).toThrow(RangeError);
    expect(() => safeInteger(1.5)).toThrow(RangeError);
    expect(() => safeInteger('12abc')).toThrow(RangeError);
  });
});
