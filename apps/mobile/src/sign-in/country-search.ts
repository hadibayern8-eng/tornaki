import { callingCode, PHONE_COUNTRIES, type PhoneCountry } from '@tornaki/domain/phone-countries';
import { toAsciiDigits, type Locale } from '@tornaki/i18n';
import { COUNTRY_NAMES, OTHER_COUNTRY_NAMES } from '@tornaki/i18n/country-names';

/** The list of countries and its search (owner decision 71A, D1 and D3), free of React Native. */
export const countryName = (locale: Locale, country: PhoneCountry): string => COUNTRY_NAMES[locale][country];

const known: ReadonlySet<string> = new Set(PHONE_COUNTRIES);
const isCountry = (code: string): code is PhoneCountry => known.has(code);

/** All countries, in the alphabetical order of the language: that of its list of names. */
export const countriesIn = (locale: Locale): readonly PhoneCountry[] =>
  Object.keys(COUNTRY_NAMES[locale]).filter(isCountry);

/**
 * Text as it is compared: without capitals, accents, vowel marks and punctuation, and with one form for the
 * letters that Arabic writers use for each other.
 */
export function comparable(text: string): string {
  return toAsciiDigits(text)
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}ـ]/gu, '')
    .toLowerCase()
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ٱ/g, 'ا')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Each country's names in both languages, so that either finds it whatever the app speaks. */
const names = new Map(
  PHONE_COUNTRIES.map((country) => [
    country,
    [COUNTRY_NAMES.en[country], COUNTRY_NAMES.ar[country], ...(OTHER_COUNTRY_NAMES[country] ?? [])].map(
      comparable,
    ),
  ]),
);

/** How well a country answers: 0 best, null not at all. */
function rank(country: PhoneCountry, query: string): number | null {
  const all = names.get(country) ?? [];
  if (country.toLowerCase() === query || all.includes(query)) return 0;
  if (all.some((name) => name.startsWith(query))) return 1;
  // At the start of a later word; Arabic writes "the" as part of its word.
  if (all.some((name) => name.includes(` ${query}`) || ` ${name}`.includes(` ال${query}`))) return 2;
  return query.length > 2 && all.some((name) => name.includes(query)) ? 3 : null;
}

/**
 * The countries that a name, an ISO code or a calling code finds, with or without + or 00; all of them for an
 * empty search. The best answers come first, each group in alphabetical order.
 */
export function searchCountries(locale: Locale, typed: string): readonly PhoneCountry[] {
  const all = countriesIn(locale);
  const query = comparable(typed);
  const digits = query.replace(/ /g, '');
  if (/^\d+$/.test(digits)) {
    const code = `+${digits.replace(/^00/, '')}`;
    const found = all.filter((country) => callingCode(country).startsWith(code));
    return [
      ...found.filter((country) => callingCode(country) === code),
      ...found.filter((country) => callingCode(country) !== code),
    ];
  }
  // Only signs so far, such as the + of a code.
  if (query === '') return all;
  const ranked = all.map((country) => ({ country, at: rank(country, query) }));
  return [0, 1, 2, 3].flatMap((at) => ranked.filter((one) => one.at === at).map((one) => one.country));
}
