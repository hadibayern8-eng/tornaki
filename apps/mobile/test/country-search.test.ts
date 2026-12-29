import { describe, expect, it } from 'vitest';
import {
  callingCode,
  exampleNumber,
  PHONE_COUNTRIES,
  possibleCountries,
} from '@tornaki/domain/phone-countries';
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
    expect(shownBefore(exampleFor(country), country, 'chosen')).toMatchObject({ country });
  });

  async function atNumber() {
    const api = new FakeApi();
    const refresher = createSessionRefresher({ http: api.http, storage: new ControlledStorage() });
    const flow = createSignInFlow({ call: api.call, refresher });
    await flow.start();
    const page = () => {
      const { phone, country, countryFrom } = flow.getState();
      return { ...shownBefore(phone, country, countryFrom), phone, to: recipient(phone, country) };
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

    it('4. a country taken from the number before does not stay beside an ambiguous one', async () => {
      const { api, flow, page } = await atNumber();
      flow.setPhone('+1 416 555 0123');
      flow.setPhone('+1 800 555 1212');
      expect(page()).toMatchObject({ country: null, prefix: null, to: '+18005551212' });
      await flow.sendCode('en');
      expect(api.challenges[0]).toMatchObject({ phone: '+1 800 555 1212' });
    });
  });

  /**
   * Owner decision 71C, C3-05: the page remembers who put the country there. Each step gives the flag (null for the
   * neutral symbol), the prefix beside it, the text in the field and where the code would go.
   */
  describe('who put the country there', () => {
    type Does = { choose: PhoneCountry } | { type: string };
    type Shows = [country: PhoneCountry | null, prefix: string | null, phone: string, to: string | null];
    const CANADIAN = '+1 416 555 0123';
    const AMERICAN = '+1 212 555 0123';
    const SHARED = '+1 800 555 1212';
    const ISLAND = '+61 412 345 678';
    const typed = (phone: string, country: PhoneCountry | null, to: string | null): [Does, Shows] => [
      { type: phone },
      [country, null, phone, to],
    ];
    const chose = (
      choose: PhoneCountry,
      prefix: string,
      phone = '',
      to: string | null = null,
    ): [Does, Shows] => [{ choose }, [choose, prefix, phone, to]];
    const canadian = typed(CANADIAN, 'CA', '+14165550123');
    const shared = (country: PhoneCountry | null) => typed(SHARED, country, '+18005551212');
    const cleared = (country: PhoneCountry, prefix: string): [Does, Shows] => [
      { type: '' },
      [country, prefix, '', null],
    ];

    it.each<[string, [Does, Shows][]]>([
      ['Canada chosen', [chose('CA', '+1'), shared('CA')]],
      ['the United States chosen', [chose('US', '+1'), shared('US')]],
      ['the default is no choice', [shared(null)]],
      ['another country chosen does not fit', [chose('KW', '+965'), shared(null)]],
      ['inferred, then ambiguous', [canadian, shared(null)]],
      ['inferred, then certain', [canadian, typed(AMERICAN, 'US', '+12125550123')]],
      [
        'a choice against a certain number ends, and does not come back',
        [chose('US', '+1'), canadian, shared(null)],
      ],
      ['a choice that a certain number confirms stays one', [chose('CA', '+1'), canadian, shared('CA')]],
      ['Christmas Island chosen', [chose('CX', '+61'), typed(ISLAND, 'CX', '+61412345678')]],
      [
        'inferred, then ambiguous under +61',
        [typed('+61 8 9164 1234', 'CX', '+61891641234'), typed(ISLAND, null, '+61412345678')],
      ],
      [
        'the country already shown, chosen',
        [canadian, chose('CA', '+1', '416 555 0123', '+14165550123'), shared('CA')],
      ],
      [
        'chosen for the ambiguous number itself: the same number, its prefix once',
        [shared(null), chose('US', '+1', '800 555 1212', '+18005551212'), shared('US')],
      ],
      [
        'one choice after another',
        [chose('CA', '+1'), shared('CA'), chose('US', '+1', '800 555 1212', '+18005551212'), shared('US')],
      ],
      [
        'certain numbers of unrelated countries',
        [
          typed('+965 500 12345', 'KW', '+96550012345'),
          typed('+966 50 123 4567', 'SA', '+966501234567'),
          shared(null),
          typed('+965 500 12345', 'KW', '+96550012345'),
        ],
      ],
      ['cleared after an inferred one, it is still inferred', [canadian, cleared('CA', '+1'), shared(null)]],
      [
        'cleared, then a number without its own code',
        [
          canadian,
          cleared('CA', '+1'),
          [{ type: '416 555 0123' }, ['CA', '+1', '416 555 0123', '+14165550123']],
          shared(null),
        ],
      ],
      [
        'cleared after a choice, it is still chosen',
        [chose('CA', '+1'), shared('CA'), cleared('CA', '+1'), shared('CA')],
      ],
      [
        'digits deleted from a certain number',
        [canadian, typed('+1 416 555 012', null, null), typed('+1', null, null), typed('+', null, null)],
      ],
      [
        'with 00',
        [typed('001 416 555 0123', 'CA', '+14165550123'), typed('001 800 555 1212', null, '+18005551212')],
      ],
      [
        'in Arabic digits',
        [typed('+١ ٤١٦ ٥٥٥ ٠١٢٣', 'CA', '+14165550123'), typed('+١ ٨٠٠ ٥٥٥ ١٢١٢', null, '+18005551212')],
      ],
      ['in Persian digits, chosen', [chose('CA', '+1'), typed('۰۰۱ ۸۰۰ ۵۵۵ ۱۲۱۲', 'CA', '+18005551212')]],
      ['no number, or not a whole one', [canadian, typed('+1 000', null, null), typed('+999 1', null, null)]],
    ])('%s', async (_name, steps) => {
      const { api, flow, page } = await atNumber();
      for (const [does, [country, prefix, phone, to]] of steps) {
        if ('choose' in does) flow.setCountry(does.choose);
        else flow.setPhone(does.type);
        expect(page(), JSON.stringify(does)).toEqual({ country, prefix, phone, to });
      }
      expect(api.challenges).toEqual([]);
      const { phone, to } = page();
      if (to === null) return;
      await flow.sendCode('en');
      expect(api.challenges).toHaveLength(1);
      const sent = api.challenges[0];
      expect(recipient(sent?.phone ?? '', sent?.country as PhoneCountry)).toBe(to);
      expect(flow.getState().phone).toBe(phone);
    });

    /** Every country of every shared code, typed digit by digit, so that no half number ends the choice. */
    it('a choice outlives the typing of any number that fits it', async () => {
      const { api, flow, page } = await atNumber();
      const codes = PHONE_COUNTRIES.map(callingCode);
      const sharing = PHONE_COUNTRIES.filter(
        (one) => codes.filter((code) => code === callingCode(one)).length > 1,
      );
      expect(sharing.length).toBeGreaterThan(40);
      const against: PhoneCountry[] = [];
      for (const country of sharing) {
        const whole = recipient(exampleNumber(country), country) ?? '';
        if (!possibleCountries(whole)?.includes(country)) {
          against.push(country);
          continue;
        }
        flow.setPhone('');
        flow.setCountry(country);
        for (let end = 1; end <= whole.length; end += 1) flow.setPhone(whole.slice(0, end));
        expect(page(), country).toEqual({ country, prefix: null, phone: whole, to: whole });
        expect(flow.getState().countryFrom, country).toBe('chosen');
      }
      // The phone metadata gives these examples to the larger neighbour alone: such a number is certain, not shared.
      expect(against).toEqual(['AX', 'EH', 'IM', 'SJ', 'VA']);
      expect(api.challenges).toEqual([]);
    });

    it('typed digit by digit, an ambiguous number shows no country at any moment', async () => {
      const { flow, page } = await atNumber();
      flow.setPhone(CANADIAN);
      for (let end = 1; end <= SHARED.length; end += 1) {
        flow.setPhone(SHARED.slice(0, end));
        expect(page(), SHARED.slice(0, end)).toMatchObject({ country: null, prefix: null });
      }
    });

    it.each([
      ['inferred', null],
      ['chosen', 'CA'],
    ] as const)('back from the code it is still %s', async (from, beside) => {
      const { api, flow, page } = await atNumber();
      if (from === 'chosen') flow.setCountry('CA');
      flow.setPhone(CANADIAN);
      await flow.sendCode('en');
      flow.setCountry('US');
      flow.setPhone(SHARED);
      expect(flow.getState()).toMatchObject({ step: { kind: 'code' }, phone: CANADIAN, country: 'CA' });
      flow.back();
      expect(page()).toEqual({ country: 'CA', prefix: null, phone: CANADIAN, to: '+14165550123' });
      flow.setPhone(SHARED);
      expect(page()).toMatchObject({ country: beside, to: '+18005551212' });
      expect(api.challenges).toHaveLength(1);
    });

    it('is forgotten with the number that is left', async () => {
      const { flow, page } = await atNumber();
      flow.setCountry('CA');
      flow.back();
      expect(flow.getState()).toMatchObject({ country: 'LB', countryFrom: 'default' });
      flow.setPhone(SHARED);
      expect(page()).toMatchObject({ country: null });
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
