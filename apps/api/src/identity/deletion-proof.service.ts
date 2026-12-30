import type { Kysely, Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import {
  PROOF_METHODS,
  judgeProof,
  maskPhone,
  proofStands,
  provedUntil,
  type DeletionProof,
  type DeletionStatus,
  type EligibleMethod,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { IdentityProvider, SignInMethod, VerifiedIdentity } from '../auth/identity-provider.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { unauthenticated } from '../errors.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { claimConfirmation } from './confirmations.js';
import { linkedMethods, methodInUse, signInNumber, type LinkedMethod } from './linked-methods.js';
import type { ConfirmOutcome, PhoneVerificationService, StartOutcome } from './phone.service.js';
import { recentlyAuthenticated } from './recent-auth.js';

type Db = Kysely<Database> | Transaction<Database>;

export type ProveOutcome =
  | { ok: true; proof: DeletionProof }
  | { ok: false; code: 'invalid_credential' | 'identity_provider_unavailable' }
  | { ok: false; code: 'identity_not_linked' | 'stale_credential' }
  | { ok: false; code: 'rate_limited'; retryAfterSeconds: number };

/** What allows a request to be recorded now: the sign-in itself, or the proof, and when it was given. */
export interface DeletionBasis {
  kind: 'recent_sign_in' | SignInMethod;
  at: Date;
}

/**
 * Proving who you are for a deletion request (owner decision 75; docs/decisions/0005, section 9). A signed-in
 * customer confirms with a sign-in method already linked to this account. The proof is a note on the running
 * session that only the deletion request reads: it counts for ten minutes from the authentication, once, and ends
 * with the session or when its method is removed. It never touches the session's sign-in time, so every other
 * sensitive change stays closed, and nothing here opens a session, creates an account or links a method.
 *
 * One confirmation at a provider is one authentication, however often it is presented and in whichever session (owner
 * decision 75C, C4.2-01). Its time alone cannot say so: the local fake gives another at every presentation, and a
 * session knows only what it accepted itself. So the confirmation that gives a proof is recorded for the account, by
 * a digest, in the transaction that notes the proof, and gives no other.
 *
 * Lock order: a code (when one is checked), the linked methods (shared), the session (for change), the record of the
 * confirmation. Removing a method takes its methods before the session as well, so the two wait for each other and
 * cannot deadlock; whoever waits for a record holds nothing that its writer still needs.
 */
export class DeletionProofService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
    private readonly provider: IdentityProvider,
    private readonly phones: PhoneVerificationService,
    private readonly limiter: PostgresRateLimiter,
  ) {}

  /** The methods that can confirm, that of this sign-in first, and until when the proof of this session counts. */
  async describe(principal: Principal): Promise<NonNullable<DeletionStatus['verification']>> {
    const linked = await linkedMethods(this.db, principal.userId);
    const session = await this.#session(this.db, principal.sessionId);
    const current = await methodInUse(this.db, principal.sessionId);
    const phone = await signInNumber(this.db, linked, principal.userId, current);
    const used = linked.find(({ id }) => id === current)?.method;
    const methods = PROOF_METHODS.filter((method) => linked.some((entry) => entry.method === method))
      .sort((a, b) => Number(b === used) - Number(a === used))
      .flatMap((method): EligibleMethod[] => {
        if (method !== 'phone') return [{ method }];
        // A sign-in number that cannot be resolved cannot be confirmed either.
        return phone ? [{ method, maskedPhone: maskPhone(phone.e164) }] : [];
      });
    const standing = this.#standing(linked, session, this.clock.now());
    return { methods, provedUntil: standing ? provedUntil(standing.at).toISOString() : null };
  }

  /** Send a code to the account's own sign-in number. The caller names no number, and a contact number never counts. */
  async startPhone(
    principal: Principal,
    input: { locale: 'en' | 'ar'; ip: string },
  ): Promise<StartOutcome | { ok: false; code: 'identity_not_linked' }> {
    const linked = await linkedMethods(this.db, principal.userId);
    const session = await this.#session(this.db, principal.sessionId);
    const phone = await signInNumber(this.db, linked, principal.userId, session.identity_id);
    if (!phone) return { ok: false, code: 'identity_not_linked' };
    return this.phones.start({
      purpose: 'deletion_request',
      phone: phone.e164,
      locale: input.locale,
      userId: principal.userId,
      sessionId: principal.sessionId,
      identityId: phone.identityId,
      ip: input.ip,
    });
  }

  /** Check the code; the proof is noted in the transaction that uses the code up. */
  async confirmPhone(
    principal: Principal,
    input: { challengeId: string; code: string; ip: string },
  ): Promise<Extract<ConfirmOutcome, { ok: false }> | { ok: true; proof: DeletionProof }> {
    let proof: DeletionProof | undefined;
    const outcome = await this.phones.confirm({
      purpose: 'deletion_request',
      challengeId: input.challengeId,
      code: input.code,
      userId: principal.userId,
      sessionId: principal.sessionId,
      ip: input.ip,
      prove: async (trx, identityId) => {
        const noted = await this.#note(trx, principal, ({ id }) => id === identityId, 'code');
        if (noted.ok) proof = noted.proof;
        return noted.ok;
      },
    });
    if (!outcome.ok) return outcome;
    if (!proof) throw new Error('A confirmed deletion code left no proof');
    return { ok: true, proof };
  }

  /** Confirm with a provider: its credential must belong to a method of this account, and be fresh. */
  async prove(principal: Principal, credential: string): Promise<ProveOutcome> {
    const decision = await this.limiter.consume(LIMITS.deletionProof(principal.userId));
    if (!decision.allowed)
      return { ok: false, code: 'rate_limited', retryAfterSeconds: decision.retryAfterSeconds };
    const verified = await this.provider.verify(credential);
    if (!verified.ok) {
      return verified.reason === 'provider_unavailable'
        ? { ok: false, code: 'identity_provider_unavailable' }
        : { ok: false, code: 'invalid_credential' };
    }
    const { issuer, subject, method } = verified.identity;
    return this.db.transaction().execute(async (trx): Promise<ProveOutcome> => {
      // By issuer and subject, never by an email address or a name.
      const noted = await this.#note(
        trx,
        principal,
        (entry) => entry.issuer === issuer && entry.subject === subject,
        verified.identity,
      );
      if (noted.ok) return noted;
      // Says nothing about whose method it is, in the answer or in the record.
      await writeAudit(trx, this.clock, {
        action: 'privacy.deletion_proof_refused',
        actorUserId: principal.userId,
        subjectUserId: principal.userId,
        details: { sessionId: principal.sessionId, method, reason: noted.code },
      });
      return noted;
    });
  }

  /**
   * Inside the transaction that records a request, after its operation key: lock what the decision rests on. The
   * answer says what allows the request at the moment it is asked, so ask again after another wait. Null when neither
   * the sign-in nor a proof is recent. Throws when the session has ended.
   */
  async lockBasis(
    trx: Transaction<Database>,
    principal: Principal,
  ): Promise<() => { now: Date; basis: DeletionBasis | null }> {
    const { linked, session, expiresAt } = await this.#lock(trx, principal);
    return () => {
      const now = this.clock.now();
      if (expiresAt <= now) throw unauthenticated();
      if (recentlyAuthenticated(session.authenticated_at, now))
        return { now, basis: { kind: 'recent_sign_in', at: session.authenticated_at } };
      const standing = this.#standing(linked, session, now);
      return { now, basis: standing && { kind: standing.method, at: standing.at } };
    };
  }

  /** The proof is used up with the request it allowed. What the session accepted last stays. */
  async consume(trx: Transaction<Database>, sessionId: string): Promise<void> {
    await trx
      .updateTable('sessions')
      .set({ deletion_proved_at: null, deletion_proof_identity_id: null })
      .where('id', '=', sessionId)
      .execute();
  }

  /** Note the proof of a provider's authentication, or of a code just used up, with the linked method it matches. */
  async #note(
    trx: Transaction<Database>,
    principal: Principal,
    matches: (entry: LinkedMethod) => boolean,
    by: VerifiedIdentity | 'code',
  ): Promise<
    { ok: true; proof: DeletionProof } | { ok: false; code: 'identity_not_linked' | 'stale_credential' }
  > {
    const { linked, session, expiresAt } = await this.#lock(trx, principal);
    const now = this.clock.now();
    const used = linked.find(matches);
    if (!used) return { ok: false, code: 'identity_not_linked' };
    const held = { provedAt: session.deletion_proved_at, latest: session.deletion_proof_latest };
    // A code can be used once, so it is always a new authentication, also right after one whose provider's
    // clock ran a little ahead.
    const at =
      by === 'code'
        ? new Date(Math.max(now.getTime(), (held.latest?.getTime() ?? 0) + 1))
        : by.authenticatedAt;
    const standing = this.#standing(linked, session, now);
    const next = judgeProof({ ...held, provedAt: standing ? held.provedAt : null }, at, now);
    const changes =
      typeof next === 'object' && (by === 'code' || (await this.#isFirst(trx, principal, by, now)));
    // The record may have waited for the same confirmation in another session: what is answered counts now.
    const settled = this.clock.now();
    if (expiresAt <= settled) throw unauthenticated();
    if (!changes) {
      // An earlier or repeated confirmation: the proof that stands stays as it is, and one that ended stays ended.
      const stands = this.#standing(linked, session, settled);
      return stands && next !== 'refused'
        ? { ok: true, proof: answer(stands.method, stands.at) }
        : { ok: false, code: 'stale_credential' };
    }
    if (!proofStands(next.provedAt, settled)) return { ok: false, code: 'stale_credential' };
    await trx
      .updateTable('sessions')
      .set({
        deletion_proved_at: next.provedAt,
        deletion_proof_identity_id: used.id,
        deletion_proof_latest: next.latest,
      })
      .where('id', '=', principal.sessionId)
      .execute();
    await writeAudit(trx, this.clock, {
      action: 'privacy.deletion_proof_given',
      actorUserId: principal.userId,
      subjectUserId: principal.userId,
      details: { sessionId: principal.sessionId, method: used.method },
    });
    return { ok: true, proof: answer(used.method, next.provedAt) };
  }

  /**
   * Record this confirmation for the account; false when it counts no more, in this session or another. A
   * concurrent one waits here until the first has ended. Only a digest is kept, never a credential.
   */
  async #isFirst(
    trx: Transaction<Database>,
    principal: Principal,
    identity: VerifiedIdentity,
    now: Date,
  ): Promise<boolean> {
    const refused = await claimConfirmation(trx, {
      userId: principal.userId,
      sessionId: principal.sessionId,
      identity,
      now,
    });
    return refused === null;
  }

  /** What a decision rests on, locked. The caller reads the clock afterwards: a wait for the locks counts. */
  async #lock(trx: Transaction<Database>, principal: Principal) {
    const linked = await linkedMethods(trx, principal.userId, 'share');
    const active = await this.sessions.lockActiveForChange(trx, principal.sessionId);
    if (!active) throw unauthenticated();
    return {
      linked,
      session: await this.#session(trx, principal.sessionId),
      expiresAt: active.expiresAt,
    };
  }

  /** The proof of this session, while it counts and its method is still linked. */
  #standing(
    linked: LinkedMethod[],
    session: { deletion_proved_at: Date | null; deletion_proof_identity_id: string | null },
    now: Date,
  ): { method: SignInMethod; at: Date } | null {
    const used = linked.find(({ id }) => id === session.deletion_proof_identity_id);
    const at = session.deletion_proved_at;
    return used && proofStands(at, now) ? { method: used.method, at } : null;
  }

  #session(db: Db, sessionId: string) {
    return db
      .selectFrom('sessions')
      .select([
        'identity_id',
        'authenticated_at',
        'deletion_proved_at',
        'deletion_proof_identity_id',
        'deletion_proof_latest',
      ])
      .where('id', '=', sessionId)
      .executeTakeFirstOrThrow();
  }
}

const answer = (method: SignInMethod, at: Date): DeletionProof => ({
  method,
  provedUntil: provedUntil(at).toISOString(),
});
