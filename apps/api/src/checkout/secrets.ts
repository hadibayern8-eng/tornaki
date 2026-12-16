import { createHash, randomBytes, randomInt } from 'node:crypto';
import { pendingTokenShape, qrTokenShape } from '@tornaki/contracts';

/**
 * Checkout bearer secrets (docs/decisions/0017, QR and pending-claim security). Both are 32 bytes
 * from the operating system's secure random source, unrelated to any operation key, and stored
 * only as SHA-256 digests. A plaintext token exists in exactly two places: the response that
 * issued it, and the device that holds it. It is never written to an audit event, an idempotency
 * record, an outbox payload, a log line or a URL path or query: claim links carry it in the URL
 * fragment, which browsers never send to a server or in a Referer.
 */
export function newQrToken(): string {
  return `tq_${randomBytes(32).toString('base64url')}`;
}

export function newPendingToken(): string {
  return `tp_${randomBytes(32).toString('base64url')}`;
}

export function tokenDigest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const isQrToken = (value: string) => qrTokenShape.test(value);
export const isPendingToken = (value: string) => pendingTokenShape.test(value);

/** Crockford-like alphabet without I, O, 0 and 1, so a reference read aloud is unambiguous. */
const REFERENCE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A short sale reference the cashier reads or types to resume a sale (unique per retailer). */
export function newSaleReference(): string {
  let out = '';
  for (let index = 0; index < 8; index += 1) out += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  return out;
}

/**
 * The shopper's claim link: the web claim page with the token in the fragment. The page exchanges
 * the token for a pending claim and removes the fragment from the address bar and history.
 */
export function claimUrl(webBase: string, token: string): string {
  return `${webBase.replace(/\/$/, '')}/c/#t=${token}`;
}
