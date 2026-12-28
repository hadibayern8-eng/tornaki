import { normalizePhone } from '@tornaki/domain';

/**
 * The country a number without its own prefix belongs to (owner decision 70, D8). `other` has none: the number
 * is then typed in full. A number typed with + or 00 always keeps its own prefix, whatever is chosen.
 */
export const COUNTRIES = [
  { id: 'LB', prefix: '+961', example: '03 123 456' },
  { id: 'AE', prefix: '+971', example: '50 123 4567' },
  { id: 'other', prefix: null, example: '+33 6 39 98 12 34' },
] as const;

export type PhoneCountry = (typeof COUNTRIES)[number]['id'];
export const DEFAULT_COUNTRY: PhoneCountry = 'LB';

export const countryOf = (id: PhoneCountry) => COUNTRIES.find((country) => country.id === id) ?? COUNTRIES[0];

/** What the API is told: a country code, or nothing. */
export const countryCode = (id: PhoneCountry) => (id === 'other' ? undefined : id);

/** The number a code would go to, by the server's own rule; null while what is typed is no whole number. */
export function recipient(phone: string, country: PhoneCountry): string | null {
  const number = normalizePhone(phone, countryCode(country));
  return number.ok ? number.e164 : null;
}
