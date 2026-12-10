import { randomUUID, timingSafeEqual } from 'node:crypto';
import { ConfigError, fakesAllowed, type AppEnv } from '@tornaki/platform';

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
/** Synthetic backup codes. Each works once per user per process. */
export const FAKE_BACKUP_CODES: readonly string[] = ['synthetic-backup-1', 'synthetic-backup-2'];

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export class FakeMfaAdapter implements MfaAdapter {
  readonly mode = 'fake' as const;
  readonly #spent = new Set<string>();

  constructor(appEnv: AppEnv) {
    if (!fakesAllowed(appEnv)) throw new ConfigError(`FakeMfaAdapter cannot run when APP_ENV=${appEnv}`);
  }

  async verify(_userId: string, code: string): Promise<MfaResult> {
    return typeof code === 'string' && same(code, FAKE_MFA_CODE) ? 'verified' : 'invalid';
  }

  async redeemBackupCode(userId: string, code: string): Promise<MfaResult> {
    if (typeof code !== 'string' || !FAKE_BACKUP_CODES.some((candidate) => same(candidate, code)))
      return 'invalid';
    const key = `${userId}:${code}`;
    if (this.#spent.has(key)) return 'invalid';
    this.#spent.add(key);
    return 'verified';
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
