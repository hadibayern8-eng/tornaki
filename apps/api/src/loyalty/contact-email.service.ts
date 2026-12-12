import { randomInt } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import type { Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import { toAsciiDigits } from '@tornaki/domain';
import type { Clock, EmailSender } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { ApiError, unauthenticated } from '../errors.js';
import { CONTACT_EMAIL_CONTEXT, type VerificationCodeKeyring } from '../identity/code-keys.js';

/**
 * Retailer contact-email verification (business flow, Retailer account and subscription: the
 * platform verifies the retailer's contact email and mobile number before the first program goes
 * live). The owner (with MFA) asks for a six-digit code sent to the retailer's contact email and
 * enters it. Only a keyed digest is stored (docs/decisions/0005, section 7); the code is never
 * logged or written anywhere else. Email goes through the existing EmailSender port: a local file
 * mailbox in local and test, nothing otherwise (the real provider arrives with SES).
 */
/**
 * Every path that touches a retailer's contact email or its challenges (sending a code,
 * confirming one, withdrawing an unsent one, changing the address in RetailService) locks the
 * retailer row first and its challenge rows second, so none of them can deadlock another, and a
 * confirmation sees any address change that committed before it.
 */
export const CONTACT_EMAIL_LOCK_ORDER = ['retailers', 'contact_email_challenges'] as const;

export const CONTACT_EMAIL_POLICY = {
  codeTtlMs: 15 * 60 * 1000,
  maxAttempts: 5,
  /** At most this many codes per retailer per hour. */
  perHour: 5,
} as const;

const refuse = (status: HttpStatus, code: string, message: string, extra: Record<string, number> = {}) =>
  new ApiError(status, code, message, extra);

export class ContactEmailService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
    private readonly email: EmailSender | null,
    private readonly keys: VerificationCodeKeyring | null,
  ) {}

  async start(
    principal: Principal,
    retailerId: string,
  ): Promise<{ challengeId: string; expiresAt: string; sentTo: string }> {
    if (!this.email || !this.keys) {
      throw refuse(
        HttpStatus.SERVICE_UNAVAILABLE,
        'email_unavailable',
        'Email verification is not available here',
      );
    }
    const keys = this.keys;
    const now = this.clock.now();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const challenge = await this.db.transaction().execute(async (trx) => {
      await this.authz.requireRetailer(principal, retailerId, 'retailer.manage', trx);
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const retailer = await trx
        .selectFrom('retailers')
        .select(['billing_email'])
        .where('id', '=', retailerId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (!retailer.billing_email)
        throw refuse(HttpStatus.CONFLICT, 'contact_email_missing', 'Add a contact email first');
      const recent = await trx
        .selectFrom('contact_email_challenges')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('retailer_id', '=', retailerId)
        .where('created_at', '>', new Date(now.getTime() - 60 * 60 * 1000))
        .executeTakeFirstOrThrow();
      if (Number(recent.count) >= CONTACT_EMAIL_POLICY.perHour) {
        throw refuse(HttpStatus.TOO_MANY_REQUESTS, 'rate_limited', 'Too many codes. Try again later.', {
          retryAfterSeconds: 3600,
        });
      }
      await trx
        .updateTable('contact_email_challenges')
        .set({ superseded_at: now })
        .where('retailer_id', '=', retailerId)
        .where('consumed_at', 'is', null)
        .where('superseded_at', 'is', null)
        .execute();
      const created = await trx
        .insertInto('contact_email_challenges')
        .values({
          retailer_id: retailerId,
          email: retailer.billing_email,
          requested_by: principal.userId,
          code_digest: '0'.repeat(64),
          code_key_id: keys.activeKeyId,
          max_attempts: CONTACT_EMAIL_POLICY.maxAttempts,
          created_at: now,
          expires_at: new Date(now.getTime() + CONTACT_EMAIL_POLICY.codeTtlMs),
        })
        .returning(['id', 'email', 'expires_at'])
        .executeTakeFirstOrThrow();
      const signed = keys.sign(created.id, code, CONTACT_EMAIL_CONTEXT);
      await trx
        .updateTable('contact_email_challenges')
        .set({ code_digest: signed.digest, code_key_id: signed.keyId })
        .where('id', '=', created.id)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'contact_email.code_sent',
        actorUserId: principal.userId,
        retailerId,
        details: { challengeId: created.id },
      });
      return created;
    });
    // Sent after commit: a failed send leaves an unusable challenge, never a usable unsent code.
    try {
      await this.email.send({
        to: challenge.email,
        subject: 'Tornaki contact email code',
        text: `Your Tornaki code is ${code}. It expires in 15 minutes. If you did not ask for it, ignore this email.`,
      });
    } catch {
      // The provider failed: the unsent code is withdrawn, in the same lock order.
      await this.db.transaction().execute(async (trx) => {
        await trx.selectFrom('retailers').select('id').where('id', '=', retailerId).forUpdate().execute();
        await trx
          .updateTable('contact_email_challenges')
          .set({ superseded_at: now })
          .where('id', '=', challenge.id)
          .where('consumed_at', 'is', null)
          .execute();
      });
      throw refuse(
        HttpStatus.SERVICE_UNAVAILABLE,
        'email_unavailable',
        'The code could not be sent. Try again later.',
      );
    }
    return {
      challengeId: challenge.id,
      expiresAt: challenge.expires_at.toISOString(),
      sentTo: maskEmail(challenge.email),
    };
  }

  async confirm(
    principal: Principal,
    retailerId: string,
    submitted: string,
  ): Promise<{ verified: true; email: string }> {
    if (!this.keys)
      throw refuse(
        HttpStatus.SERVICE_UNAVAILABLE,
        'email_unavailable',
        'Email verification is not available here',
      );
    const keys = this.keys;
    const now = this.clock.now();
    const digits = toAsciiDigits(submitted.trim());
    // The attempt count must commit even when the code is wrong, so refusals are thrown after commit.
    const outcome = await this.db.transaction().execute(async (trx) => {
      await this.authz.requireRetailer(principal, retailerId, 'retailer.manage', trx);
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      // Lock order (CONTACT_EMAIL_LOCK_ORDER): the retailer row, then its challenges.
      const retailer = await trx
        .selectFrom('retailers')
        .select('billing_email')
        .where('id', '=', retailerId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const challenge = await trx
        .selectFrom('contact_email_challenges')
        .selectAll()
        .where('retailer_id', '=', retailerId)
        .where('consumed_at', 'is', null)
        .where('superseded_at', 'is', null)
        .orderBy('created_at', 'desc')
        .forUpdate()
        .executeTakeFirst();
      if (!challenge || challenge.expires_at.getTime() <= now.getTime()) {
        throw refuse(HttpStatus.GONE, 'challenge_expired', 'Ask for a new code');
      }
      if (challenge.attempts >= challenge.max_attempts)
        throw refuse(HttpStatus.GONE, 'challenge_locked', 'Ask for a new code');
      const ok =
        /^[0-9]{6}$/.test(digits) &&
        keys.canVerify(challenge.code_key_id) &&
        keys.matches(
          challenge.code_key_id,
          challenge.id,
          digits,
          challenge.code_digest,
          CONTACT_EMAIL_CONTEXT,
        ) &&
        retailer.billing_email?.toLowerCase() === challenge.email.toLowerCase();
      if (!ok) {
        const attempts = challenge.attempts + 1;
        await trx
          .updateTable('contact_email_challenges')
          .set({ attempts })
          .where('id', '=', challenge.id)
          .execute();
        return { ok: false as const, attemptsRemaining: Math.max(challenge.max_attempts - attempts, 0) };
      }
      await trx
        .updateTable('contact_email_challenges')
        .set({ consumed_at: now })
        .where('id', '=', challenge.id)
        .execute();
      await trx
        .updateTable('retailers')
        .set({ contact_email_verified_at: now, contact_email_verified_address: challenge.email })
        .where('id', '=', retailerId)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'contact_email.verified',
        actorUserId: principal.userId,
        retailerId,
        details: { challengeId: challenge.id },
      });
      return { ok: true as const, email: maskEmail(challenge.email) };
    });
    if (!outcome.ok) {
      throw refuse(HttpStatus.BAD_REQUEST, 'invalid_code', 'That code is not right', {
        attemptsRemaining: outcome.attemptsRemaining,
      });
    }
    return { verified: true, email: outcome.email };
  }
}

/** "owner@example.com" → "o***@example.com". */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  return `${email[0]}***${email.slice(at)}`;
}
