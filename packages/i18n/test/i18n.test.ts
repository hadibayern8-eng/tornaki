import { describe, expect, it } from 'vitest';
import {
  CATALOGS,
  LOCALES,
  countForm,
  direction,
  errorMessage,
  isolateLtr,
  isolateName,
  joinWords,
  pluralForm,
  t,
  timeZoneText,
  toAsciiDigits,
} from '../src/index.js';
import { signInMethodsAr } from '../src/sign-in-methods.js';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe('a time zone in a sentence', () => {
  it('stays in one piece, left to right inside Arabic', () => {
    expect(timeZoneText('en', 'Asia/Beirut')).toBe('Asia/\u2060Beirut');
    expect(timeZoneText('ar', 'Asia/Beirut')).toBe('\u2066Asia/\u2060Beirut\u2069');
    expect(timeZoneText('ar', 'America/Port-au-Prince')).toBe(
      '\u2066America/\u2060Port-\u2060au-\u2060Prince\u2069',
    );
    expect(timeZoneText('en', 'UTC')).toBe('UTC');
  });

  it('a longer one may break after a slash only, which stays with the name before it', () => {
    expect(timeZoneText('ar', 'America/Argentina/ComodRivadavia')).toBe(
      '\u2066America/\u200eArgentina/\u200eComodRivadavia\u2069',
    );
  });

  it.each(['en', 'ar'] as const)('changes no letter of any zone: %s', (locale) => {
    for (const zone of Intl.supportedValuesOf('timeZone')) {
      const shown = timeZoneText(locale, zone);
      expect(shown.replace(/[\u2060\u200e\u2066\u2069]/g, '')).toBe(zone);
      // No part that must hold together is too long for a small screen with larger text.
      for (const part of shown.split('\u200e')) expect(part.length).toBeLessThanOrEqual(30);
    }
  });
});

describe('a name of the other script', () => {
  it('is isolated, so that the number after it stays with its own words', () => {
    expect(isolateName('ar', 'Cedar Cup')).toBe('\u2068Cedar Cup\u2069');
    expect(isolateName('en', 'مقهى الأرز')).toBe('\u2068مقهى الأرز\u2069');
  });
  it('is left alone in its own language, and so are digits', () => {
    expect(isolateName('en', 'Cedar Cup')).toBe('Cedar Cup');
    expect(isolateName('ar', 'مقهى 14')).toBe('مقهى 14');
  });
});

describe('words that follow a number', () => {
  it('have a form of their own for two, and otherwise that of the count', () => {
    for (const locale of ['en', 'ar'] as const)
      for (let count = 0; count <= 210; count += 1)
        expect(pluralForm(locale, count)).toBe(count === 2 ? 'two' : countForm(locale, count));
  });
  it('are joined as each language does', () => {
    expect(['a', 'b', 'c'].map((_, n, all) => joinWords('en', all.slice(0, n + 1)))).toEqual([
      'a',
      'a and b',
      'a, b and c',
    ]);
    expect(joinWords('ar', ['ا', 'ب', 'ت'])).toBe('ا وب وت');
  });
});

describe('locale catalogs', () => {
  it('ship English and Arabic only (French is deferred)', () => {
    expect(LOCALES).toEqual(['en', 'ar']);
  });

  it('have the same keys and the same placeholders in both languages, with no empty text', () => {
    const keys = Object.keys(CATALOGS.en).sort();
    expect(Object.keys(CATALOGS.ar).sort()).toEqual(keys);
    for (const key of keys) {
      const english = CATALOGS.en[key as keyof typeof CATALOGS.en];
      const arabic = CATALOGS.ar[key as keyof typeof CATALOGS.ar];
      expect(english.trim(), key).not.toBe('');
      expect(arabic.trim(), key).not.toBe('');
      expect(placeholders(arabic), key).toEqual(placeholders(english));
    }
  });

  it('write the Arabic catalog in Arabic, except language switches and Latin-script product names', () => {
    const latin = new Set([
      'signIn.language',
      'nav.language',
      'plan.basic',
      'plan.growth',
      'plan.platinum',
      'footer.rights',
      // The logo's accessible name stays in Latin script; an Arabic-script form needs owner approval.
      'brand.name',
    ]);
    for (const [key, text] of Object.entries(CATALOGS.ar)) {
      if (latin.has(key)) continue;
      expect(/[؀-ۿ]/.test(text), key).toBe(true);
    }
  });

  it('set the document direction per locale', () => {
    expect(direction('en')).toBe('ltr');
    expect(direction('ar')).toBe('rtl');
  });

  it('fill placeholders and keep a number in left-to-right order inside Arabic', () => {
    const phone = isolateLtr('+1 202•••••01');
    const text = t('ar', 'signIn.code.label', { phone });
    expect(text).toContain('⁦+1 202•••••01⁩');
    expect(t('en', 'error.invalid_code', { attempts: 3 })).toBe('That code is not right. Attempts left: 3.');
  });

  it('map API error codes to messages, with a generic fallback', () => {
    expect(errorMessage('ar', 'phone_in_use')).toBe(CATALOGS.ar['error.phone_in_use']);
    expect(errorMessage('en', 'something_new')).toBe(CATALOGS.en['error.generic']);
    expect(errorMessage('en', undefined)).toBe(CATALOGS.en['error.generic']);
  });

  it('explain refused shift-start replays specifically, in both languages (decision 38)', () => {
    for (const locale of LOCALES) {
      for (const code of ['shift_superseded', 'idempotency_key_reused']) {
        expect(errorMessage(locale, code)).not.toBe(CATALOGS[locale]['error.generic']);
      }
    }
    expect(errorMessage('en', 'shift_superseded')).toBe(
      'This shop selection is no longer current. Select your shop again.',
    );
  });

  it('accept Arabic-Indic digits in codes', () => {
    expect(toAsciiDigits('١٢٣٤٥٦')).toBe('123456');
    expect(toAsciiDigits('۱۲۳۴۵۶')).toBe('123456');
  });
});

describe('the form of a counted word', () => {
  it('is the one Unicode gives, with none and two under the general form', () => {
    for (const locale of LOCALES) {
      const rules = new Intl.PluralRules(locale);
      for (const count of [0, 1, 2, 3, 5, 10, 11, 25, 99, 100, 101, 102, 103, 110, 111, 1000, 100_000]) {
        const form = rules.select(count);
        expect([locale, count, countForm(locale, count)]).toEqual([
          locale,
          count,
          form === 'zero' || form === 'two' ? 'other' : form,
        ]);
      }
    }
  });
});

describe('the words for changing sign-in methods (decision 78)', () => {
  // The first letter decides the direction of the whole text: one that began with "Google" ran left to right.
  it.each(Object.entries(signInMethodsAr))('%s begins in Arabic', (_key, text) => {
    expect(text.match(/[\p{L}{]/u)?.[0]).toMatch(/\p{Script=Arabic}/u);
  });
});
