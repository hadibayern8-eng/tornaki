/**
 * The mobile-web claim's private state (docs/decisions/0017, QR and pending-claim tokens). Pure
 * except for the storage it is given, so it runs in unit tests.
 *
 * - The purchase QR token arrives in the URL fragment (`#t=…`), which no server or Referer ever
 *   sees. The page reads it once and removes it from the address bar and history.
 * - The private pending-claim token that the first scan returns is kept in this browser's
 *   storage, with its deadline, so the shopper can sign in or sign up and come back without
 *   rescanning. It is removed when the claim completes, expires or is refused for good.
 * - One operation key per claim attempt (per account, pending claim and choice), kept with the token,
 *   so a retry after a lost response, even after a reload, repeats the same operation.
 * - Scanning needs no account; claiming does. From the moment a claim is sent until its outcome is
 *   known, it is stored as `unresolved`: only that account can send it again, unchanged, and no other
 *   choice or account can claim the purchase from this browser (owner decision 45, P04-14).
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
  /** Operation keys by choice ('' for the automatic selection), for `account` only. */
  operations: Record<string, string>;
  /** The user ID of the last account that tried to claim. */
  account?: string;
  /** The claim that was sent and has no definite answer yet. */
  unresolved?: ClaimOperation;
}

/** One claim as it is sent: the chosen programs, or null for the automatic selection. */
export interface ClaimOperation {
  key: string;
  programIds: string[] | null;
}

function isOperation(value: unknown): value is ClaimOperation {
  const { key, programIds } = (value ?? {}) as Partial<ClaimOperation>;
  return (
    typeof key === 'string' &&
    (programIds === null ||
      (Array.isArray(programIds) && programIds.every((program) => typeof program === 'string')))
  );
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
    pendingToken: value.pendingToken,
    expiresAt: value.expiresAt,
    operations: typeof value.operations === 'object' && value.operations ? value.operations : {},
    ...(typeof value.account === 'string' ? { account: value.account } : {}),
    // Without its account, an unresolved claim could be sent by the wrong one.
    ...(typeof value.account === 'string' && isOperation(value.unresolved)
      ? { unresolved: value.unresolved }
      : {}),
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

/** Whether another account sent a claim for this purchase whose outcome is still unknown. */
export function heldByOther(claim: PendingClaim | null, account: string | null): boolean {
  return claim?.unresolved !== undefined && claim.account !== account;
}

/**
 * Start sending a claim, stored before it is sent: the unresolved one if there is one, else this
 * choice, with its stored key (a retry repeats the same operation) or a new one. Null when the
 * unresolved claim is another account's.
 */
export function beginClaim(
  storage: StorageLike,
  claim: PendingClaim,
  account: string,
  choice: readonly string[] | null,
  newKey: () => string,
): { claim: PendingClaim; operation: ClaimOperation } | null {
  if (heldByOther(claim, account)) return null;
  if (claim.unresolved) return { claim, operation: claim.unresolved };
  // Keys belong to an account: another one starts its own operations.
  const operations = claim.account === account ? claim.operations : {};
  const slot = choice ? [...choice].sort().join(',') : '';
  const operation = { key: operations[slot] ?? newKey(), programIds: choice ? [...choice] : null };
  const next: PendingClaim = {
    ...claim,
    account,
    operations: { ...operations, [slot]: operation.key },
    unresolved: operation,
  };
  savePending(storage, next);
  return { claim: next, operation };
}

/** The claim was judged, or never reached the API: nothing is unknown, and any choice is free again. */
export function releaseClaim(storage: StorageLike, claim: PendingClaim): PendingClaim {
  const next = { ...claim };
  delete next.unresolved;
  savePending(storage, next);
  return next;
}

/**
 * Whether an answer really carries a claim's receipt. An empty, cut-off or unexpected one proves
 * nothing, so the pending claim is kept.
 */
export function isClaimReceipt(value: unknown): boolean {
  const receipt = (value ?? {}) as Record<string, unknown>;
  const offer = receipt.offer as { title?: unknown; valueMinor?: unknown; currency?: unknown } | null;
  return (
    typeof receipt.transactionId === 'string' &&
    typeof receipt.reference === 'string' &&
    typeof (receipt.shop as { name?: unknown } | null | undefined)?.name === 'string' &&
    (receipt.kind === 'ordinary' || receipt.kind === 'promotional') &&
    (offer === null ||
      (typeof offer?.title === 'string' &&
        typeof offer.valueMinor === 'number' &&
        typeof offer.currency === 'string')) &&
    Array.isArray(receipt.credits) &&
    receipt.credits.every(
      (credit: { programId?: unknown; name?: unknown; quantity?: unknown } | null) =>
        typeof credit?.programId === 'string' &&
        typeof credit.name === 'string' &&
        typeof credit.quantity === 'number',
    )
  );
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
