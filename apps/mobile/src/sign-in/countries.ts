import { normalizePhone } from '@tornaki/domain';
import {
  callingCode,
  exampleNumber,
  possibleCountries,
  withoutCallingCode,
  type PhoneCountry,
} from '@tornaki/domain/phone-countries';

export type { PhoneCountry } from '@tornaki/domain/phone-countries';

/**
 * The country a number without its own prefix belongs to (owner decisions 70, D8, and 71A, D1 to D3). A number
 * typed with + or 00 always keeps its own prefix, whatever is chosen. The country says nothing else about a
 * person: not their nationality, market, time zone or language. It is not kept.
 */
export const DEFAULT_COUNTRY: PhoneCountry = 'LB';

/**
 * Who put the country there (owner decision 71C, C3-05): nobody yet, the customer in the list, or the last number
 * that only one country can own. Only the customer's own choice is shown beside a number that several could own.
 */
export type CountryOrigin = 'default' | 'chosen' | 'inferred';

/** The example of the approved drawing for Lebanon; elsewhere the one of the phone metadata. */
export const exampleFor = (country: PhoneCountry) =>
  country === DEFAULT_COUNTRY ? '03 123 456' : exampleNumber(country);

/**
 * The country after this was typed: the number's own if that is certain, else the one before. A choice that the
 * number confirms stays a choice; one that it contradicts is over.
 */
export function countryWith(phone: string, country: PhoneCountry, countryFrom: CountryOrigin) {
  const own = possibleCountries(phone);
  const certain = own?.length === 1 ? own[0] : undefined;
  if (!certain || (certain === country && countryFrom === 'chosen')) return { country, countryFrom };
  return { country: certain, countryFrom: 'inferred' as const };
}

/**
 * What the field shows before the number. No prefix beside a number that has its own, and no country while that
 * number does not settle it: a prefix not yet complete, or one that several countries share, unless the customer
 * chose one of them.
 */
export function shownBefore(phone: string, country: PhoneCountry, countryFrom: CountryOrigin) {
  const own = possibleCountries(phone);
  if (own === null) return { country, prefix: callingCode(country) };
  const settled = own.length === 1 || countryFrom === 'chosen';
  return { country: settled && own.includes(country) ? country : null, prefix: null };
}

/** The number typed, for the country chosen now: another prefix in it gives way to the chosen one. */
export const behindCode = (phone: string, country: PhoneCountry) => withoutCallingCode(phone, country);

/** The number a code would go to, by the server's own rule; null while what is typed is no whole number. */
export function recipient(phone: string, country: PhoneCountry): string | null {
  const number = normalizePhone(phone, country);
  return number.ok ? number.e164 : null;
}
