import {
  AsYouType,
  getCountries,
  getCountryCallingCode,
  getExampleNumber,
  Metadata,
  parsePhoneNumberWithError,
  type CountryCode,
  type PhoneNumber,
} from 'libphonenumber-js';
import examples from 'libphonenumber-js/mobile/examples';
import { normalizePhone, readablePhone } from './phone.js';

/**
 * The countries and territories a phone number can belong to (owner decision 71A), read from the metadata that
 * also normalizes the number (phone.ts). Nothing here is a table of our own. Separate from the package's main
 * entry, because only the app's sign-in needs it.
 */
export type PhoneCountry = CountryCode;

/** Every country and territory of the metadata. */
export const PHONE_COUNTRIES: readonly PhoneCountry[] = getCountries();

/** With its plus sign: "+961". */
export const callingCode = (country: PhoneCountry): string => `+${getCountryCallingCode(country)}`;

const sharing = new Map<string, PhoneCountry[]>();
for (const country of PHONE_COUNTRIES) {
  const code = getCountryCallingCode(country);
  sharing.set(code, [...(sharing.get(code) ?? []), country]);
}

/** The number without its calling code, as it is written after one: "50 123 4567". */
const afterCode = (number: PhoneNumber): string =>
  number
    .formatInternational()
    .slice(number.countryCallingCode.length + 1)
    .trim();

/** A mobile number of the country, as it is typed after its calling code. */
export function exampleNumber(country: PhoneCountry): string {
  const number = getExampleNumber(country, examples);
  return number ? afterCode(number) : '';
}

/** What the package reads from its metadata and does not declare (1.13.18). */
interface PlanTypes {
  types(): unknown;
  type(name: string): { pattern(): string | undefined } | undefined;
}
const TYPES = [
  'FIXED_LINE',
  'MOBILE',
  'TOLL_FREE',
  'PREMIUM_RATE',
  'PERSONAL_NUMBER',
  'VOICEMAIL',
  'UAN',
  'PAGER',
  'VOIP',
  'SHARED_COST',
];

/**
 * Which of the countries that share a calling code have this number in their plan. The package itself names one
 * country for every number, the largest where several fit, which would be a guess: +61 412 345 678 may be
 * Australian or from Christmas Island.
 */
function holders(number: PhoneNumber, countries: readonly PhoneCountry[]): PhoneCountry[] {
  const metadata = new Metadata();
  const byFirstDigits: PhoneCountry[] = [];
  const byPlan: PhoneCountry[] = [];
  for (const country of countries) {
    metadata.selectNumberingPlan(country);
    const plan = metadata.numberingPlan;
    if (!plan) continue;
    const firstDigits = plan.leadingDigits();
    if (firstDigits) {
      if (new RegExp(`^(?:${firstDigits})`).test(number.nationalNumber)) byFirstDigits.push(country);
      continue;
    }
    const { nationalNumber } = number;
    const typed = plan as unknown as PlanTypes;
    const fits = TYPES.some((type) => {
      const pattern = typed.type(type)?.pattern();
      return pattern !== undefined && new RegExp(`^(?:${pattern})$`).test(nationalNumber);
    });
    if (fits) byPlan.push(country);
  }
  // First digits kept for one country decide before the wider plan of its neighbour.
  return byFirstDigits.length > 0 ? byFirstDigits : byPlan;
}

function parsed(value: string): PhoneNumber | null {
  try {
    const number = parsePhoneNumberWithError(value);
    return number.isValid() ? number : null;
  } catch {
    return null;
  }
}

/**
 * The countries a number typed with its own calling code (+ or 00) can belong to, or null for one without. Exactly
 * one means that it is certain; none, that the code is not complete or belongs to no country.
 */
export function possibleCountries(input: string): readonly PhoneCountry[] | null {
  const value = readablePhone(input);
  if (!value?.startsWith('+')) return null;
  const typing = new AsYouType();
  typing.input(value);
  const countries = sharing.get(typing.getCallingCode() ?? '') ?? [];
  if (countries.length < 2) return countries;
  const number = parsed(value);
  const found = number ? holders(number, countries) : [];
  return found.length > 0 ? found : countries;
}

/**
 * A number typed with its own calling code, as it is typed after the code of `country`. Within one calling code it
 * stays the same number. One that is typed without a code comes back as it is.
 */
export function withoutCallingCode(input: string, country: PhoneCountry): string {
  const value = readablePhone(input);
  if (!value?.startsWith('+')) return input;
  const number = parsed(value);
  if (!number) {
    const typing = new AsYouType();
    typing.input(value);
    const digits = value.slice(1).trimStart();
    const code = typing.getCallingCode() ?? '';
    return digits.startsWith(code) ? digits.slice(code.length).trimStart() : digits;
  }
  if (number.countryCallingCode !== getCountryCallingCode(country)) return afterCode(number);
  const same = (text: string) => {
    const read = normalizePhone(text, country);
    return read.ok && read.e164 === number.number;
  };
  return [afterCode(number), number.formatNational(), number.nationalNumber].find(same) ?? input;
}
