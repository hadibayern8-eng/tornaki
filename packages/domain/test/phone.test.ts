import { describe, expect, it } from 'vitest';
import { isMaskedPhone, maskPhone, normalizePhone, toAsciiDigits } from '../src/phone.js';

describe('normalizePhone', () => {
  it('normalizes every spelling of one Lebanese mobile number to the same E.164 value', () => {
    const spellings: [string, string | undefined][] = [
      ['+961 3 123 456', undefined],
      ['+9613123456', undefined],
      ['00961 3 123456', undefined],
      ['+961 (3) 123-456', undefined],
      ['03 123 456', 'LB'],
      ['3123456', 'LB'],
      ['٠٣ ١٢٣ ٤٥٦', 'LB'],
      ['+٩٦١٣١٢٣٤٥٦', undefined],
      ['۰۳۱۲۳۴۵۶', 'LB'],
      ['‏+961 3 123 456‏', undefined],
    ];
    for (const [input, country] of spellings) {
      expect(normalizePhone(input, country), JSON.stringify(input)).toEqual({
        ok: true,
        e164: '+9613123456',
      });
    }
  });

  it('drops the national trunk zero after the country code', () => {
    expect(normalizePhone('+961 03 123 456')).toEqual({ ok: true, e164: '+9613123456' });
    expect(normalizePhone('+44 07700 123456')).toEqual({ ok: true, e164: '+447700123456' });
  });

  it('accepts the synthetic +1 202 555 01xx numbers used by local fixtures', () => {
    expect(normalizePhone('+1 (202) 555-0101')).toEqual({ ok: true, e164: '+12025550101' });
    expect(normalizePhone('202 555 0102', 'US')).toEqual({ ok: true, e164: '+12025550102' });
    expect(normalizePhone('001 202 555 0190')).toEqual({ ok: true, e164: '+12025550190' });
  });

  it('rejects national numbers without a country, letters, extensions and junk', () => {
    for (const input of [
      '03 123 456',
      '',
      '+961 3 ABC 456',
      '+961 3 123 456 ext. 12',
      '+1',
      '+999 1234567',
      '+961 3 123 456 789 123 456',
      'x'.repeat(41),
      '+961;DROP TABLE users',
    ]) {
      expect(normalizePhone(input), JSON.stringify(input)).toEqual({ ok: false, reason: 'invalid_phone' });
    }
  });

  it('ignores a malformed default country instead of guessing', () => {
    expect(normalizePhone('03 123 456', 'lb')).toEqual({ ok: false, reason: 'invalid_phone' });
    expect(normalizePhone('03 123 456', 'LBN')).toEqual({ ok: false, reason: 'invalid_phone' });
  });
});

describe('toAsciiDigits and maskPhone', () => {
  it('maps Arabic-Indic and Extended Arabic-Indic digits', () => {
    expect(toAsciiDigits('٠١٢٣٤٥٦٧٨٩ ۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789 0123456789');
  });

  it('keeps only the country prefix and the last two digits', () => {
    expect(maskPhone('+9613123456')).toBe('+961•••••56');
    expect(maskPhone('not a number')).toBe('***');
  });

  it('a mask of every length a stored number can have is known as one, and *** is', () => {
    for (let digits = 7; digits <= 15; digits += 1) {
      const e164 = `+${'9613123456789012'.slice(0, digits)}`;
      expect(isMaskedPhone(maskPhone(e164)), e164).toBe(true);
      expect(isMaskedPhone(e164), e164).toBe(false);
    }
    expect(isMaskedPhone(maskPhone(''))).toBe(true);
  });

  it.each(['', ' ', '12345', '+961••56', '+961*****56', '+961•••••56\n', 'a@example.com', null, 3])(
    'is no mask: %j',
    (value) => expect(isMaskedPhone(value)).toBe(false),
  );
});
