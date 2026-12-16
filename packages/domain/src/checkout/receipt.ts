/**
 * Retailer receipt references and tills (business flow: Cashier checkout, Platform outage at the
 * till; owner decision 41, D3 and D5; docs/decisions/0017, receipt identity).
 *
 * A receipt reference and a till are identifiers, never numbers: leading zeros and every letter,
 * digit and separator are kept. The only normalizations are the ones that cannot merge two
 * different printed references: surrounding spaces are ignored, Arabic-Indic and Extended
 * Arabic-Indic digits become 0-9 (one digit set per value), and Latin letters are compared without
 * case. Anything else (inner spaces, other symbols, other scripts) is refused, not stripped.
 */
export type IdentifierProblem = 'empty' | 'malformed' | 'too_long';

export const RECEIPT_REFERENCE_MAX = 64;
export const TILL_ID_MAX = 32;

const ALLOWED = /^[A-Z0-9][A-Z0-9/._-]*$/;

function normalizeIdentifier(
  input: string,
  max: number,
): { ok: true; value: string } | { ok: false; problem: IdentifierProblem } {
  const text = input.trim();
  if (text === '') return { ok: false, problem: 'empty' };
  let sawAscii = false;
  let sawArabic = false;
  let sawExtended = false;
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    if (code >= 0x0660 && code <= 0x0669) {
      sawArabic = true;
      out += String(code - 0x0660);
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      sawExtended = true;
      out += String(code - 0x06f0);
    } else {
      if (code >= 0x30 && code <= 0x39) sawAscii = true;
      out += char.toUpperCase();
    }
  }
  const sets = Number(sawAscii) + Number(sawArabic) + Number(sawExtended);
  if (sets > 1) return { ok: false, problem: 'malformed' };
  if (out.length > max) return { ok: false, problem: 'too_long' };
  if (!ALLOWED.test(out)) return { ok: false, problem: 'malformed' };
  return { ok: true, value: out };
}

export function normalizeReceiptReference(input: string) {
  return normalizeIdentifier(input, RECEIPT_REFERENCE_MAX);
}

export function normalizeTillId(input: string) {
  return normalizeIdentifier(input, TILL_ID_MAX);
}

/** The pilot's high-value threshold: US$25.00 in minor units (business flow, Cashier checkout). */
export const RECEIPT_THRESHOLD_USD_MINOR = 2500;

export interface OfferValue {
  kind: 'capped' | 'customer_specific';
  valueMinor: number;
  currency: 'USD' | 'LBP';
}

/**
 * Whether a purchase must record the retailer's receipt reference (decision D5):
 * - every capped offer;
 * - any other offer worth US$25 or more;
 * - every LBP-denominated offer, until the owner approves an LBP threshold. No exchange rate or
 *   currency equivalent is ever applied.
 * An ordinary purchase (no offer) may record one, but never has to.
 */
export function receiptRequired(offer: OfferValue | null): boolean {
  if (!offer) return false;
  if (offer.kind === 'capped') return true;
  if (offer.currency === 'LBP') return true;
  return offer.valueMinor >= RECEIPT_THRESHOLD_USD_MINOR;
}
