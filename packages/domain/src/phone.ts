import { parsePhoneNumberWithError, type CountryCode } from 'libphonenumber-js';

/**
 * Phone number normalization. Verified numbers are unique among active identities
 * (business flow answers 2 and 3), so two spellings of one number must normalize to the
 * same E.164 string, or the uniqueness constraint could be bypassed.
 * See docs/decisions/0005-identity-sessions-and-phone-verification.md.
 */

export type PhoneNormalization = { ok: true; e164: string } | { ok: false; reason: 'invalid_phone' };

const MAX_INPUT_LENGTH = 40;

/** Bidirectional control marks that Arabic keyboards and copy-paste can insert. */
const BIDI_MARKS = /[‎‏‪-‮⁦-⁩؜]/g;

/** Map Arabic-Indic (U+0660–0669) and Extended Arabic-Indic (U+06F0–06F9) digits to ASCII. */
export function toAsciiDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/** What was typed or pasted with ASCII digits, no marks, and + for a leading 00; null for what no number is. */
export function readablePhone(input: string): string | null {
  if (typeof input !== 'string' || input.length === 0 || input.length > MAX_INPUT_LENGTH) return null;
  const value = toAsciiDigits(input.normalize('NFKC')).replace(BIDI_MARKS, '').trim();
  if (!/^[+0-9\s().\-/]+$/.test(value)) return null;
  return value.startsWith('00') ? `+${value.slice(2)}` : value;
}

/**
 * Normalize a phone number to E.164. Accepts international form ("+961 3 123 456",
 * "00961 3 123456") or national form with a default country ("03 123 456", "LB").
 * Letters, extensions and anything libphonenumber cannot validate are rejected.
 */
export function normalizePhone(input: string, defaultCountry?: string): PhoneNormalization {
  const value = readablePhone(input);
  if (value === null) return { ok: false, reason: 'invalid_phone' };
  if (!value.startsWith('+') && !defaultCountry) return { ok: false, reason: 'invalid_phone' };
  const country =
    defaultCountry && /^[A-Z]{2}$/.test(defaultCountry) ? (defaultCountry as CountryCode) : undefined;
  if (!value.startsWith('+') && !country) return { ok: false, reason: 'invalid_phone' };

  try {
    const parsed = parsePhoneNumberWithError(value, country);
    if (!parsed.isValid() || parsed.ext) return { ok: false, reason: 'invalid_phone' };
    return { ok: true, e164: parsed.number };
  } catch {
    return { ok: false, reason: 'invalid_phone' };
  }
}

/** For display and audit records: keep "+" with the first three digits and the last two only. */
export function maskPhone(e164: string): string {
  if (!/^\+[0-9]{7,15}$/.test(e164)) return '***';
  return `${e164.slice(0, 4)}${'•'.repeat(Math.max(e164.length - 6, 3))}${e164.slice(-2)}`;
}

/**
 * Whether a text is what `maskPhone` writes for a stored number, and nothing else (owner decision 73A): "+", three
 * digits, one "•" for each digit left out and never fewer than three, the last two digits; or its *** when there was
 * nothing to mask. For whoever shows a mask that came from elsewhere, so that no other text is shown for one.
 */
export function isMaskedPhone(value: unknown): value is string {
  return typeof value === 'string' && /^(?:\+[1-9][0-9]{2}•{3,10}[0-9]{2}|\*{3})$/.test(value);
}
