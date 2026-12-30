import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Kysely, Transaction } from 'kysely';
import type { Database, SessionRevokeReason } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { AuthMode } from '../config.js';
import { detachSessionDevices } from '../preferences/devices.js';

/**
 * Platform-owned, server-revocable sessions (business flow: "Keep short-lived credentials,
 * server-revocable sessions and retailer-role authorization in the API").
 * Lifetimes: docs/decisions/0005-identity-sessions-and-phone-verification.md.
 */
export const SESSION_POLICY = {
  accessTtlMs: 15 * 60 * 1000,
  idleMs: 7 * 24 * 60 * 60 * 1000,
  absoluteMs: 30 * 24 * 60 * 60 * 1000,
  /** Linking or unlinking identities needs a sign-in this recent. */
  recentAuthMs: 10 * 60 * 1000,
  /** An MFA verification counts for owner actions for this long, then must be repeated. */
  mfaFreshMs: 12 * 60 * 60 * 1000,
  /**
   * Refreshes allowed in one session. Bounds the retired-token rows a session can create:
   * one refresh every 15 minutes for 30 days is 2,880, so this leaves room for page reloads.
   */
  maxRefreshes: 10_000,
} as const;

export type ClientKind = 'web' | 'mobile';

export interface Principal {
  sessionId: string;
  userId: string;
  displayName: string | null;
  clientKind: ClientKind;
  authMode: AuthMode;
  mfaVerified: boolean;
  authenticatedAt: Date;
  activeShop: { retailerId: string; shopId: string } | null;
}

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  csrfToken: string | null;
  accessExpiresAt: Date;
  expiresAt: Date;
}

export interface RefreshedSession {
  issued: IssuedSession;
  clientKind: ClientKind;
  user: { id: string; displayName: string | null };
}

export type AuthenticateResult =
  | { ok: true; principal: Principal; csrfDigest: string | null }
  | { ok: false; code: 'unauthenticated' | 'session_expired' };

const ACCESS_PREFIX = 'tka_';
const REFRESH_PREFIX = 'tkr_';
const CSRF_PREFIX = 'tkc_';
const TOKEN_SHAPE = /^tk[arc]_[A-Za-z0-9_-]{43}$/;

export function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function newToken(prefix: string): string {
  return `${prefix}${randomBytes(32).toString('base64url')}`;
}

export function isTokenShaped(value: string, kind: 'access' | 'refresh' | 'csrf'): boolean {
  const prefix = kind === 'access' ? ACCESS_PREFIX : kind === 'refresh' ? REFRESH_PREFIX : CSRF_PREFIX;
  return value.startsWith(prefix) && TOKEN_SHAPE.test(value);
}

export function sameDigest(token: string, expectedDigest: string): boolean {
  const left = Buffer.from(digest(token), 'hex');
  const right = Buffer.from(expectedDigest, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

export class SessionService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authMode: AuthMode,
  ) {}

  /** Create a session. Runs inside the caller's transaction when one is given. */
  async issue(
    input: { userId: string; identityId: string | null; clientKind: ClientKind; authenticatedAt: Date },
    trx: Kysely<Database> | Transaction<Database> = this.db,
  ): Promise<IssuedSession> {
    const now = this.clock.now();
    const accessToken = newToken(ACCESS_PREFIX);
    const refreshToken = newToken(REFRESH_PREFIX);
    const csrfToken = input.clientKind === 'web' ? newToken(CSRF_PREFIX) : null;
    const expiresAt = new Date(now.getTime() + SESSION_POLICY.absoluteMs);
    const accessExpiresAt = new Date(now.getTime() + SESSION_POLICY.accessTtlMs);
    const row = await trx
      .insertInto('sessions')
      .values({
        user_id: input.userId,
        identity_id: input.identityId,
        client_kind: input.clientKind,
        access_token_digest: digest(accessToken),
        access_expires_at: accessExpiresAt,
        refresh_token_digest: digest(refreshToken),
        csrf_token_digest: csrfToken ? digest(csrfToken) : null,
        created_at: now,
        // Never later than now: a provider auth_time slightly ahead of this clock is clamped.
        authenticated_at: input.authenticatedAt < now ? input.authenticatedAt : now,
        idle_expires_at: new Date(Math.min(now.getTime() + SESSION_POLICY.idleMs, expiresAt.getTime())),
        expires_at: expiresAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await writeAudit(trx, this.clock, {
      action: 'session.created',
      actorUserId: input.userId,
      subjectUserId: input.userId,
      details: { sessionId: row.id, clientKind: input.clientKind },
    });
    return { sessionId: row.id, accessToken, refreshToken, csrfToken, accessExpiresAt, expiresAt };
  }

  /** Resolve an access token. Checked against the database on every request. */
  async authenticate(accessToken: string): Promise<AuthenticateResult> {
    if (!isTokenShaped(accessToken, 'access')) return { ok: false, code: 'unauthenticated' };
    const now = this.clock.now();
    const row = await this.db
      .selectFrom('sessions')
      .innerJoin('users', 'users.id', 'sessions.user_id')
      .select([
        'sessions.id',
        'sessions.user_id',
        'sessions.client_kind',
        'sessions.access_expires_at',
        'sessions.expires_at',
        'sessions.revoked_at',
        'sessions.authenticated_at',
        'sessions.mfa_verified_at',
        'sessions.csrf_token_digest',
        'sessions.active_retailer_id',
        'sessions.active_shop_id',
        'users.display_name',
        'users.status',
      ])
      .where('sessions.access_token_digest', '=', digest(accessToken))
      .executeTakeFirst();
    if (!row || row.revoked_at !== null || row.status !== 'active' || row.expires_at <= now) {
      return { ok: false, code: 'unauthenticated' };
    }
    if (row.access_expires_at <= now) return { ok: false, code: 'session_expired' };
    return {
      ok: true,
      csrfDigest: row.csrf_token_digest,
      principal: {
        sessionId: row.id,
        userId: row.user_id,
        displayName: row.display_name,
        clientKind: row.client_kind,
        authMode: this.authMode,
        // Fresh only: an old verification does not keep owner privileges for the session's life.
        mfaVerified:
          row.mfa_verified_at !== null &&
          now.getTime() - row.mfa_verified_at.getTime() < SESSION_POLICY.mfaFreshMs,
        authenticatedAt: row.authenticated_at,
        activeShop:
          row.active_retailer_id && row.active_shop_id
            ? { retailerId: row.active_retailer_id, shopId: row.active_shop_id }
            : null,
      },
    };
  }

  /**
   * Rotate the refresh token and issue a new access token (and, for web, a new CSRF token).
   *
   * Every refresh token a session rotates away is kept as a digest in retired_refresh_tokens
   * until the session's absolute expiry. Presenting any of them again, however old, is a
   * replay: the whole session is revoked and audited. There is no grace period: a second
   * refresh with the same token, even a legitimate concurrent one, is treated the same way.
   * Clients refresh single-flight instead (docs/decisions/0005, section 5).
   *
   * Concurrency: the current row is locked FOR UPDATE (its user FOR SHARE). Two refreshes with
   * one token serialize; the second re-reads the row after the first commits, no longer matches
   * the rotated digest, finds the token retired and revokes the session.
   *
   * The absolute and the idle end are judged, and the new times counted, by a clock read after those locks: a session
   * that ended while its renewal waited is not renewed (owner decision 77B).
   */
  async refresh(refreshToken: string): Promise<RefreshedSession | null> {
    if (!isTokenShaped(refreshToken, 'refresh')) return null;
    const oldDigest = digest(refreshToken);
    const accessToken = newToken(ACCESS_PREFIX);
    const nextRefresh = newToken(REFRESH_PREFIX);

    return this.db.transaction().execute(async (trx) => {
      const current = await trx
        .selectFrom('sessions')
        .innerJoin('users', 'users.id', 'sessions.user_id')
        .select([
          'sessions.id',
          'sessions.client_kind',
          'sessions.expires_at',
          'sessions.idle_expires_at',
          'sessions.refresh_count',
          'users.id as user_id',
          'users.display_name',
          'users.status',
        ])
        .where('sessions.refresh_token_digest', '=', oldDigest)
        .where('sessions.revoked_at', 'is', null)
        // The user only FOR SHARE (it is read, not changed): a status change still waits, and a
        // shift start that already holds the user FOR KEY SHARE through its claim's foreign key
        // is not waited for while this holds the session, which would deadlock (owner decision 38).
        .forUpdate('sessions')
        .forShare('users')
        .executeTakeFirst();

      if (!current) {
        await this.#revokeOnReuse(trx, oldDigest);
        return null;
      }
      const now = this.clock.now();
      if (current.expires_at <= now || current.idle_expires_at <= now) return null;
      if (current.status !== 'active' || current.refresh_count >= SESSION_POLICY.maxRefreshes) return null;

      const csrfToken = current.client_kind === 'web' ? newToken(CSRF_PREFIX) : null;
      const accessExpiresAt = new Date(
        Math.min(now.getTime() + SESSION_POLICY.accessTtlMs, current.expires_at.getTime()),
      );
      await trx
        .updateTable('sessions')
        .set((eb) => ({
          access_token_digest: digest(accessToken),
          access_expires_at: accessExpiresAt,
          refresh_token_digest: digest(nextRefresh),
          // Still written so that the earlier release keeps detecting immediate reuse after a rollback.
          previous_refresh_digest: oldDigest,
          csrf_token_digest: csrfToken ? digest(csrfToken) : null,
          refresh_count: eb('refresh_count', '+', 1),
          idle_expires_at: new Date(
            Math.min(now.getTime() + SESSION_POLICY.idleMs, current.expires_at.getTime()),
          ),
        }))
        .where('id', '=', current.id)
        .execute();
      await trx
        .insertInto('retired_refresh_tokens')
        .values({
          token_digest: oldDigest,
          session_id: current.id,
          retired_at: now,
          expires_at: current.expires_at,
        })
        .execute();
      return {
        issued: {
          sessionId: current.id,
          accessToken,
          refreshToken: nextRefresh,
          csrfToken,
          accessExpiresAt,
          expiresAt: current.expires_at,
        },
        clientKind: current.client_kind,
        user: { id: current.user_id, displayName: current.display_name },
      };
    });
  }

  /** A refresh token that is not current: if it was ever rotated away, revoke its session. */
  async #revokeOnReuse(trx: Transaction<Database>, tokenDigest: string): Promise<void> {
    const retired = await trx
      .selectFrom('retired_refresh_tokens')
      .select(['session_id', 'retired_at'])
      .where('token_digest', '=', tokenDigest)
      .executeTakeFirst();
    // Sessions rotated only by the earlier release (before 0003) remember just one digest.
    const sessionId =
      retired?.session_id ??
      (
        await trx
          .selectFrom('sessions')
          .select('id')
          .where('previous_refresh_digest', '=', tokenDigest)
          .executeTakeFirst()
      )?.id;
    if (!sessionId) return;
    // In the mode of the update below, so that its time is read after the wait for another request.
    const replayed = await trx
      .selectFrom('sessions')
      .select(['id', 'user_id', 'expires_at'])
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .forNoKeyUpdate()
      .executeTakeFirst();
    const now = this.clock.now();
    // An expired session can no longer be used; it is left as it ended.
    if (!replayed || replayed.expires_at <= now) return;
    await trx
      .updateTable('sessions')
      .set({ revoked_at: now, revoke_reason: 'refresh_reuse' })
      .where('id', '=', replayed.id)
      .execute();
    await writeAudit(trx, this.clock, {
      action: 'session.refresh_reuse',
      subjectUserId: replayed.user_id,
      details: {
        sessionId: replayed.id,
        retiredSeconds: retired ? Math.round((now.getTime() - retired.retired_at.getTime()) / 1000) : null,
      },
    });
  }

  /**
   * Inside a protected write's transaction: lock the acting session (and its user) FOR SHARE
   * and confirm it is still usable. A concurrent sign-out, revoke-all, unlink or user
   * disable either commits first, and this returns false, or waits until the write commits.
   * Callers take this lock after any lock a session revoker also takes first (see staff and
   * identity services), so the two cannot deadlock.
   *
   * This is the moment at which the write is authorized. The absolute end is judged by a clock read after the lock,
   * because PostgreSQL compares the time it was sent before it waited (owner decision 77B); what the write waits for
   * afterwards, such as a sale, no longer counts. The end of the access token is judged when the request arrives.
   */
  async lockActive(trx: Transaction<Database>, sessionId: string): Promise<boolean> {
    const row = await trx
      .selectFrom('sessions')
      .innerJoin('users', 'users.id', 'sessions.user_id')
      .select('sessions.expires_at')
      .where('sessions.id', '=', sessionId)
      .where('sessions.revoked_at', 'is', null)
      .where('users.status', '=', 'active')
      .forShare()
      .executeTakeFirst();
    return row !== undefined && row.expires_at > this.clock.now();
  }

  /**
   * As lockActive, for a write that then updates the acting session's own row (the shift
   * start's active shop, ST-07). The session is locked FOR NO KEY UPDATE, the mode its UPDATE
   * takes, so a second such write on the same session waits here before it holds any session
   * lock, instead of both holding FOR SHARE and deadlocking when each upgrades to update. The
   * user stays FOR SHARE, so a status change still waits for the write, and nothing else is
   * locked more strongly than before. Same position in the lock order as lockActive.
   *
   * Null when the session is not usable. Its absolute end is judged by a clock read after the lock:
   * PostgreSQL compares the time it was sent before it waited (owner decision 77A, C43.1-02). The end
   * is returned for a caller that may wait again before it decides.
   */
  async lockActiveForChange(
    trx: Transaction<Database>,
    sessionId: string,
  ): Promise<{ authenticatedAt: Date; expiresAt: Date } | null> {
    const row = await trx
      .selectFrom('sessions')
      .innerJoin('users', 'users.id', 'sessions.user_id')
      .select(['sessions.authenticated_at', 'sessions.expires_at'])
      .where('sessions.id', '=', sessionId)
      .where('sessions.revoked_at', 'is', null)
      .where('users.status', '=', 'active')
      .forNoKeyUpdate('sessions')
      .forShare('users')
      .executeTakeFirst();
    if (!row || row.expires_at <= this.clock.now()) return null;
    return { authenticatedAt: row.authenticated_at, expiresAt: row.expires_at };
  }

  /**
   * Whether a session is still usable now (not revoked or expired, user active), without locking:
   * for a long-lived read such as the checkout long poll, which rechecks before every answer.
   */
  async stillActive(sessionId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('sessions')
      .innerJoin('users', 'users.id', 'sessions.user_id')
      .select('sessions.id')
      .where('sessions.id', '=', sessionId)
      .where('sessions.revoked_at', 'is', null)
      .where('sessions.expires_at', '>', this.clock.now())
      .where('users.status', '=', 'active')
      .executeTakeFirst();
    return row !== undefined;
  }

  /**
   * End one session. A sign-out also detaches the session's device bindings in the same transaction (owner
   * decision 61; docs/decisions/0022, sections 6.3 and 7.9): the session row first (this update), then the
   * customer's messaging anchor, then the bindings. A delayed sign-out of an earlier session never touches
   * another session's or account's binding.
   */
  async revoke(sessionId: string, actorUserId: string, reason: SessionRevokeReason): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const revoked = await trx
        .updateTable('sessions')
        .set({ revoked_at: this.clock.now(), revoke_reason: reason })
        .where('id', '=', sessionId)
        .where('revoked_at', 'is', null)
        .returning(['id', 'user_id'])
        .executeTakeFirst();
      if (revoked) {
        await writeAudit(trx, this.clock, {
          action: 'session.revoked',
          actorUserId,
          subjectUserId: revoked.user_id,
          details: { sessionId: revoked.id, reason, count: 1 },
        });
        if (reason === 'sign_out')
          await detachSessionDevices(trx, this.clock, {
            sessionId: revoked.id,
            customerId: revoked.user_id,
            reason: 'sign_out',
          });
      }
    });
  }

  /**
   * Lock the open sessions that a transaction is about to end, one after another by their identifier. Two that end
   * several of the same sessions then wait for each other instead of deadlocking (owner decision 77).
   */
  async lockForRevocation(
    trx: Transaction<Database>,
    which: { userId: string } | { id?: string; identityIds: readonly string[] },
  ): Promise<void> {
    await trx
      .selectFrom('sessions')
      .select('id')
      .where('revoked_at', 'is', null)
      .where((eb) =>
        'userId' in which
          ? eb('user_id', '=', which.userId)
          : eb.or([
              ...(which.id ? [eb('id', '=', which.id)] : []),
              ...(which.identityIds.length > 0 ? [eb('identity_id', 'in', which.identityIds)] : []),
            ]),
      )
      .orderBy('id')
      .forUpdate()
      .execute();
  }

  /** Revoke every open session of a user, on every device. Returns how many were revoked. */
  async revokeAllForUser(
    userId: string,
    actorUserId: string,
    reason: SessionRevokeReason,
    trx?: Transaction<Database>,
  ): Promise<number> {
    const run = async (tx: Transaction<Database>) => {
      await this.lockForRevocation(tx, { userId });
      const rows = await tx
        .updateTable('sessions')
        .set({ revoked_at: this.clock.now(), revoke_reason: reason })
        .where('user_id', '=', userId)
        .where('revoked_at', 'is', null)
        .returning('id')
        .execute();
      await writeAudit(tx, this.clock, {
        action: 'session.revoked',
        actorUserId,
        subjectUserId: userId,
        details: { reason, count: rows.length },
      });
      return rows.length;
    };
    return trx ? run(trx) : this.db.transaction().execute(run);
  }

  async markMfaVerified(sessionId: string): Promise<void> {
    await this.db
      .updateTable('sessions')
      .set({ mfa_verified_at: this.clock.now() })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  async setActiveShop(
    sessionId: string,
    retailerId: string,
    shopId: string,
    trx: Kysely<Database> | Transaction<Database> = this.db,
  ): Promise<void> {
    await trx
      .updateTable('sessions')
      .set({ active_retailer_id: retailerId, active_shop_id: shopId })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .execute();
  }
}
