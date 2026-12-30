import { randomInt } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import { maskPhone, normalizePhone, toAsciiDigits, type IdentityChange } from '@tornaki/domain';
import {
  BreakerOpenError,
  CircuitBreaker,
  type Clock,
  type VerificationCodeSender,
  type VerificationSendOutcome,
} from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import { isUniqueViolation } from '../errors.js';
import { CODE_ATTEMPTS_PER_CHALLENGE, LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { changeColumns, changeOf } from './change-proof.js';
import type { VerificationCodeKeyring } from './code-keys.js';
import { lockPhone, lockUserPhone, type IdentityService } from './identity.service.js';

/** Phone challenge policy (docs/decisions/0005-identity-sessions-and-phone-verification.md). */
export const CHALLENGE_POLICY = {
  codeTtlMs: 10 * 60 * 1000,
  resendAfterMs: 60 * 1000,
  /** Suggested wait after the provider could not send. */
  unavailableRetrySeconds: 60,
} as const;

export type Purpose = 'sign_in' | 'verify' | 'deletion_request' | 'identity_change';

/** What a code that proves who you are belongs to, besides the account (owner decisions 75 and 77). */
type ProofScope =
  | { purpose: 'sign_in' | 'verify'; sessionId?: undefined; identityId?: undefined; change?: undefined }
  | { purpose: 'deletion_request'; sessionId: string; identityId: string; change?: undefined }
  | { purpose: 'identity_change'; sessionId: string; identityId: string; change: IdentityChange };

/** The ten minutes of a code ended while its confirmation waited: ends the transaction without a trace of it. */
class CodeExpired extends Error {}

/** The purposes that prove who you are inside a session. Each has its own codes and its own lock. */
const PROOF_LOCK: Partial<Record<Purpose, string>> = {
  deletion_request: 'deletion-code',
  identity_change: 'identity-change-code',
};

export type StartOutcome =
  | {
      ok: true;
      challengeId: string;
      maskedPhone: string;
      expiresAt: Date;
      resendAvailableAt: Date;
      delivery: 'sent' | 'uncertain';
    }
  | { ok: false; code: 'invalid_phone' | 'phone_already_verified' | 'whatsapp_unreachable' }
  | { ok: false; code: 'rate_limited' | 'verification_unavailable'; retryAfterSeconds: number };

export type ConfirmOutcome =
  | { ok: true; e164: string; maskedPhone: string; verifiedAt: Date }
  | { ok: false; code: 'challenge_not_found' | 'challenge_expired' | 'challenge_locked' }
  | { ok: false; code: 'invalid_code'; attemptsRemaining: number }
  | { ok: false; code: 'rate_limited'; retryAfterSeconds: number }
  | { ok: false; code: 'phone_in_use' | 'phone_is_sign_in_identity' }
  | { ok: false; code: 'identity_not_linked' };

/**
 * WhatsApp code challenges for phone sign-in (local fake provider only), for verifying a number on a
 * signed-in account, and for proving who you are for a deletion request (deletion-proof.service.ts) or for one change
 * of the sign-in methods (identity-proof.service.ts). Network calls run outside database transactions.
 *
 * Codes are stored only as HMAC-SHA-256 digests under a server-side key (code-keys.ts), with
 * the key ID beside them. Without keys the service fails closed: it sends nothing and
 * confirms nothing. Codes and keys are never logged or audited.
 */
export class PhoneVerificationService {
  readonly #breaker: CircuitBreaker;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sender: VerificationCodeSender,
    private readonly limiter: PostgresRateLimiter,
    private readonly identities: IdentityService,
    private readonly keys: VerificationCodeKeyring | null,
  ) {
    this.#breaker = new CircuitBreaker({ name: 'whatsapp', clock, failureThreshold: 5, openMs: 30_000 });
  }

  async start(
    input: ProofScope & {
      phone: string;
      country?: string | undefined;
      locale: 'en' | 'ar';
      userId: string | null;
      ip: string;
    },
  ): Promise<StartOutcome> {
    const normalized = normalizePhone(input.phone, input.country);
    if (!normalized.ok) return { ok: false, code: 'invalid_phone' };
    const e164 = normalized.e164;
    // No key, no challenge: configuration requires keys whenever codes can be sent, and
    // this keeps a misassembled service closed too.
    const keys = this.keys;
    if (!keys) {
      return {
        ok: false,
        code: 'verification_unavailable',
        retryAfterSeconds: CHALLENGE_POLICY.unavailableRetrySeconds,
      };
    }

    if (input.purpose === 'verify' && input.userId) {
      const own = await this.db
        .selectFrom('verified_phones')
        .select('id')
        .where('user_id', '=', input.userId)
        .where('e164', '=', e164)
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (own) return { ok: false, code: 'phone_already_verified' };
    }

    const decision = await this.limiter.consume(
      LIMITS.verificationSend({ e164, ip: input.ip, userId: input.userId }),
    );
    if (!decision.allowed)
      return { ok: false, code: 'rate_limited', retryAfterSeconds: decision.retryAfterSeconds };

    const now = this.clock.now();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(now.getTime() + CHALLENGE_POLICY.codeTtlMs);
    const challengeId = await this.db.transaction().execute(async (trx) => {
      // Two requests of one session at once: the later one ends the code of the earlier.
      const proofLock = PROOF_LOCK[input.purpose];
      if (proofLock)
        await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${proofLock}:${input.sessionId}`}, 0))`.execute(
          trx,
        );
      let open = trx
        .updateTable('phone_challenges')
        .set({ superseded_at: now })
        .where('e164', '=', e164)
        .where('purpose', '=', input.purpose)
        .where('consumed_at', 'is', null)
        .where('superseded_at', 'is', null);
      if (input.purpose === 'verify' && input.userId) open = open.where('user_id', '=', input.userId);
      if (input.sessionId) open = open.where('session_id', '=', input.sessionId);
      await open.execute();
      const row = await trx
        .insertInto('phone_challenges')
        .values({
          purpose: input.purpose,
          e164,
          user_id: input.purpose === 'sign_in' ? null : input.userId,
          session_id: input.sessionId ?? null,
          identity_id: input.identityId ?? null,
          ...(input.change && changeColumns(input.change)),
          code_digest: '0'.repeat(64),
          max_attempts: CODE_ATTEMPTS_PER_CHALLENGE,
          created_at: now,
          expires_at: expiresAt,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const signed = keys.sign(row.id, code);
      await trx
        .updateTable('phone_challenges')
        .set({ code_digest: signed.digest, code_key_id: signed.keyId })
        .where('id', '=', row.id)
        .execute();
      return row.id;
    });

    let outcome: VerificationSendOutcome;
    try {
      outcome = await this.#breaker.run(
        () => this.sender.send({ e164, code, locale: input.locale, purpose: input.purpose }),
        (result) => result.status === 'timeout' || result.status === 'provider_error',
      );
    } catch (error) {
      if (!(error instanceof BreakerOpenError)) throw error;
      outcome = { status: 'provider_error' };
    }

    if (outcome.status === 'sent' || outcome.status === 'timeout') {
      return {
        ok: true,
        challengeId,
        maskedPhone: maskPhone(e164),
        expiresAt,
        resendAvailableAt: new Date(now.getTime() + CHALLENGE_POLICY.resendAfterMs),
        // After a timeout the provider may still deliver: the challenge stays open.
        delivery: outcome.status === 'sent' ? 'sent' : 'uncertain',
      };
    }
    // Nothing was sent: close the challenge so no code can ever match it.
    await this.db
      .updateTable('phone_challenges')
      .set({ superseded_at: now })
      .where('id', '=', challengeId)
      .execute();
    if (outcome.status === 'rejected') return { ok: false, code: 'whatsapp_unreachable' };
    return {
      ok: false,
      code: 'verification_unavailable',
      retryAfterSeconds: CHALLENGE_POLICY.unavailableRetrySeconds,
    };
  }

  /**
   * Check a code. A wrong code still counts as an attempt (the count is committed). For
   * "verify", a correct code records the number on the account in the same transaction,
   * unless another active account holds it: numbers are never reassigned automatically.
   *
   * The ten minutes are judged by a clock read after the code's lock, and again after the last lock that its use needs
   * (owner decision 77B).
   */
  async confirm(input: {
    purpose: Purpose;
    challengeId: string;
    code: string;
    userId: string | null;
    /** The acting session; it must still be active when a number or a proof is recorded. */
    sessionId: string | null;
    ip: string;
    /**
     * For a code that proves who you are: notes the proof in the transaction that uses the code up. False when the
     * method the code was sent to is no longer linked. `change` is what the code was asked for.
     */
    prove?: (
      trx: Transaction<Database>,
      identityId: string,
      change: IdentityChange | null,
    ) => Promise<boolean>;
  }): Promise<ConfirmOutcome> {
    const code = toAsciiDigits(input.code).replace(/\s/g, '');
    const peek = await this.db
      .selectFrom('phone_challenges')
      .select(['e164', 'purpose', 'user_id', 'session_id'])
      .where('id', '=', input.challengeId)
      .executeTakeFirst();
    if (
      !peek ||
      peek.purpose !== input.purpose ||
      (input.purpose !== 'sign_in' && peek.user_id !== input.userId) ||
      (PROOF_LOCK[input.purpose] && peek.session_id !== input.sessionId)
    ) {
      return { ok: false, code: 'challenge_not_found' };
    }
    const decision = await this.limiter.consume(LIMITS.codeAttempt({ e164: peek.e164, ip: input.ip }));
    if (!decision.allowed)
      return { ok: false, code: 'rate_limited', retryAfterSeconds: decision.retryAfterSeconds };

    try {
      return await this.db.transaction().execute(async (trx): Promise<ConfirmOutcome> => {
        const challenge = await trx
          .selectFrom('phone_challenges')
          .selectAll()
          .where('id', '=', input.challengeId)
          .forUpdate()
          .executeTakeFirstOrThrow();
        const now = this.clock.now();
        const stillCounts = () => {
          if (challenge.expires_at <= this.clock.now()) throw new CodeExpired();
        };
        if (challenge.consumed_at || challenge.superseded_at || challenge.expires_at <= now) {
          return { ok: false, code: 'challenge_expired' };
        }
        if (challenge.attempts >= challenge.max_attempts) return { ok: false, code: 'challenge_locked' };
        // Fail closed: a challenge signed by a key that has since been removed, or written
        // before keyed digests (no key ID), can never be confirmed. The user asks for a new code.
        const keyId = challenge.code_key_id;
        if (!this.keys || !this.keys.canVerify(keyId)) return { ok: false, code: 'challenge_expired' };

        await trx
          .updateTable('phone_challenges')
          .set({ attempts: challenge.attempts + 1 })
          .where('id', '=', challenge.id)
          .execute();
        const submitted = /^\d{6}$/.test(code) ? code : 'invalid';
        if (!this.keys.matches(keyId, challenge.id, submitted, challenge.code_digest)) {
          const attemptsRemaining = challenge.max_attempts - challenge.attempts - 1;
          return attemptsRemaining > 0
            ? { ok: false, code: 'invalid_code', attemptsRemaining }
            : { ok: false, code: 'challenge_locked' };
        }
        await trx
          .updateTable('phone_challenges')
          .set({ consumed_at: now })
          .where('id', '=', challenge.id)
          .execute();
        const masked = maskPhone(challenge.e164);
        if (PROOF_LOCK[challenge.purpose]) {
          if (!input.prove || !challenge.identity_id) throw new Error('This code proves a linked method');
          if (!(await input.prove(trx, challenge.identity_id, changeOf(challenge))))
            return { ok: false, code: 'identity_not_linked' };
          stillCounts();
          return { ok: true, e164: challenge.e164, maskedPhone: masked, verifiedAt: now };
        }
        if (challenge.purpose === 'sign_in' || !challenge.user_id) {
          return { ok: true, e164: challenge.e164, maskedPhone: masked, verifiedAt: now };
        }

        const userId = challenge.user_id;
        // Always user lock first, then number lock, so two transactions cannot deadlock.
        await lockUserPhone(trx, userId);
        await lockPhone(trx, challenge.e164);
        // The session last: a sign-out or revoke-all racing this request wins or waits.
        if (!input.sessionId) throw new Error('verify confirmation needs the acting session');
        await this.identities.requireActiveSession(trx, input.sessionId);
        stillCounts();
        const holder = await trx
          .selectFrom('verified_phones')
          .select('user_id')
          .where('e164', '=', challenge.e164)
          .where('status', '=', 'active')
          .executeTakeFirst();
        if (holder && holder.user_id === userId) {
          return { ok: true, e164: challenge.e164, maskedPhone: masked, verifiedAt: now };
        }
        if (holder) {
          await writeAudit(trx, this.clock, {
            action: 'phone.reassignment_refused',
            actorUserId: userId,
            subjectUserId: holder.user_id,
            details: { phone: masked },
          });
          return { ok: false, code: 'phone_in_use' };
        }
        const current = await trx
          .selectFrom('verified_phones')
          .select(['id', 'e164'])
          .where('user_id', '=', userId)
          .where('status', '=', 'active')
          .executeTakeFirst();
        if (current && (await this.identities.hasPhoneIdentity(trx, userId, current.e164))) {
          return { ok: false, code: 'phone_is_sign_in_identity' };
        }
        if (current) {
          await trx
            .updateTable('verified_phones')
            .set({ status: 'released', released_at: now, release_reason: 'replaced' })
            .where('id', '=', current.id)
            .execute();
        }
        await trx
          .insertInto('verified_phones')
          .values({ user_id: userId, e164: challenge.e164, verified_via: 'whatsapp_code', verified_at: now })
          .execute();
        await writeAudit(trx, this.clock, {
          action: 'phone.verified',
          actorUserId: userId,
          subjectUserId: userId,
          details: { phone: masked, replacedPrevious: Boolean(current) },
        });
        return { ok: true, e164: challenge.e164, maskedPhone: masked, verifiedAt: now };
      });
    } catch (error) {
      if (error instanceof CodeExpired) return { ok: false, code: 'challenge_expired' };
      if (isUniqueViolation(error, 'verified_phones_active_number_key'))
        return { ok: false, code: 'phone_in_use' };
      throw error;
    }
  }
}
