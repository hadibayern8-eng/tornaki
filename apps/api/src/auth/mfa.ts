import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import { ConfigError, fakesAllowed, type AppEnv, type Clock } from '@tornaki/platform';

/**
 * MFA and account-recovery adapter contracts (phase 01: contracts and local fakes only).
 * Which real factor backs owner MFA is not decided; the business flow requires MFA for
 * retailer owners and platform administrators, owner recovery with backup codes and a
 * support-verified path, and that MFA recovery never silently transfers ownership.
 * See docs/decisions/0005-identity-sessions-and-phone-verification.md.
 */

export type MfaResult = 'verified' | 'invalid' | 'unavailable';

export interface MfaAdapter {
  readonly mode: 'fake' | 'disabled';
  /** Check a second-factor code for the user. */
  verify(userId: string, code: string): Promise<MfaResult>;
  /** Spend one backup code. Each code works once. */
  redeemBackupCode(userId: string, code: string): Promise<MfaResult>;
}

export interface AssistedRecoveryRequest {
  /** The account the requester claims, if known. Never resolved by email. */
  userId: string | null;
  reason: 'lost_second_factor' | 'identity_changed' | 'identity_ambiguous' | 'ownership_dispute';
}

/**
 * Support-verified recovery. Opening a case changes nothing: support verifies the person
 * (and for ownership, the legal representative and documents) before any access changes,
 * and every change revokes old sessions and is audited (business flow: "Who can take over a
 * retailer?" and launch answer 5).
 */
export interface AccountRecoveryAdapter {
  readonly mode: 'fake' | 'disabled';
  openAssistedRecovery(request: AssistedRecoveryRequest): Promise<{ caseReference: string } | 'unavailable'>;
}

/** The fake's one valid second-factor code. Local and test only. */
export const FAKE_MFA_CODE = '000000';
/** Synthetic backup codes. Each works once per user, recorded in PostgreSQL. */
export const FAKE_BACKUP_CODES: readonly string[] = ['synthetic-backup-1', 'synthetic-backup-2'];

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Digest under which a spent backup code is recorded. The code itself is never stored. */
export function backupCodeDigest(code: string): string {
  return createHash('sha256').update(`tornaki/backup-code/v1:${code}`).digest('hex');
}

/**
 * Local and test MFA. Spent backup codes are recorded in mfa_backup_code_redemptions, so a
 * code works once per user across API processes and restarts. Of two concurrent redemptions
 * of one code, the primary key lets exactly one insert succeed.
 */
export class FakeMfaAdapter implements MfaAdapter {
  readonly mode = 'fake' as const;

  constructor(
    appEnv: AppEnv,
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
  ) {
    if (!fakesAllowed(appEnv)) throw new ConfigError(`FakeMfaAdapter cannot run when APP_ENV=${appEnv}`);
  }

  async verify(_userId: string, code: string): Promise<MfaResult> {
    return typeof code === 'string' && same(code, FAKE_MFA_CODE) ? 'verified' : 'invalid';
  }

  async redeemBackupCode(userId: string, code: string): Promise<MfaResult> {
    if (typeof code !== 'string' || !FAKE_BACKUP_CODES.some((candidate) => same(candidate, code)))
      return 'invalid';
    const spent = await this.db
      .insertInto('mfa_backup_code_redemptions')
      .values({ user_id: userId, code_digest: backupCodeDigest(code), redeemed_at: this.clock.now() })
      .onConflict((conflict) => conflict.columns(['user_id', 'code_digest']).doNothing())
      .returning('user_id')
      .executeTakeFirst();
    return spent ? 'verified' : 'invalid';
  }
}

/** No MFA provider: every check is unavailable, so actions that need MFA stay denied. */
export class DisabledMfaAdapter implements MfaAdapter {
  readonly mode = 'disabled' as const;

  async verify(_userId: string, _code: string): Promise<MfaResult> {
    return 'unavailable';
  }

  async redeemBackupCode(_userId: string, _code: string): Promise<MfaResult> {
    return 'unavailable';
  }
}

export class FakeAccountRecoveryAdapter implements AccountRecoveryAdapter {
  readonly mode = 'fake' as const;
  readonly cases: (AssistedRecoveryRequest & { caseReference: string })[] = [];

  constructor(appEnv: AppEnv) {
    if (!fakesAllowed(appEnv)) {
      throw new ConfigError(`FakeAccountRecoveryAdapter cannot run when APP_ENV=${appEnv}`);
    }
  }

  async openAssistedRecovery(request: AssistedRecoveryRequest): Promise<{ caseReference: string }> {
    const caseReference = `synthetic-case-${randomUUID()}`;
    this.cases.push({ ...request, caseReference });
    return { caseReference };
  }
}

export class DisabledAccountRecoveryAdapter implements AccountRecoveryAdapter {
  readonly mode = 'disabled' as const;

  async openAssistedRecovery(): Promise<'unavailable'> {
    return 'unavailable';
  }
}
