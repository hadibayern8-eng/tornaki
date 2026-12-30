import { createHash } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';

/**
 * Shared abuse limits in PostgreSQL, so they hold across API hosts (Launch and Growth).
 * Thresholds and reasoning: docs/decisions/0008-abuse-rate-limits.md. These limits never
 * share counters with marketing frequency rules or campaign redemption limits.
 */
export interface RateRule {
  bucket: string;
  limit: number;
  windowSeconds: number;
}

export type RateDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Digest of an identifying value, so counter keys never hold raw phone numbers or addresses. */
export function keyOf(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

/** Approved Launch thresholds (ADR 0008). */
export const LIMITS = {
  signIn: (ip: string): RateRule[] => [
    { bucket: `signin:ip:${keyOf(ip)}`, limit: 30, windowSeconds: 10 * MINUTE },
  ],
  verificationSend: (input: { e164: string; ip: string; userId: string | null }): RateRule[] => [
    { bucket: `send:phone:${keyOf(input.e164)}:1m`, limit: 1, windowSeconds: MINUTE },
    { bucket: `send:phone:${keyOf(input.e164)}:1h`, limit: 5, windowSeconds: HOUR },
    { bucket: `send:phone:${keyOf(input.e164)}:1d`, limit: 10, windowSeconds: DAY },
    { bucket: `send:ip:${keyOf(input.ip)}:1h`, limit: 20, windowSeconds: HOUR },
    ...(input.userId ? [{ bucket: `send:user:${input.userId}:1d`, limit: 10, windowSeconds: DAY }] : []),
  ],
  codeAttempt: (input: { e164: string; ip: string }): RateRule[] => [
    { bucket: `code:phone:${keyOf(input.e164)}:1h`, limit: 15, windowSeconds: HOUR },
    { bucket: `code:ip:${keyOf(input.ip)}:10m`, limit: 30, windowSeconds: 10 * MINUTE },
  ],
  /**
   * MFA verification and backup-code recovery share these per-user buckets, so switching
   * endpoints never buys extra guesses. The daily cap bounds slow guessing: 5 per 15
   * minutes alone would allow 480 attempts a day (phase 01 review correction, ADR 0008).
   */
  mfaAttempt: (userId: string): RateRule[] => [
    { bucket: `mfa:user:${userId}`, limit: 5, windowSeconds: 15 * MINUTE },
    { bucket: `mfa:user:${userId}:1d`, limit: 20, windowSeconds: DAY },
  ],
  /** Phase 02: retailer registrations and evidence uploads per user (ADR 0008, phase 02 rows). */
  retailerRegistration: (userId: string): RateRule[] => [
    { bucket: `register:user:${userId}:1d`, limit: 5, windowSeconds: DAY },
  ],
  evidenceUpload: (userId: string): RateRule[] => [
    { bucket: `evidence:user:${userId}:1h`, limit: 60, windowSeconds: HOUR },
  ],
  /**
   * Phase 04 pilot defaults (ADR 0008, phase 04 rows; ADR 0017). A first scan or pending-claim read
   * is anonymous: limited per client address (as resolved through the configured trusted proxies,
   * never a raw forwarded header) and per token digest, so guessing tokens is slow and one shared
   * shop network still serves its customers.
   */
  claimScan: (input: { ip: string; tokenDigest: string }): RateRule[] => [
    { bucket: `scan:ip:${keyOf(input.ip)}:10m`, limit: 60, windowSeconds: 10 * MINUTE },
    { bucket: `scan:token:${input.tokenDigest.slice(0, 32)}:10m`, limit: 20, windowSeconds: 10 * MINUTE },
  ],
  /** Signed-in claim attempts (ordinary and promotional) per customer. */
  claimAttempt: (userId: string): RateRule[] => [
    { bucket: `claim:user:${userId}:10m`, limit: 30, windowSeconds: 10 * MINUTE },
    { bucket: `claim:user:${userId}:1d`, limit: 200, windowSeconds: DAY },
  ],
  /** Outage receipt submissions per customer (each carries a proof upload). */
  outageSubmission: (userId: string): RateRule[] => [
    { bucket: `outage:user:${userId}:1d`, limit: 10, windowSeconds: DAY },
  ],
  /** Retries of a submission that already created its claim: no upload, but the body is still read. */
  outageRecovery: (userId: string): RateRule[] => [
    { bucket: `outage-recovery:user:${userId}:10m`, limit: 30, windowSeconds: 10 * MINUTE },
  ],
  /**
   * Phase 05 (ADR 0008, phase 05 rows; ADR 0021, section 9). A short code has about 10^9 values and
   * lives ten minutes: verification is limited per cashier and per shop, so guessing is slow even for a
   * shop's whole staff, and a wrong code says nothing about why.
   */
  rewardCodeIssue: (userId: string): RateRule[] => [
    { bucket: `reward-code:user:${userId}:10m`, limit: 30, windowSeconds: 10 * MINUTE },
  ],
  rewardVerify: (input: { userId: string; shopId: string }): RateRule[] => [
    { bucket: `reward-verify:user:${input.userId}:10m`, limit: 20, windowSeconds: 10 * MINUTE },
    { bucket: `reward-verify:shop:${input.shopId}:10m`, limit: 120, windowSeconds: 10 * MINUTE },
  ],
  collectionConfirm: (userId: string): RateRule[] => [
    { bucket: `collect:user:${userId}:10m`, limit: 30, windowSeconds: 10 * MINUTE },
  ],
  complaintFile: (userId: string): RateRule[] => [
    { bucket: `complaint:user:${userId}:1d`, limit: 10, windowSeconds: DAY },
  ],
  deletionRequest: (userId: string): RateRule[] => [
    { bucket: `deletion:user:${userId}:1d`, limit: 10, windowSeconds: DAY },
  ],
  /** Owner decision 75: provider confirmations for a deletion request. Codes keep the limits of every code. */
  deletionProof: (userId: string): RateRule[] => [
    { bucket: `deletion-proof:user:${userId}:10m`, limit: 10, windowSeconds: 10 * MINUTE },
    { bucket: `deletion-proof:user:${userId}:1d`, limit: 30, windowSeconds: DAY },
  ],
  /**
   * Owner decision 77 (ADR 0008): provider confirmations for a change of the sign-in methods, and the changes, each
   * on its own, so that confirming never uses up the attempts of the change it is for.
   */
  identityProof: (userId: string): RateRule[] => [
    { bucket: `identity-proof:user:${userId}:10m`, limit: 10, windowSeconds: 10 * MINUTE },
    { bucket: `identity-proof:user:${userId}:1d`, limit: 30, windowSeconds: DAY },
  ],
  identityChange: (userId: string, operation: 'add' | 'remove'): RateRule[] => [
    { bucket: `identity-${operation}:user:${userId}:10m`, limit: 10, windowSeconds: 10 * MINUTE },
    { bucket: `identity-${operation}:user:${userId}:1d`, limit: 30, windowSeconds: DAY },
  ],
  /**
   * Phase 06 checkpoint 3 (docs/decisions/0022, section 13, routine): a customer's consent and mute commands,
   * and the app's device registrations, each 30 per 10 minutes per user. Separate from marketing caps.
   */
  preferenceChange: (userId: string): RateRule[] => [
    { bucket: `preferences:user:${userId}:10m`, limit: 30, windowSeconds: 10 * MINUTE },
  ],
  deviceRegistration: (userId: string): RateRule[] => [
    { bucket: `devices:user:${userId}:10m`, limit: 30, windowSeconds: 10 * MINUTE },
  ],
} as const;

/** Per-challenge code attempts, enforced on the challenge row itself. */
export const CODE_ATTEMPTS_PER_CHALLENGE = 5;

export class PostgresRateLimiter {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
  ) {}

  /**
   * Count one attempt against every rule, in fixed windows. Denied when any rule is over
   * its limit. Every rule is incremented either way, so retries keep counting.
   */
  async consume(rules: readonly RateRule[]): Promise<RateDecision> {
    const now = this.clock.now().getTime();
    let retryAfterSeconds = 0;
    for (const rule of rules) {
      const windowMs = rule.windowSeconds * 1000;
      const start = Math.floor(now / windowMs) * windowMs;
      const end = start + windowMs;
      const row = await this.db
        .insertInto('rate_limit_counters')
        .values({ bucket: rule.bucket, window_start: new Date(start), window_end: new Date(end), hits: 1 })
        .onConflict((conflict) =>
          conflict
            .columns(['bucket', 'window_start'])
            .doUpdateSet({ hits: sql`rate_limit_counters.hits + 1` }),
        )
        .returning('hits')
        .executeTakeFirstOrThrow();
      if (row.hits > rule.limit) {
        retryAfterSeconds = Math.max(retryAfterSeconds, Math.ceil((end - now) / 1000));
      }
    }
    return retryAfterSeconds > 0 ? { allowed: false, retryAfterSeconds } : { allowed: true };
  }
}
