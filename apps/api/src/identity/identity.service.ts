import { sql, type Kysely, type Transaction } from 'kysely';
import { FAKE_IDENTITY_ISSUER, type Database } from '@tornaki/db';
import { maskPhone } from '@tornaki/domain';
import type { MeResponse, StaffAssignment } from '@tornaki/contracts';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { VerifiedIdentity } from '../auth/identity-provider.js';
import {
  SESSION_POLICY,
  type ClientKind,
  type IssuedSession,
  type Principal,
  type SessionService,
} from '../auth/session.service.js';
import { isUniqueViolation, unauthenticated } from '../errors.js';

export type SignInOutcome =
  | {
      ok: true;
      userId: string;
      displayName: string | null;
      identityId: string;
      accountCreated: boolean;
      session: IssuedSession;
    }
  | { ok: false; code: 'account_disabled' | 'phone_in_use' | 'identity_conflict' };

export type LinkOutcome =
  | {
      ok: true;
      identity: { id: string; method: VerifiedIdentity['method']; linkedAt: Date };
      alreadyLinked: boolean;
    }
  | {
      ok: false;
      code:
        | 'reauthentication_required'
        | 'stale_credential'
        | 'identity_linked_to_another_account'
        | 'phone_in_use'
        | 'phone_mismatch';
    };

export type UnlinkOutcome =
  { ok: true } | { ok: false; code: 'reauthentication_required' | 'not_found' | 'last_identity' };

export type ReleasePhoneOutcome =
  | { ok: true; released: boolean }
  | { ok: false; code: 'reauthentication_required' | 'phone_is_sign_in_identity' };

type Db = Kysely<Database> | Transaction<Database>;

/**
 * Serialize every writer of one phone number for the rest of the transaction, so the
 * "is this number held by another active identity?" check cannot race. The partial unique
 * index on verified_phones stays the final guard.
 */
export async function lockPhone(trx: Transaction<Database>, e164: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`phone:${e164}`}, 0))`.execute(trx);
}

/** Serialize changes to one user's verified number (a user holds at most one). */
export async function lockUserPhone(trx: Transaction<Database>, userId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`user-phone:${userId}`}, 0))`.execute(trx);
}

export function recentlyAuthenticated(at: Date, now: Date): boolean {
  return now.getTime() - at.getTime() <= SESSION_POLICY.recentAuthMs;
}

/**
 * Canonical users and their provider identities. Accounts are matched only by
 * provider issuer and subject (or the upstream social identity during pool recovery),
 * never by email or display name.
 */
export class IdentityService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
  ) {}

  async signIn(identity: VerifiedIdentity, clientKind: ClientKind): Promise<SignInOutcome> {
    // A concurrent first sign-in of the same identity loses the unique race; the retry
    // then finds the identity the winner created and signs into the same account.
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.db.transaction().execute((trx) => this.#signIn(trx, identity, clientKind));
      } catch (error) {
        if (attempt < 2 && isUniqueViolation(error)) continue;
        throw error;
      }
    }
  }

  async #signIn(
    trx: Transaction<Database>,
    identity: VerifiedIdentity,
    clientKind: ClientKind,
  ): Promise<SignInOutcome> {
    const now = this.clock.now();
    if (identity.verifiedPhone) await lockPhone(trx, identity.verifiedPhone);

    let existing = await this.#activeIdentity(trx, identity.issuer, identity.subject);

    if (!existing && identity.upstream) {
      const sameUpstream = await trx
        .selectFrom('linked_identities')
        .select(['id', 'user_id', 'issuer'])
        .where('upstream_provider', '=', identity.upstream.provider)
        .where('upstream_subject', '=', identity.upstream.subject)
        .where('unlinked_at', 'is', null)
        .forUpdate()
        .executeTakeFirst();
      if (sameUpstream && sameUpstream.issuer === identity.issuer) {
        await writeAudit(trx, this.clock, {
          action: 'identity.sign_in_refused',
          subjectUserId: sameUpstream.user_id,
          details: { reason: 'identity_conflict', method: identity.method },
        });
        return { ok: false, code: 'identity_conflict' };
      }
      if (sameUpstream) {
        // A rebuilt pool issued a new subject for a known social identity: move the
        // mapping to the new issuer and subject (business flow, launch answer 5).
        await trx
          .updateTable('linked_identities')
          .set({ unlinked_at: now })
          .where('id', '=', sameUpstream.id)
          .execute();
        await trx
          .insertInto('linked_identities')
          .values({
            user_id: sameUpstream.user_id,
            method: identity.method,
            issuer: identity.issuer,
            subject: identity.subject,
            upstream_provider: identity.upstream.provider,
            upstream_subject: identity.upstream.subject,
            linked_at: now,
          })
          .execute();
        await writeAudit(trx, this.clock, {
          action: 'identity.reconciled',
          actorUserId: sameUpstream.user_id,
          subjectUserId: sameUpstream.user_id,
          details: { method: identity.method },
        });
        existing = await this.#activeIdentity(trx, identity.issuer, identity.subject);
      }
    }

    if (existing) {
      if (existing.status !== 'active') return { ok: false, code: 'account_disabled' };
      if (identity.verifiedPhone) await this.#adoptProviderPhone(trx, existing.user_id, identity);
      await trx
        .updateTable('linked_identities')
        .set({ last_sign_in_at: now })
        .where('id', '=', existing.id)
        .execute();
      const session = await this.sessions.issue(
        {
          userId: existing.user_id,
          identityId: existing.id,
          clientKind,
          authenticatedAt: identity.authenticatedAt,
        },
        trx,
      );
      return {
        ok: true,
        userId: existing.user_id,
        displayName: existing.display_name,
        identityId: existing.id,
        accountCreated: false,
        session,
      };
    }

    // A new account. A phone sign-in may not take a number another account has verified.
    if (identity.verifiedPhone) {
      const holder = await this.#activePhoneHolder(trx, identity.verifiedPhone);
      if (holder) {
        await writeAudit(trx, this.clock, {
          action: 'identity.sign_in_refused',
          subjectUserId: holder,
          details: { reason: 'phone_in_use', phone: maskPhone(identity.verifiedPhone) },
        });
        return { ok: false, code: 'phone_in_use' };
      }
    }

    const user = await trx
      .insertInto('users')
      .values({ display_name: identity.displayName, is_synthetic: identity.issuer === FAKE_IDENTITY_ISSUER })
      .returning(['id', 'display_name'])
      .executeTakeFirstOrThrow();
    const linked = await trx
      .insertInto('linked_identities')
      .values({
        user_id: user.id,
        method: identity.method,
        issuer: identity.issuer,
        subject: identity.subject,
        upstream_provider: identity.upstream?.provider ?? null,
        upstream_subject: identity.upstream?.subject ?? null,
        linked_at: now,
        last_sign_in_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (identity.verifiedPhone) {
      await trx
        .insertInto('verified_phones')
        .values({
          user_id: user.id,
          e164: identity.verifiedPhone,
          verified_via: identity.issuer === FAKE_IDENTITY_ISSUER ? 'whatsapp_code' : 'provider_claim',
          verified_at: now,
        })
        .execute();
    }
    await writeAudit(trx, this.clock, {
      action: 'user.created',
      actorUserId: user.id,
      subjectUserId: user.id,
      details: { method: identity.method },
    });
    const session = await this.sessions.issue(
      { userId: user.id, identityId: linked.id, clientKind, authenticatedAt: identity.authenticatedAt },
      trx,
    );
    return {
      ok: true,
      userId: user.id,
      displayName: user.display_name,
      identityId: linked.id,
      accountCreated: true,
      session,
    };
  }

  /**
   * Link another identity to the signed-in account. Proof of control of both identities:
   * the current session must be recently authenticated, and the new identity is proved by a
   * fresh credential. An identity that belongs to another account is never moved or merged.
   */
  async link(principal: Principal, identity: VerifiedIdentity): Promise<LinkOutcome> {
    const now = this.clock.now();
    if (!recentlyAuthenticated(principal.authenticatedAt, now))
      return { ok: false, code: 'reauthentication_required' };
    if (!recentlyAuthenticated(identity.authenticatedAt, now)) return { ok: false, code: 'stale_credential' };

    try {
      return await this.db.transaction().execute(async (trx): Promise<LinkOutcome> => {
        if (identity.verifiedPhone) {
          await lockUserPhone(trx, principal.userId);
          await lockPhone(trx, identity.verifiedPhone);
        }
        // A sign-out, revoke-all, unlink of this session's identity or user disable that
        // commits first stops the link; one that starts later waits for it.
        await this.requireActiveSession(trx, principal.sessionId);
        const existing = await this.#activeIdentity(trx, identity.issuer, identity.subject);
        if (existing && existing.user_id === principal.userId) {
          return {
            ok: true,
            identity: { id: existing.id, method: existing.method, linkedAt: existing.linked_at },
            alreadyLinked: true,
          };
        }
        const upstreamHolder = identity.upstream
          ? await trx
              .selectFrom('linked_identities')
              .select('user_id')
              .where('upstream_provider', '=', identity.upstream.provider)
              .where('upstream_subject', '=', identity.upstream.subject)
              .where('unlinked_at', 'is', null)
              .executeTakeFirst()
          : undefined;
        if (existing || (upstreamHolder && upstreamHolder.user_id !== principal.userId)) {
          await writeAudit(trx, this.clock, {
            action: 'identity.link_refused',
            actorUserId: principal.userId,
            subjectUserId: existing?.user_id ?? upstreamHolder?.user_id ?? null,
            details: { reason: 'identity_linked_to_another_account', method: identity.method },
          });
          return { ok: false, code: 'identity_linked_to_another_account' };
        }

        if (identity.verifiedPhone) {
          const holder = await this.#activePhoneHolder(trx, identity.verifiedPhone);
          if (holder && holder !== principal.userId) return { ok: false, code: 'phone_in_use' };
          const own = await this.#activePhone(trx, principal.userId);
          if (own && own.e164 !== identity.verifiedPhone) return { ok: false, code: 'phone_mismatch' };
          if (!own) {
            await trx
              .insertInto('verified_phones')
              .values({
                user_id: principal.userId,
                e164: identity.verifiedPhone,
                verified_via: 'provider_claim',
                verified_at: now,
              })
              .execute();
          }
        }

        const linked = await trx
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
        await writeAudit(trx, this.clock, {
          action: 'identity.linked',
          actorUserId: principal.userId,
          subjectUserId: principal.userId,
          details: { identityId: linked.id, method: linked.method },
        });
        return {
          ok: true,
          identity: { id: linked.id, method: linked.method, linkedAt: linked.linked_at },
          alreadyLinked: false,
        };
      });
    } catch (error) {
      // A concurrent link of the same identity by another account won the race.
      if (
        isUniqueViolation(error, 'linked_identities_issuer_subject_key') ||
        isUniqueViolation(error, 'linked_identities_upstream_key')
      ) {
        return { ok: false, code: 'identity_linked_to_another_account' };
      }
      if (isUniqueViolation(error, 'verified_phones_active_number_key'))
        return { ok: false, code: 'phone_in_use' };
      throw error;
    }
  }

  /** Remove one sign-in identity. The last one cannot be removed. Its sessions are revoked. */
  async unlink(principal: Principal, identityId: string): Promise<UnlinkOutcome> {
    if (!recentlyAuthenticated(principal.authenticatedAt, this.clock.now())) {
      return { ok: false, code: 'reauthentication_required' };
    }
    return this.db.transaction().execute(async (trx): Promise<UnlinkOutcome> => {
      const identities = await trx
        .selectFrom('linked_identities')
        .select(['id', 'method'])
        .where('user_id', '=', principal.userId)
        .where('unlinked_at', 'is', null)
        .forUpdate()
        .execute();
      // After the identity rows: two concurrent unlinks serialize on them first, so neither
      // holds its session lock while waiting for the other (no deadlock).
      await this.requireActiveSession(trx, principal.sessionId);
      const target = identities.find((row) => row.id === identityId);
      if (!target) return { ok: false, code: 'not_found' };
      if (identities.length < 2) return { ok: false, code: 'last_identity' };
      const now = this.clock.now();
      await trx
        .updateTable('linked_identities')
        .set({ unlinked_at: now })
        .where('id', '=', identityId)
        .execute();
      await trx
        .updateTable('sessions')
        .set({ revoked_at: now, revoke_reason: 'identity_unlinked' })
        .where('identity_id', '=', identityId)
        .where('revoked_at', 'is', null)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'identity.unlinked',
        actorUserId: principal.userId,
        subjectUserId: principal.userId,
        details: { identityId, method: target.method },
      });
      return { ok: true };
    });
  }

  /**
   * Release the account's verified number. Refused while the number is also the account's
   * phone sign-in identity, so a recycled number can never sign in to this account.
   */
  async releasePhone(principal: Principal): Promise<ReleasePhoneOutcome> {
    if (!recentlyAuthenticated(principal.authenticatedAt, this.clock.now())) {
      return { ok: false, code: 'reauthentication_required' };
    }
    return this.db.transaction().execute(async (trx): Promise<ReleasePhoneOutcome> => {
      const phone = await this.#activePhone(trx, principal.userId);
      if (!phone) return { ok: true, released: false };
      await lockPhone(trx, phone.e164);
      await this.requireActiveSession(trx, principal.sessionId);
      if (await this.#hasPhoneIdentity(trx, principal.userId, phone.e164)) {
        return { ok: false, code: 'phone_is_sign_in_identity' };
      }
      await trx
        .updateTable('verified_phones')
        .set({ status: 'released', released_at: this.clock.now(), release_reason: 'user_released' })
        .where('id', '=', phone.id)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'phone.released',
        actorUserId: principal.userId,
        subjectUserId: principal.userId,
        details: { phone: maskPhone(phone.e164), reason: 'user_released' },
      });
      return { ok: true, released: true };
    });
  }

  async me(userId: string): Promise<MeResponse> {
    const user = await this.db
      .selectFrom('users')
      .select(['id', 'display_name'])
      .where('id', '=', userId)
      .executeTakeFirstOrThrow();
    const identities = await this.db
      .selectFrom('linked_identities')
      .select(['id', 'method', 'linked_at'])
      .where('user_id', '=', userId)
      .where('unlinked_at', 'is', null)
      .orderBy('linked_at')
      .orderBy('id')
      .execute();
    const phone = await this.#activePhone(this.db, userId);
    return {
      user: { id: user.id, displayName: user.display_name },
      identities: identities.map((row) => ({
        id: row.id,
        method: row.method,
        linkedAt: row.linked_at.toISOString(),
      })),
      phone: phone ? { masked: maskPhone(phone.e164), verifiedAt: phone.verified_at.toISOString() } : null,
      assignments: await this.activeAssignments(userId),
    };
  }

  async activeAssignments(userId: string): Promise<StaffAssignment[]> {
    const rows = await this.db
      .selectFrom('role_assignments as a')
      .innerJoin('retailers as r', 'r.id', 'a.retailer_id')
      .leftJoin('shops as s', (join) =>
        join.onRef('s.id', '=', 'a.shop_id').onRef('s.retailer_id', '=', 'a.retailer_id'),
      )
      .select([
        'a.id',
        'a.role',
        'a.granted_at',
        'r.id as retailer_id',
        'r.legal_name',
        's.id as shop_id',
        's.name as shop_name',
      ])
      .where('a.user_id', '=', userId)
      .where('a.status', '=', 'active')
      .orderBy('r.legal_name')
      .orderBy('s.name')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      role: row.role,
      retailer: { id: row.retailer_id, name: row.legal_name },
      shop: row.shop_id && row.shop_name ? { id: row.shop_id, name: row.shop_name } : null,
      grantedAt: row.granted_at.toISOString(),
    }));
  }

  async #activeIdentity(trx: Db, issuer: string, subject: string) {
    return trx
      .selectFrom('linked_identities as i')
      .innerJoin('users as u', 'u.id', 'i.user_id')
      .select(['i.id', 'i.user_id', 'i.method', 'i.linked_at', 'u.status', 'u.display_name'])
      .where('i.issuer', '=', issuer)
      .where('i.subject', '=', subject)
      .where('i.unlinked_at', 'is', null)
      .executeTakeFirst();
  }

  async #activePhone(trx: Db, userId: string) {
    return trx
      .selectFrom('verified_phones')
      .select(['id', 'e164', 'verified_at'])
      .where('user_id', '=', userId)
      .where('status', '=', 'active')
      .executeTakeFirst();
  }

  async #activePhoneHolder(trx: Db, e164: string): Promise<string | undefined> {
    const row = await trx
      .selectFrom('verified_phones')
      .select('user_id')
      .where('e164', '=', e164)
      .where('status', '=', 'active')
      .executeTakeFirst();
    return row?.user_id;
  }

  /**
   * Whether the account signs in with this number. The local fake carries the number in
   * the subject; a provider's phone identity is bound to the account's verified number.
   */
  async #hasPhoneIdentity(trx: Db, userId: string, e164: string): Promise<boolean> {
    const rows = await trx
      .selectFrom('linked_identities')
      .select(['issuer', 'subject'])
      .where('user_id', '=', userId)
      .where('method', '=', 'phone')
      .where('unlinked_at', 'is', null)
      .execute();
    return rows.some((row) => (row.issuer === FAKE_IDENTITY_ISSUER ? row.subject === `phone:${e164}` : true));
  }

  /**
   * Record a provider-verified number on an existing account that has none yet. If another
   * account holds the number, nothing is recorded: the sign-in itself still succeeds.
   */
  async #adoptProviderPhone(
    trx: Transaction<Database>,
    userId: string,
    identity: VerifiedIdentity,
  ): Promise<void> {
    if (!identity.verifiedPhone) return;
    const own = await this.#activePhone(trx, userId);
    if (own) return;
    const holder = await this.#activePhoneHolder(trx, identity.verifiedPhone);
    if (holder) return;
    await trx
      .insertInto('verified_phones')
      .values({
        user_id: userId,
        e164: identity.verifiedPhone,
        verified_via: identity.issuer === FAKE_IDENTITY_ISSUER ? 'whatsapp_code' : 'provider_claim',
        verified_at: this.clock.now(),
      })
      .execute();
  }

  /** Lock the acting session inside a protected write; see SessionService.lockActive. */
  async requireActiveSession(trx: Transaction<Database>, sessionId: string): Promise<void> {
    if (!(await this.sessions.lockActive(trx, sessionId))) throw unauthenticated();
  }

  /** Exposed for the phone service, which shares the phone-identity rule. */
  hasPhoneIdentity(trx: Db, userId: string, e164: string): Promise<boolean> {
    return this.#hasPhoneIdentity(trx, userId, e164);
  }
}
