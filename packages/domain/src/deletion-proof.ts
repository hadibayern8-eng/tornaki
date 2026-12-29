/**
 * When a proof of identity for a deletion request counts (owner decision 75, D3; docs/decisions/0005, section 11).
 * Pure: the caller holds the locks and the clock is the server's.
 */
export const DELETION_PROOF_MS = 10 * 60 * 1000;
/** How far a provider's clock may be ahead of this one. */
const AHEAD_MS = 30 * 1000;

/** What a session keeps: when its standing proof was given, and the newest authentication it ever accepted. */
export interface ProofRecord {
  provedAt: Date | null;
  latest: Date | null;
}

export const proofStands = (provedAt: Date | null, now: Date): provedAt is Date =>
  provedAt !== null && now.getTime() - provedAt.getTime() <= DELETION_PROOF_MS;

export const provedUntil = (provedAt: Date): Date => new Date(provedAt.getTime() + DELETION_PROOF_MS);

/**
 * What an authentication at `at`, already verified, changes:
 * - `refused`: it is too old, from the future, or without a time. So is one that is no newer than the newest this
 *   session accepted, when no proof stands: that proof was used or has ended, and cannot be had back.
 * - `standing`: the same, while a proof stands. The proof stays exactly as it is: repeating a confirmation never
 *   extends it, and an older one that arrives late never replaces it.
 * - otherwise the new record. The time counts from the authentication, not from when it was presented.
 */
export function judgeProof(
  held: ProofRecord,
  at: Date,
  now: Date,
): 'refused' | 'standing' | { provedAt: Date; latest: Date } {
  const age = now.getTime() - at.getTime();
  if (Number.isNaN(age) || age > DELETION_PROOF_MS || age < -AHEAD_MS) return 'refused';
  if (held.latest && at.getTime() <= held.latest.getTime())
    return proofStands(held.provedAt, now) ? 'standing' : 'refused';
  return { provedAt: age < 0 ? now : at, latest: at };
}
