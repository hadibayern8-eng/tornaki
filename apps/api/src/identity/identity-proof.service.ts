import type { Kysely, Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import {
  PROOF_METHODS,
  changeRefusal,
  judgeProof,
  maskPhone,
  proofStands,
  provedUntil,
  sameChange,
  type IdentityChangeRefusal,
  type EligibleMethod,
  type IdentityChange,
} from '@tornaki/domain';
import type { IdentityProofResponse, IdentityProofStatusResponse } from '@tornaki/contracts';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { IdentityProvider, SignInMethod, VerifiedIdentity } from '../auth/identity-provider.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { unauthenticated } from '../errors.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { changeColumns, readChangeProof, standingProof, type StandingProof } from './change-proof.js';
import { claimConfirmation } from './confirmations.js';
import type { Usable } from './identity-changes.js';
import { linkedMethods, methodInUse, signInNumber, type LinkedMethod } from './linked-methods.js';
import type { ConfirmOutcome, PhoneVerificationService, StartOutcome } from './phone.service.js';
import { recentlyAuthenticated } from './recent-auth.js';

/** Why a confirmation gives no proof: whose it is, how old it is, or that the change itself is not possible. */
type Noted =
  | { ok: true; proof: IdentityProofResponse }
  | { ok: false; code: 'identity_not_linked' | 'stale_credential' }
  | { ok: false; code: IdentityChangeRefusal };

export type ProveChangeOutcome =
  | Noted
  | { ok: false; code: 'invalid_credential' | 'identity_provider_unavailable' }
  | { ok: false; code: 'rate_limited'; retryAfterSeconds: number };

/**
 * Proving who you are for one change of the sign-in methods (owner decision 77; docs/decisions/0005, section 10). A
 * signed-in customer names the change and confirms with a method already linked to this account. The proof belongs to
 * this session and that change, counts for ten minutes from the authentication, and is used up by the change
 * (`identity-changes.ts`). It never touches the session's sign-in time or the deletion proof, and neither can stand in
 * for it. A session holds one: a newer proof replaces the one before it, whatever change that named.
 *
 * What a confirmation is, when it counts and that it is used once are the rules of the deletion proof (decisions 75
 * and 75C): `judgeProof` and `confirmations.ts`. Lock order: a code, the methods (shared), the session, the record of
 * the confirmation.
 */
export class IdentityProofService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
    private readonly provider: IdentityProvider,
    private readonly phones: PhoneVerificationService,
    private readonly limiter: PostgresRateLimiter,
    private readonly usable: Usable,
  ) {}

  /** The methods that can confirm, that of this sign-in first, and the proof of this session that stands. */
  async describe(principal: Principal): Promise<IdentityProofStatusResponse> {
    const linked = await linkedMethods(this.db, principal.userId);
    const current = await methodInUse(this.db, principal.sessionId);
    const phone = await signInNumber(this.db, linked, principal.userId, current);
    const used = linked.find(({ id }) => id === current)?.method;
    const now = this.clock.now();
    const standing = standingProof(await readChangeProof(this.db, principal.sessionId), linked, now);
    return {
      methods: PROOF_METHODS.filter((method) => linked.some((entry) => entry.method === method))
        .sort((a, b) => Number(b === used) - Number(a === used))
        .flatMap((method): EligibleMethod[] => {
          if (method !== 'phone') return [{ method }];
          return phone ? [{ method, maskedPhone: maskPhone(phone.e164) }] : [];
        }),
      recentlyAuthenticated: recentlyAuthenticated(principal.authenticatedAt, now),
      proof: standing && answer(standing),
    };
  }

  /** Confirm with a provider: its credential must belong to a method of this account, and be fresh. */
  async prove(
    principal: Principal,
    input: { change: IdentityChange; credential: string },
  ): Promise<ProveChangeOutcome> {
    const decision = await this.limiter.consume(LIMITS.identityProof(principal.userId));
    if (!decision.allowed)
      return { ok: false, code: 'rate_limited', retryAfterSeconds: decision.retryAfterSeconds };
    const verified = await this.provider.verify(input.credential);
    if (!verified.ok) {
      return verified.reason === 'provider_unavailable'
        ? { ok: false, code: 'identity_provider_unavailable' }
        : { ok: false, code: 'invalid_credential' };
    }
    const { issuer, subject, method } = verified.identity;
    return this.db.transaction().execute((trx) =>
      this.#note(trx, principal, input.change, {
        // By issuer and subject, never by an email address or a name.
        matches: (entry) => entry.issuer === issuer && entry.subject === subject,
        by: verified.identity,
        method,
      }),
    );
  }

  /** Send a code to the account's own sign-in number. The caller names no number, and a contact number never counts. */
  async startPhone(
    principal: Principal,
    input: { change: IdentityChange; locale: 'en' | 'ar'; ip: string },
  ): Promise<
    StartOutcome | { ok: false; code: 'identity_not_linked' } | { ok: false; code: IdentityChangeRefusal }
  > {
    const linked = await linkedMethods(this.db, principal.userId);
    const phone = await signInNumber(
      this.db,
      linked,
      principal.userId,
      await methodInUse(this.db, principal.sessionId),
    );
    if (!phone) return { ok: false, code: 'identity_not_linked' };
    // No message is sent for a change that cannot be made. It is judged again when the code is checked.
    const refused = this.#refusal(linked, input.change);
    if (refused) return { ok: false, code: refused };
    return this.phones.start({
      purpose: 'identity_change',
      change: input.change,
      phone: phone.e164,
      locale: input.locale,
      userId: principal.userId,
      sessionId: principal.sessionId,
      identityId: phone.identityId,
      ip: input.ip,
    });
  }

  /** Check the code. It proves the change it was asked for, in the transaction that uses it up. */
  async confirmPhone(
    principal: Principal,
    input: { challengeId: string; code: string; ip: string },
  ): Promise<Extract<ConfirmOutcome, { ok: false }> | Noted> {
    let noted: Noted | undefined;
    const outcome = await this.phones.confirm({
      purpose: 'identity_change',
      challengeId: input.challengeId,
      code: input.code,
      userId: principal.userId,
      sessionId: principal.sessionId,
      ip: input.ip,
      prove: async (trx, identityId, change) => {
        if (!change) throw new Error('A code for a change names it');
        noted = await this.#note(trx, principal, change, {
          matches: ({ id }) => id === identityId,
          by: 'code',
          method: 'phone',
        });
        return noted.ok;
      },
    });
    // A proof that was noted counts only if the code still did at the end: otherwise it was taken back with it.
    return noted && noted.ok === outcome.ok ? noted : (outcome as Extract<ConfirmOutcome, { ok: false }>);
  }

  async #note(
    trx: Transaction<Database>,
    principal: Principal,
    change: IdentityChange,
    given: { matches: (entry: LinkedMethod) => boolean; by: VerifiedIdentity | 'code'; method: SignInMethod },
  ): Promise<Noted> {
    const noted = await this.#judge(trx, principal, change, given);
    if (noted.ok && !noted.isNew) return { ok: true, proof: noted.proof };
    await writeAudit(trx, this.clock, {
      action: noted.ok ? 'identity.change_proof_given' : 'identity.change_proof_refused',
      actorUserId: principal.userId,
      subjectUserId: principal.userId,
      // Says nothing about whose method it is.
      details: {
        sessionId: principal.sessionId,
        method: given.method,
        operation: change.operation,
        ...(!noted.ok && { reason: noted.code }),
      },
    });
    return noted.ok ? { ok: true, proof: noted.proof } : noted;
  }

  async #judge(
    trx: Transaction<Database>,
    principal: Principal,
    change: IdentityChange,
    { matches, by }: { matches: (entry: LinkedMethod) => boolean; by: VerifiedIdentity | 'code' },
  ): Promise<{ ok: true; proof: IdentityProofResponse; isNew: boolean } | Extract<Noted, { ok: false }>> {
    const linked = await linkedMethods(trx, principal.userId, 'share');
    const session = await this.sessions.lockActiveForChange(trx, principal.sessionId);
    if (!session) throw unauthenticated();
    // Read after the locks: a wait for them counts.
    const row = await readChangeProof(trx, principal.sessionId);
    const now = this.clock.now();

    const used = linked.find(matches);
    if (!used) return { ok: false, code: 'identity_not_linked' };
    const refused = this.#refusal(linked, change);
    if (refused) return { ok: false, code: refused };

    const standing = standingProof(row, linked, now);
    const latest = row?.latest ?? null;
    // A code can be used once, so it is always a new authentication, also right after one whose provider's clock
    // ran a little ahead.
    const at =
      by === 'code' ? new Date(Math.max(now.getTime(), (latest?.getTime() ?? 0) + 1)) : by.authenticatedAt;
    const next = judgeProof({ provedAt: standing?.at ?? null, latest }, at, now);
    const isNew =
      typeof next === 'object' &&
      (by === 'code' ||
        (await claimConfirmation(trx, {
          userId: principal.userId,
          sessionId: principal.sessionId,
          identity: by,
          now,
          use: 'identity_change',
        })) === null);
    // The record may have waited for the same confirmation in another session: what is answered counts now.
    const settled = this.clock.now();
    if (session.expiresAt <= settled) throw unauthenticated();
    if (!isNew) {
      // An earlier or repeated confirmation. The proof that stands answers it unchanged, but only for its own change:
      // presenting it again for another one never moves the proof there.
      const stands = standingProof(row, linked, settled);
      return stands && next !== 'refused' && sameChange(stands.change, change)
        ? { ok: true, proof: answer(stands), isNew: false }
        : { ok: false, code: 'stale_credential' };
    }
    if (!proofStands(next.provedAt, settled)) return { ok: false, code: 'stale_credential' };
    const proof = {
      ...changeColumns(change),
      proved_at: next.provedAt,
      proof_identity_id: used.id,
      latest: next.latest,
    };
    await trx
      .insertInto('identity_change_proofs')
      .values({ session_id: principal.sessionId, ...proof })
      .onConflict((conflict) => conflict.column('session_id').doUpdateSet(proof))
      .execute();
    return { ok: true, proof: answer({ change, method: used.method, at: next.provedAt }), isNew: true };
  }

  #refusal(linked: LinkedMethod[], change: IdentityChange): IdentityChangeRefusal | null {
    return changeRefusal(
      linked.map((entry) => ({ id: entry.id, method: entry.method, usable: this.usable(entry) })),
      change,
    );
  }
}

const answer = ({ change, method, at }: StandingProof): IdentityProofResponse => ({
  method,
  change,
  provedUntil: provedUntil(at).toISOString(),
});
