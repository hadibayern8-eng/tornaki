import type { ExpressionBuilder, Kysely, Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import {
  changeRefusal,
  isAddable,
  sameChange,
  type IdentityChangeRefusal,
  type IdentityChange,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { VerifiedIdentity } from '../auth/identity-provider.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { isUniqueViolation, unauthenticated } from '../errors.js';
import { consumeChangeProof, readChangeProof, standingProof } from './change-proof.js';
import { claimConfirmation, confirmationUsed } from './confirmations.js';
import { lockLinkedMethods, rowsOfMethod, type LinkedMethod } from './linked-methods.js';
import { recentlyAuthenticated } from './recent-auth.js';

/** Whether somebody can sign in with a linked method where this runs. */
export type Usable = (entry: LinkedMethod) => boolean;

export type LinkRefusal =
  | 'reauthentication_required'
  | 'sign_in_method_not_addable'
  | 'stale_credential'
  | 'confirmation_already_used'
  | 'identity_linked_to_another_account'
  | 'provider_already_linked';

export type LinkOutcome =
  | {
      ok: true;
      identity: { id: string; method: VerifiedIdentity['method']; linkedAt: Date };
      alreadyLinked: boolean;
    }
  | { ok: false; code: LinkRefusal };

export type UnlinkRefusal =
  'reauthentication_required' | Exclude<IdentityChangeRefusal, 'provider_already_linked'>;
export type UnlinkOutcome = { ok: true } | { ok: false; code: UnlinkRefusal };

/** By issuer and subject, or by the social account behind them; never by an email address or a name. */
const sameIdentity =
  ({ issuer, subject, upstream }: VerifiedIdentity) =>
  (eb: ExpressionBuilder<Database, 'linked_identities'>) =>
    eb.or([
      eb.and([eb('issuer', '=', issuer), eb('subject', '=', subject)]),
      ...(upstream
        ? [
            eb.and([
              eb('upstream_provider', '=', upstream.provider),
              eb('upstream_subject', '=', upstream.subject),
            ]),
          ]
        : []),
    ]);

/** The end of the session is absolute: renewing its tokens never moves it. */
type ActingSession = { authenticatedAt: Date; expiresAt: Date };

/** Ends the transaction without a trace of it; what was refused is recorded afterwards. */
class Refusal<Code extends string> extends Error {
  constructor(
    readonly code: Code,
    /** Whose account the identity belongs to: for the audit record, never for the answer. */
    readonly holder: string | null = null,
  ) {
    super(code);
  }
}

/**
 * Adding and removing sign-in methods (owner decision 77; docs/decisions/0005, section 10).
 *
 * Every decision is taken after all waiting is over: on rows that are locked, and by a clock read then. Lock order,
 * shared with everything else that takes these: the account's methods (`linked-methods.ts`), the sessions by their
 * identifier, the session's proof, the record of the confirmation. The proof is used up in the transaction that makes
 * the change, so a change that fails leaves it.
 */
export class IdentityChanges {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
    private readonly usable: Usable,
  ) {}

  /**
   * Link another identity to the signed-in account. Control of both is proved: of the account by a recent sign-in or
   * the proof for adding this provider, of the new identity by its own fresh confirmation, used once. An identity that
   * belongs to another account is never moved, and accounts are never merged.
   */
  async link(principal: Principal, identity: VerifiedIdentity): Promise<LinkOutcome> {
    try {
      return await this.db.transaction().execute((trx) => this.#link(trx, principal, identity));
    } catch (error) {
      // Another account linked the same identity at the same moment.
      const lost =
        isUniqueViolation(error, 'linked_identities_issuer_subject_key') ||
        isUniqueViolation(error, 'linked_identities_upstream_key');
      const refusal = lost ? new Refusal<LinkRefusal>('identity_linked_to_another_account') : error;
      if (!(refusal instanceof Refusal)) throw error;
      const code = refusal.code as LinkRefusal;
      await writeAudit(this.db, this.clock, {
        action: 'identity.link_refused',
        actorUserId: principal.userId,
        subjectUserId: code === 'identity_linked_to_another_account' ? refusal.holder : principal.userId,
        details: { sessionId: principal.sessionId, reason: code, method: identity.method },
      });
      return { ok: false, code };
    }
  }

  async #link(
    trx: Transaction<Database>,
    principal: Principal,
    identity: VerifiedIdentity,
  ): Promise<LinkOutcome> {
    const linked = await lockLinkedMethods(trx, principal.userId);
    const session = await this.#lockSession(trx, principal.sessionId);
    // Also when the account still has it under the subject of an earlier user pool: signing in with it moves that.
    const own = linked.find(
      (entry) =>
        (entry.issuer === identity.issuer && entry.subject === identity.subject) ||
        (identity.upstream !== null &&
          entry.upstream_provider === identity.upstream.provider &&
          entry.upstream_subject === identity.upstream.subject),
    );
    if (own) {
      // The answer to a repeated request whose first answer was lost. It changes and allows nothing, so it asks for
      // nothing and uses nothing up.
      const { linked_at: linkedAt } = await trx
        .selectFrom('linked_identities')
        .select('linked_at')
        .where('id', '=', own.id)
        .executeTakeFirstOrThrow();
      return { ok: true, identity: { id: own.id, method: own.method, linkedAt }, alreadyLinked: true };
    }
    if (!isAddable(identity.method)) throw new Refusal<LinkRefusal>('sign_in_method_not_addable');
    const change: IdentityChange = { operation: 'add', method: identity.method };
    const allowed = await this.#allowed(trx, principal.sessionId, session, linked, change);
    const judge = () => {
      const now = this.clock.now();
      if (!allowed(now)) throw new Refusal<LinkRefusal>('reauthentication_required');
      if (!recentlyAuthenticated(identity.authenticatedAt, now))
        throw new Refusal<LinkRefusal>('stale_credential');
      return now;
    };
    const now = judge();

    if (await confirmationUsed(trx, principal.userId, identity))
      throw new Refusal<LinkRefusal>('confirmation_already_used');
    if (await this.#removedSince(trx, identity)) throw new Refusal<LinkRefusal>('stale_credential');
    const holder = await this.#holder(trx, identity);
    if (holder) throw new Refusal<LinkRefusal>('identity_linked_to_another_account', holder);
    if (changeRefusal(this.#states(linked), change))
      throw new Refusal<LinkRefusal>('provider_already_linked');

    const added = await trx
      .insertInto('linked_identities')
      .values({
        user_id: principal.userId,
        method: identity.method,
        issuer: identity.issuer,
        subject: identity.subject,
        upstream_provider: identity.upstream?.provider ?? null,
        upstream_subject: identity.upstream?.subject ?? null,
        linked_at: now,
      })
      .returning(['id', 'method', 'linked_at'])
      .executeTakeFirstOrThrow();
    // The unique index may have waited for another account that then gave the identity up.
    judge();
    if (
      !(await claimConfirmation(trx, {
        userId: principal.userId,
        sessionId: principal.sessionId,
        identity,
        now,
        use: 'identity_added',
      }))
    )
      throw new Refusal<LinkRefusal>('confirmation_already_used');
    await consumeChangeProof(trx, principal.sessionId, change);
    await writeAudit(trx, this.clock, {
      action: 'identity.linked',
      actorUserId: principal.userId,
      subjectUserId: principal.userId,
      details: { sessionId: principal.sessionId, identityId: added.id, method: added.method },
    });
    return {
      ok: true,
      identity: { id: added.id, method: added.method, linkedAt: added.linked_at },
      alreadyLinked: false,
    };
  }

  /**
   * Remove one sign-in method and end every session opened with it, this one too when it is among them. A usable
   * method always stays; a number kept only as a contact is none. WhatsApp cannot be removed yet (decision 77, D5).
   */
  async unlink(principal: Principal, identityId: string): Promise<UnlinkOutcome> {
    const change: IdentityChange = { operation: 'remove', identityId };
    try {
      await this.db.transaction().execute((trx) => this.#unlink(trx, principal, change));
      return { ok: true };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      const code = error.code as UnlinkRefusal;
      await writeAudit(this.db, this.clock, {
        action: 'identity.unlink_refused',
        actorUserId: principal.userId,
        subjectUserId: principal.userId,
        details: { sessionId: principal.sessionId, reason: code },
      });
      return { ok: false, code };
    }
  }

  async #unlink(
    trx: Transaction<Database>,
    principal: Principal,
    change: Extract<IdentityChange, { operation: 'remove' }>,
  ): Promise<void> {
    const linked = await lockLinkedMethods(trx, principal.userId);
    const target = linked.find(({ id }) => id === change.identityId);
    const rows = target ? await rowsOfMethod(trx, principal.userId, target) : [];
    // No sign-in with this method can open another meanwhile: it needs the row locked above.
    await this.sessions.lockForRevocation(trx, { id: principal.sessionId, identityIds: rows });
    const session = await this.#lockSession(trx, principal.sessionId);
    // Before the question who is asking: after a lost answer the method is gone and its proof used up, and "no such
    // method" is then the truth.
    const refused = changeRefusal(this.#states(linked), change);
    if (refused || !target)
      throw new Refusal<UnlinkRefusal>((refused as UnlinkRefusal | null) ?? 'identity_not_found');
    const allowed = await this.#allowed(trx, principal.sessionId, session, linked, change);
    const now = this.clock.now();
    if (!allowed(now)) throw new Refusal<UnlinkRefusal>('reauthentication_required');

    await trx
      .updateTable('linked_identities')
      .set({ unlinked_at: now })
      .where('id', '=', target.id)
      .execute();
    const ended = await trx
      .updateTable('sessions')
      .set({ revoked_at: now, revoke_reason: 'identity_unlinked' })
      .where('identity_id', 'in', rows)
      .where('revoked_at', 'is', null)
      .returning('id')
      .execute();
    await consumeChangeProof(trx, principal.sessionId, change);
    await writeAudit(trx, this.clock, {
      action: 'identity.unlinked',
      actorUserId: principal.userId,
      subjectUserId: principal.userId,
      details: {
        sessionId: principal.sessionId,
        identityId: target.id,
        method: target.method,
        sessionsRevoked: ended.length,
        ownSession: ended.some(({ id }) => id === principal.sessionId),
      },
    });
  }

  /** The acting session, locked and alive, and when it was signed in. */
  async #lockSession(trx: Transaction<Database>, sessionId: string): Promise<ActingSession> {
    const session = await this.sessions.lockActiveForChange(trx, sessionId);
    if (!session) throw unauthenticated();
    return session;
  }

  /**
   * What allows this change, to be asked at a moment: a recent sign-in, or the proof given for exactly this one.
   * Neither counts in a session that has ended by then.
   */
  async #allowed(
    trx: Transaction<Database>,
    sessionId: string,
    session: ActingSession,
    linked: LinkedMethod[],
    change: IdentityChange,
  ): Promise<(now: Date) => boolean> {
    const row = await readChangeProof(trx, sessionId);
    return (now) => {
      if (session.expiresAt <= now) throw unauthenticated();
      if (recentlyAuthenticated(session.authenticatedAt, now)) return true;
      const standing = standingProof(row, linked, now);
      return standing !== null && sameChange(standing.change, change);
    };
  }

  #states(linked: LinkedMethod[]) {
    return linked.map((entry) => ({ id: entry.id, method: entry.method, usable: this.usable(entry) }));
  }

  /** The account this identity belongs to; its own was looked at before. */
  async #holder(trx: Transaction<Database>, identity: VerifiedIdentity): Promise<string | null> {
    const row = await trx
      .selectFrom('linked_identities')
      .select('user_id')
      .where('unlinked_at', 'is', null)
      .where(sameIdentity(identity))
      .executeTakeFirst();
    return row?.user_id ?? null;
  }

  /** A removal is later than this confirmation: only a new one may bring the method back. */
  async #removedSince(trx: Transaction<Database>, identity: VerifiedIdentity): Promise<boolean> {
    const row = await trx
      .selectFrom('linked_identities')
      .select('id')
      .where('unlinked_at', '>', identity.authenticatedAt)
      .where(sameIdentity(identity))
      .executeTakeFirst();
    return row !== undefined;
  }
}
