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

/** The example of the approved drawing for Lebanon; elsewhere the one of the phone metadata. */
export const exampleFor = (country: PhoneCountry) =>
  country === DEFAULT_COUNTRY ? '03 123 456' : exampleNumber(country);

/** The country chosen after this was typed: the number's own if that is certain, else the one before. */
export function countryWith(phone: string, chosen: PhoneCountry): PhoneCountry {
  const own = possibleCountries(phone);
  return own?.length === 1 && own[0] ? own[0] : chosen;
}

/**
 * What the field shows before the number. No prefix beside a number that has its own, and no country while that
 * number does not settle it: a prefix not yet complete, or one that several countries share.
 */
export function shownBefore(phone: string, chosen: PhoneCountry) {
  const own = possibleCountries(phone);
  if (own === null) return { country: chosen, prefix: callingCode(chosen) };
  return { country: own.includes(chosen) ? chosen : null, prefix: null };
}

/** The number typed, for the country chosen now: another prefix in it gives way to the chosen one. */
export const behindCode = (phone: string, country: PhoneCountry) => withoutCallingCode(phone, country);

/** The number a code would go to, by the server's own rule; null while what is typed is no whole number. */
export function recipient(phone: string, country: PhoneCountry): string | null {
  const number = normalizePhone(phone, country);
  return number.ok ? number.e164 : null;
}
