/**
 * The mobile-web claim's private state (docs/decisions/0017, QR and pending-claim tokens). Pure
 * except for the storage it is given, so it runs in unit tests.
 *
 * - The purchase QR token arrives in the URL fragment (`#t=…`), which no server or Referer ever
 *   sees. The page reads it once and removes it from the address bar and history.
 * - The private pending-claim token that the first scan returns is kept in this browser's
 *   storage, with its deadline, so the shopper can sign in or sign up and come back without
 *   rescanning. It is removed when the claim completes, expires or is refused for good.
 * - One operation key per claim attempt (per pending claim and choice), kept with the token, so
 *   a retry after a lost response, even after a reload, repeats the same operation.
 */
export const QR_TOKEN = /^tq_[A-Za-z0-9_-]{43}$/;
export const PENDING_TOKEN = /^tp_[A-Za-z0-9_-]{43}$/;
export const PENDING_KEY = 'tornaki.claim.pending.v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PendingClaim {
  pendingToken: string;
  expiresAt: string;
  /** Operation keys by choice ('' for the automatic selection). */
  operations: Record<string, string>;
}

/** The QR token in a fragment like `#t=tq_…`, or null. Anything else is ignored. */
export function qrTokenFromHash(hash: string): string | null {
  const match = /^#t=([^&]+)$/.exec(hash);
  const token = match?.[1] ?? null;
  return token && QR_TOKEN.test(token) ? token : null;
}

export function readPending(storage: StorageLike, now: Date): PendingClaim | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(PENDING_KEY) ?? 'null');
  } catch {
    parsed = null;
  }
  const value = parsed as PendingClaim | null;
  if (
    !value ||
    typeof value.pendingToken !== 'string' ||
    !PENDING_TOKEN.test(value.pendingToken) ||
    typeof value.expiresAt !== 'string' ||
    Number.isNaN(Date.parse(value.expiresAt))
  ) {
    if (parsed !== null) storage.removeItem(PENDING_KEY);
    return null;
  }
  if (Date.parse(value.expiresAt) <= now.getTime()) {
    storage.removeItem(PENDING_KEY);
    return null;
  }
  return {
    ...value,
    operations: typeof value.operations === 'object' && value.operations ? value.operations : {},
  };
}

export function savePending(storage: StorageLike, claim: PendingClaim): void {
  storage.setItem(PENDING_KEY, JSON.stringify(claim));
}

export function clearPending(storage: StorageLike): void {
  storage.removeItem(PENDING_KEY);
}

/** Remember a pending claim; a different token replaces the old one and its operation keys. */
export function rememberPending(
  storage: StorageLike,
  current: PendingClaim | null,
  pendingToken: string,
  expiresAt: string,
): PendingClaim {
  const claim =
    current && current.pendingToken === pendingToken
      ? { ...current, expiresAt }
      : { pendingToken, expiresAt, operations: {} };
  savePending(storage, claim);
  return claim;
}

/**
 * The operation key for claiming with this choice: the stored one (a retry repeats the same
 * operation) or a new one, stored before it is sent.
 */
export function operationFor(
  storage: StorageLike,
  claim: PendingClaim,
  choice: readonly string[] | null,
  newKey: () => string,
): { claim: PendingClaim; key: string } {
  const slot = choice ? [...choice].sort().join(',') : '';
  const existing = claim.operations[slot];
  if (existing) return { claim, key: existing };
  const key = newKey();
  const next = { ...claim, operations: { ...claim.operations, [slot]: key } };
  savePending(storage, next);
  return { claim: next, key };
}

/** A web operation key: `web-` and a random UUID (the server's key format). */
export function newWebKey(cryptoLike: { randomUUID?: () => string } | undefined = globalThis.crypto): string {
  if (typeof cryptoLike?.randomUUID === 'function') return `web-${cryptoLike.randomUUID()}`;
  return `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

/** Codes after which the pending claim can never complete: it is removed. */
export const TERMINAL_CODES = new Set([
  'claim_expired',
  'claim_not_found',
  'sale_voided',
  'already_processed',
]);
