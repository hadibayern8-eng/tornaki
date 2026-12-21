import { addLocalDays, localDateOf, localTimeOf, zonedToUtc } from '../programs/zoned-time.js';

/**
 * Checkout deadlines (business flow: Cashier checkout, Customer signup and checkout, Platform
 * outage at the till; checkout rules 1, 2, 4 and 9). Server time is authoritative: a client
 * countdown only explains these. Every window is half-open: valid strictly before its end.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const CHECKOUT_LIMITS = {
  /** A purchase QR's first-scan window. */
  firstScanMs: 5 * MINUTE,
  /** A private pending claim, at most (or the program end, if earlier). */
  pendingClaimMs: 24 * HOUR,
  /** Parking an unapproved promotional sale (or the offer end, if earlier). */
  parkMs: 10 * MINUTE,
  /** A status long poll waits at most this long. */
  longPollMs: 25_000,
  /** An outage receipt claim is submitted within this time after service restoration. */
  outageSubmissionMs: 48 * HOUR,
  /** A purchase this close to an outage claim's purchase time, either way, may be the same one (R20). */
  relatedPurchaseMs: 15 * MINUTE,
  /** A post-expiry outage reward's collection period, from the reward-ready notification. */
  postExpiryCollectionDays: 7,
} as const;

export function firstScanDeadline(issuedAt: Date): Date {
  return new Date(issuedAt.getTime() + CHECKOUT_LIMITS.firstScanMs);
}

/** A window that ends at `deadline` is still open at `now`. */
export function isOpen(deadline: Date, now: Date): boolean {
  return now.getTime() < deadline.getTime();
}

/**
 * When a pending claim ends: the earlier of 24 hours from the first scan and the program end
 * (checkout rule 2). With several programs on one purchase each keeps its own end: the claim stays
 * open until the latest of them, and a program whose end has passed is not credited by a claim
 * completed after it (docs/decisions/0017, multi-program deadlines). With no program (an offer
 * only), the 24 hours apply.
 */
export function pendingClaimDeadline(firstScanAt: Date, programEnds: readonly Date[]): Date {
  const cap = firstScanAt.getTime() + CHECKOUT_LIMITS.pendingClaimMs;
  if (programEnds.length === 0) return new Date(cap);
  const latest = Math.max(...programEnds.map((end) => end.getTime()));
  return new Date(Math.min(cap, latest));
}

/** When a parked, unapproved sale ends: ten minutes, or the offer's end if earlier. */
export function parkDeadline(parkedAt: Date, offerEndsAt: Date | null): Date {
  const cap = parkedAt.getTime() + CHECKOUT_LIMITS.parkMs;
  return new Date(offerEndsAt ? Math.min(cap, offerEndsAt.getTime()) : cap);
}

/** The last instant (exclusive) to submit an outage receipt claim: 48 hours after restoration. */
export function outageSubmissionDeadline(restoredAt: Date): Date {
  return new Date(restoredAt.getTime() + CHECKOUT_LIMITS.outageSubmissionMs);
}

/**
 * A post-expiry outage reward's individual collection deadline: the same local wall-clock time
 * seven calendar days after the confirmed reward-ready notification, in the program's zone (a DST
 * change in between does not shorten it). Seconds are carried over, so it is never early.
 */
export function postExpiryCollectionDeadline(notifiedAt: Date, zone: string): Date {
  const date = addLocalDays(localDateOf(notifiedAt, zone), CHECKOUT_LIMITS.postExpiryCollectionDays);
  const minute = zonedToUtc(date, localTimeOf(notifiedAt, zone), zone);
  return new Date(minute.getTime() + (notifiedAt.getTime() % 60_000));
}
