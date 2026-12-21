/**
 * The mobile-web claim's private state (docs/decisions/0017, QR and pending-claim tokens): what is
 * stored and what it means. Only `ClaimStore` (`claim-store.ts`) writes it.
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
  /** When its first scan was sent (ms): of two purchases, the one scanned last is kept. */
  scannedAt?: number;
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

/** The stored claim. Removes one that expired or cannot be read, so only `ClaimStore` calls it. */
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
    ...(typeof value.scannedAt === 'number' ? { scannedAt: value.scannedAt } : {}),
  };
}

export function savePending(storage: StorageLike, claim: PendingClaim): void {
  storage.setItem(PENDING_KEY, JSON.stringify(claim));
}

/** Whether another account sent a claim for this purchase whose outcome is still unknown. */
export function heldByOther(claim: PendingClaim | null, account: string | null): boolean {
  return claim?.unresolved !== undefined && claim.account !== account;
}

/** The same claim of the same purchase, whichever tab shows it. */
export function sameOperation(one: PendingClaim | null, other: PendingClaim | null): boolean {
  return (
    one !== null &&
    other !== null &&
    one.pendingToken === other.pendingToken &&
    one.unresolved?.key === other.unresolved?.key
  );
}

/**
 * Whether the shopper must be warned before another purchase code is used (owner decision 47, P04-21):
 * the stored purchase has a claim whose outcome is unknown, and it is not exactly the one they already
 * agreed to replace. A code does not say which purchase it is for until it is used, so the same purchase
 * scanned again is warned about too.
 */
export function mustWarn(stored: PendingClaim | null, agreed: PendingClaim | null): stored is PendingClaim {
  return stored?.unresolved !== undefined && !sameOperation(stored, agreed);
}

/** Whether a scan's answer can be kept: its private token and the deadline of its claim. */
export function isScanAnswer(value: unknown): boolean {
  const { pendingToken, claim } = (value ?? {}) as {
    pendingToken?: unknown;
    claim?: { expiresAt?: unknown };
  };
  return (
    typeof pendingToken === 'string' &&
    PENDING_TOKEN.test(pendingToken) &&
    typeof claim?.expiresAt === 'string' &&
    !Number.isNaN(Date.parse(claim.expiresAt))
  );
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
