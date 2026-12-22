/**
 * Reward collection rules (business flow: Completion, collection, and history; owner decision 51,
 * D7 and D8; docs/decisions/0021, section 5). Server time is authoritative and every window is
 * half-open: valid strictly before its end. Nothing here depends on a worker having run.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const REWARD_LIMITS = {
  /** A customer's short code is valid this long, then a new one is shown. */
  codeTtlMs: 10 * MINUTE,
  codeLength: 6,
  /** Verifying the code holds the reward for that cashier and shop this long, until a QR is issued. */
  reservationMs: 10 * MINUTE,
  /** A collection QR, at most (D8: or the collection deadline, if earlier). */
  collectionQrMs: 5 * MINUTE,
  /** The manager's first response to a complaint, in elapsed time, weekends included. */
  firstResponseMs: 24 * HOUR,
  /** The upheld-complaint pickup window, in calendar days of the program's zone (D9). */
  pickupDays: 7,
  /** After a manager's rejection, escalation stays open this many calendar days from its notice (D10). */
  rejectionEscalationDays: 7,
  complaintTextMax: 1000,
  messageMax: 1000,
  reasonMax: 300,
  decisionReasonMax: 500,
} as const;

/** Unambiguous when read aloud: no I, O, 0 or 1 (as purchase references). */
export const SHORT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SHORT_CODE = new RegExp(`^[${SHORT_CODE_ALPHABET}]{${REWARD_LIMITS.codeLength}}$`);

/** A typed code, upper-cased with spaces and hyphens removed; null when it cannot be a code. */
export function normalizeShortCode(text: string): string | null {
  const code = text.toUpperCase().replace(/[\s-]/g, '');
  return SHORT_CODE.test(code) ? code : null;
}

/** A reward's collection deadline: its program's end, or a later individual deadline (never earlier). */
export function rewardDeadline(programEndsAt: Date, individual: Date | null): Date {
  return individual && individual.getTime() > programEndsAt.getTime() ? individual : programEndsAt;
}

export type RewardState = 'available' | 'paused' | 'collected' | 'expired';

/** The reward's state now: collected is final; otherwise the deadline decides expiry. */
export function rewardState(input: {
  status: 'earned' | 'paused' | 'collected';
  deadline: Date;
  now: Date;
}): RewardState {
  if (input.status === 'collected') return 'collected';
  if (input.now.getTime() >= input.deadline.getTime()) return 'expired';
  return input.status === 'paused' ? 'paused' : 'available';
}

/** How long a verified code holds the reward: ten minutes, never past the deadline. */
export function reservationEnd(verifiedAt: Date, deadline: Date): Date {
  return new Date(Math.min(verifiedAt.getTime() + REWARD_LIMITS.reservationMs, deadline.getTime()));
}

/**
 * When a collection QR issued now stops being valid (D8): the earlier of five minutes and the
 * collection deadline. Null at or after the deadline: no QR is issued then.
 */
export function collectionQrExpiry(issuedAt: Date, deadline: Date): Date | null {
  if (issuedAt.getTime() >= deadline.getTime()) return null;
  return new Date(Math.min(issuedAt.getTime() + REWARD_LIMITS.collectionQrMs, deadline.getTime()));
}

/** Whole seconds left before `until`, never negative (what the countdowns display). */
export function secondsLeft(until: Date, now: Date): number {
  return Math.max(0, Math.ceil((until.getTime() - now.getTime()) / 1000));
}
