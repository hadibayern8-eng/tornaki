import { getCountries, getCountryCallingCode, getExampleNumber } from 'libphonenumber-js';
import examples from 'libphonenumber-js/mobile/examples';
import { describe, expect, it } from 'vitest';
import {
  callingCode,
  exampleNumber,
  PHONE_COUNTRIES,
  possibleCountries,
  withoutCallingCode,
  type PhoneCountry,
} from '../src/phone-countries.js';
import { normalizePhone } from '../src/phone.js';

const e164 = (input: string, country?: string) => {
  const read = normalizePhone(input, country);
  return read.ok ? read.e164 : null;
};

describe('the countries of the phone metadata', () => {
  it('are all there, with the calling codes of the metadata', () => {
    expect([...PHONE_COUNTRIES].sort()).toEqual([...getCountries()].sort());
    expect(PHONE_COUNTRIES.length).toBeGreaterThanOrEqual(245);
    for (const country of PHONE_COUNTRIES) {
      expect(callingCode(country)).toBe(`+${getCountryCallingCode(country)}`);
    }
  });

  it.each([
    ['LB', '+961'],
    ['AE', '+971'],
    ['KW', '+965'],
    ['SA', '+966'],
    ['FR', '+33'],
    ['GB', '+44'],
    ['US', '+1'],
    ['CA', '+1'],
    ['XK', '+383'],
    ['PS', '+970'],
  ] as const)('%s has %s', (country, code) => {
    expect(callingCode(country)).toBe(code);
  });

  it.each(PHONE_COUNTRIES)(
    '%s: its example is a whole number, typed in each of the usual ways',
    (country) => {
      const number = getExampleNumber(country, examples);
      const whole = number?.number;
      expect(whole).toBeDefined();
      expect(e164(exampleNumber(country), country)).toBe(whole);
      expect(e164(number?.formatNational() ?? '', country)).toBe(whole);
      // A number with its own code is the same whatever country is chosen.
      expect(e164(`${callingCode(country)} ${exampleNumber(country)}`, 'LB')).toBe(whole);
      expect(e164(`00${whole?.slice(1)}`, 'LB')).toBe(whole);
    },
  );
});

describe('trunk prefixes and lengths of national plans', () => {
  it.each([
    // The 0 is dropped.
    ['07400 123456', 'GB', '+447400123456'],
    ['06 39 98 12 34', 'FR', '+33639981234'],
    ['050 123 4567', 'SA', '+966501234567'],
    // Italy keeps the 0 of a landline.
    ['06 6982 1234', 'IT', '+390669821234'],
    // Russia and Kazakhstan: 8.
    ['8 (912) 345-67-89', 'RU', '+79123456789'],
    // Hungary: 06.
    ['06 20 123 4567', 'HU', '+36201234567'],
    // Mexico, the United States and Kuwait have none.
    ['222 123 4567', 'MX', '+522221234567'],
    ['(202) 555-0101', 'US', '+12025550101'],
    ['1 202 555 0101', 'US', '+12025550101'],
    ['500 12345', 'KW', '+96550012345'],
    // One country, several lengths.
    ['0151 23456789', 'DE', '+4915123456789'],
    ['0171 2345678', 'DE', '+491712345678'],
    ['3 123 456', 'LB', '+9613123456'],
    ['71 123 456', 'LB', '+96171123456'],
    ['٥٠٠ ١٢٣٤٥', 'KW', '+96550012345'],
  ] as const)('%s in %s is %s', (typed, country, number) => {
    expect(e164(typed, country)).toBe(number);
  });

  it.each([
    ['500 1234', 'KW'],
    ['12', 'SA'],
    ['555 0101', 'US'],
    ['07400 12345', 'GB'],
  ] as const)('%s in %s is no whole number', (typed, country) => {
    expect(e164(typed, country)).toBeNull();
  });
});

describe('whose number it can be', () => {
  it.each([
    ['', null],
    ['71 123 401', null],
    ['965 500 12345', null],
    ['+961 x', null],
    ['+', []],
    ['+96', []],
    ['+999 12', []],
    ['+870 773 111 632', []],
    ['+965', ['KW']],
    ['+965 500 12345', ['KW']],
    ['00965 500 12345', ['KW']],
    ['+٩٦٥ ٥٠٠', ['KW']],
    ['۰۰۹۶۶۵۰', ['SA']],
    ['\u2066+965 500 12345\u2069', ['KW']],
    ['+1 212 555 0123', ['US']],
    ['+1 416 555 0123', ['CA']],
    ['+1 242 555 1234', ['BS']],
    ['+44 7400 123456', ['GB']],
    ['+44 7781 123456', ['GG']],
    ['+7 912 345 67 89', ['RU']],
    ['+7 701 234 5678', ['KZ']],
    ['+39 312 345 6789', ['IT']],
    ['+39 06 698 12345', ['VA']],
  ] as const)('%s: %j', (typed, countries) => {
    expect(possibleCountries(typed)).toEqual(countries);
  });

  it.each([
    ['+61 412 345 678', ['AU', 'CC', 'CX']],
    ['+590 690 00 12 34', ['BL', 'GP', 'MF']],
    ['+1 800 555 1212', ['CA', 'US']],
  ])('%s fits several countries, and none is preferred', (typed, countries) => {
    expect([...(possibleCountries(typed) ?? [])].sort()).toEqual(countries);
  });

  it('is open while a shared code is not followed by a whole number', () => {
    for (const typed of ['+1', '+1 416', '+44 7', '+7']) {
      expect(possibleCountries(typed)?.length, typed).toBeGreaterThan(1);
    }
  });

  it.each(PHONE_COUNTRIES)('%s is among the countries of its own example', (country) => {
    expect(possibleCountries(`${callingCode(country)}${exampleNumber(country)}`)?.length).toBeGreaterThan(0);
  });
});

describe('a number moved behind the code of a chosen country', () => {
  it.each(PHONE_COUNTRIES)('%s: is the same number', (country) => {
    const whole = getExampleNumber(country, examples)?.number ?? '';
    expect(e164(withoutCallingCode(whole, country), country)).toBe(whole);
  });

  it.each<[string, PhoneCountry, string]>([
    ['+1 416 555 0123', 'US', '416 555 0123'],
    ['00965 500 12345', 'KW', '500 12345'],
    ['+965 500 12345', 'FR', '500 12345'],
    // Not whole: only the code goes.
    ['+965 500', 'KW', '500'],
    ['+96', 'KW', '96'],
    ['+', 'KW', ''],
    // Without a code nothing changes.
    ['03 123 456', 'AE', '03 123 456'],
  ])('%s behind %s is typed %s', (typed, country, text) => {
    expect(withoutCallingCode(typed, country)).toBe(text);
  });
});
