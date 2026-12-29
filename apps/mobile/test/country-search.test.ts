import { describe, expect, it } from 'vitest';
import { PHONE_COUNTRIES } from '@tornaki/domain/phone-countries';
import { LOCALES } from '@tornaki/i18n';
import { COUNTRY_NAMES, OTHER_COUNTRY_NAMES } from '@tornaki/i18n/country-names';
import { createSessionRefresher } from '../src/refresh';
import { createSignInFlow } from '../src/sign-in-flow';
import { exampleFor, recipient, shownBefore, type PhoneCountry } from '../src/sign-in/countries';
import { countriesIn, searchCountries } from '../src/sign-in/country-search';
import { ControlledStorage } from './support/controls';
import { FakeApi } from './support/fake-api';

/** The countries of the number field (owner decision 71A, C3-01): names, order, search, and what a number tells. */
describe.each(LOCALES)('the names of the countries (%s)', (locale) => {
  it('are there for exactly the countries of the phone metadata, each once', () => {
    expect(Object.keys(COUNTRY_NAMES[locale]).sort()).toEqual([...PHONE_COUNTRIES].sort());
    const names = Object.values(COUNTRY_NAMES[locale]);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names)
      expect(name).toMatch(locale === 'ar' ? /^[\p{Script=Arabic}\p{M}\s\-()،.]+$/u : /^\p{Lu}/u);
  });

  it('are in alphabetical order', () => {
    const names = countriesIn(locale).map((country) => COUNTRY_NAMES[locale][country]);
    expect(names).toEqual([...names].sort(new Intl.Collator(locale).compare));
  });

  it('each find their country first, and so does its ISO code', () => {
    for (const country of PHONE_COUNTRIES) {
      expect(searchCountries(locale, COUNTRY_NAMES[locale][country])[0]).toBe(country);
      expect(searchCountries(locale, country)[0]).toBe(country);
    }
  });
});

describe('the search', () => {
  it('knows other names of real countries only', () => {
    for (const country of Object.keys(OTHER_COUNTRY_NAMES)) expect(PHONE_COUNTRIES).toContain(country);
  });

  it.each<[string, PhoneCountry]>([
    ['lebanon', 'LB'],
    ['  LEBANON ', 'LB'],
    ['لبنان', 'LB'],
    ['السعودية', 'SA'],
    ['سعوديه', 'SA'],
    ['امارات', 'AE'],
    ['الأردن', 'JO'],
    ['الاردن', 'JO'],
    ['فَرَنسا', 'FR'],
    ['cote d’ivoire', 'CI'],
    ['reunion', 'RE'],
    ['Åland', 'AX'],
    ['usa', 'US'],
    ['uk', 'GB'],
    ['turkey', 'TR'],
    ['+44', 'GB'],
    ['٩٦١', 'LB'],
    ['۰۰۹۶۱', 'LB'],
    ['+ 961', 'LB'],
  ])('%s finds %s, in either language of the app', (typed, country) => {
    for (const locale of LOCALES) expect(searchCountries(locale, typed), locale).toContain(country);
  });

  it('puts the whole code first, and finds longer ones by their start', () => {
    expect([...searchCountries('en', '+7')]).toEqual(['KZ', 'RU']);
    expect(searchCountries('en', '1')).toHaveLength(25);
    expect([...searchCountries('en', '96')]).toEqual(
      expect.arrayContaining(['LB', 'KW', 'SA', 'JO', 'IQ', 'SY', 'YE', 'OM']),
    );
    expect(searchCountries('en', '999')).toEqual([]);
  });

  it('gives all for an empty search or a plus sign alone, and none for nonsense', () => {
    for (const typed of ['', '  ', '+']) expect(searchCountries('ar', typed)).toEqual(countriesIn('ar'));
    expect(searchCountries('en', 'zzzz')).toEqual([]);
  });

  it('does not bury a code of two letters under names that contain them', () => {
    expect(searchCountries('en', 'us')[0]).toBe('US');
    expect(searchCountries('en', 'us')).not.toContain('AU');
  });
});

describe('the number and its country', () => {
  it.each(PHONE_COUNTRIES)('%s: its example leads where the page says', (country) => {
    expect(recipient(exampleFor(country), country)).toMatch(/^\+\d{5,15}$/);
    expect(shownBefore(exampleFor(country), country)).toMatchObject({ country });
  });

  async function atNumber() {
    const api = new FakeApi();
    const refresher = createSessionRefresher({ http: api.http, storage: new ControlledStorage() });
    const flow = createSignInFlow({ call: api.call, refresher });
    await flow.start();
    const page = () => {
      const { phone, country } = flow.getState();
      return { ...shownBefore(phone, country), phone, to: recipient(phone, country) };
    };
    return { api, flow, page };
  }

  it('typed digit by digit follows its own code, and keeps that country when it is cleared', async () => {
    const { flow, page } = await atNumber();
    const seen: (string | null)[] = [];
    for (const typed of ['+', '+9', '+96', '+965', '+9655']) {
      flow.setPhone(typed);
      seen.push(page().country);
    }
    expect(seen).toEqual([null, null, null, 'KW', 'KW']);
    flow.setPhone('');
    expect(page()).toMatchObject({ country: 'KW', prefix: '+965' });
  });

  it.each([
    ['+1 416 555 0123', 'CA', '+14165550123'],
    ['+1 212 555 0123', 'US', '+12125550123'],
    ['+7 701 234 5678', 'KZ', '+77012345678'],
    ['00966 50 123 4567', 'SA', '+966501234567'],
    ['+٩٦٥٥٠٠١٢٣٤٥', 'KW', '+96550012345'],
    ['+61 412 345 678', null, '+61412345678'],
    ['+1 800 555 1212', null, '+18005551212'],
  ] as const)('pasted: %s shows %s and goes to %s', async (typed, country, to) => {
    const { api, flow, page } = await atNumber();
    flow.setPhone(typed);
    expect(page()).toEqual({ country, prefix: null, phone: typed, to });
    expect(api.challenges).toEqual([]);
  });

  it('keeps the country somebody chose among those that share the code', async () => {
    const { flow, page } = await atNumber();
    flow.setCountry('CX');
    flow.setPhone('+61 412 345 678');
    expect(page()).toMatchObject({ country: 'CX', to: '+61412345678' });
    flow.setCountry('AU');
    expect(page()).toMatchObject({ country: 'AU', prefix: '+61', phone: '412 345 678', to: '+61412345678' });
  });

  /** Owner decision 71B, section 5: the four cases of a code that several countries share. */
  describe('when several countries share the code', () => {
    it.each([
      ['CX', '+61 412 345 678', '+61412345678'],
      ['CA', '+1 800 555 1212', '+18005551212'],
      ['CA', '001 800 555 1212', '+18005551212'],
      ['KZ', '+7', null],
    ] as const)('1. the customer chose %s: it stays beside %s', async (chosen, typed, to) => {
      const { flow, page } = await atNumber();
      flow.setCountry(chosen);
      flow.setPhone(typed);
      expect(page()).toMatchObject({ country: chosen, prefix: null, to });
    });

    it('2. a number only one of them can own names it, also against the choice', async () => {
      const { flow, page } = await atNumber();
      flow.setCountry('US');
      flow.setPhone('+1 416 555 0123');
      expect(page()).toMatchObject({ country: 'CA', prefix: null, to: '+14165550123' });
    });

    it('3. nothing fitting was chosen: no country is named', async () => {
      const { flow, page } = await atNumber();
      flow.setPhone('+1 800 555 1212');
      expect(page()).toMatchObject({ country: null, prefix: null, to: '+18005551212' });
    });

    /**
     * Today's behaviour, not a rule: the flow keeps one country and not who chose it, so one taken from an earlier
     * number is treated as in case 1. Reported to the owner (docs/ux/audits/decision-71b). The destination is right.
     */
    it('4. a country taken from the number before stays beside an ambiguous one', async () => {
      const { api, flow, page } = await atNumber();
      flow.setPhone('+1 416 555 0123');
      flow.setPhone('+1 800 555 1212');
      expect(page()).toMatchObject({ country: 'CA', prefix: null, to: '+18005551212' });
      await flow.sendCode('en');
      expect(api.challenges[0]).toMatchObject({ phone: '+1 800 555 1212' });
    });
  });

  it('chosen after the code was sent changes nothing', async () => {
    const { api, flow } = await atNumber();
    flow.setPhone('71 123 401');
    await flow.sendCode('en');
    const before = flow.getState();
    flow.setCountry('KW');
    flow.setPhone('+965 500 12345');
    expect(flow.getState()).toEqual(before);
    expect(api.challenges).toHaveLength(1);
  });
});
