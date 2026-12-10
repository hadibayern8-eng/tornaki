import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Kysely, Transaction } from 'kysely';
import type { Database, SessionRevokeReason } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { AuthMode } from '../config.js';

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
   * Rotate the refresh token and issue a new access token. A refresh token that was
   * already rotated away is a replay: the whole session is revoked.
   */
  async refresh(refreshToken: string): Promise<IssuedSession | null> {
    if (!isTokenShaped(refreshToken, 'refresh')) return null;
    const now = this.clock.now();
    const oldDigest = digest(refreshToken);
    const accessToken = newToken(ACCESS_PREFIX);
    const nextRefresh = newToken(REFRESH_PREFIX);

    return this.db.transaction().execute(async (trx) => {
      const current = await trx
        .selectFrom('sessions')
        .innerJoin('users', 'users.id', 'sessions.user_id')
        .select(['sessions.id', 'sessions.client_kind', 'sessions.expires_at', 'users.status'])
        .where('sessions.refresh_token_digest', '=', oldDigest)
        .where('sessions.revoked_at', 'is', null)
        .where('sessions.idle_expires_at', '>', now)
        .where('sessions.expires_at', '>', now)
        .forUpdate()
        .executeTakeFirst();

      if (!current || current.status !== 'active') {
        const replayed = await trx
          .updateTable('sessions')
          .set({ revoked_at: now, revoke_reason: 'refresh_reuse' })
          .where('previous_refresh_digest', '=', oldDigest)
          .where('revoked_at', 'is', null)
          .returning(['id', 'user_id'])
          .executeTakeFirst();
        if (replayed) {
          await writeAudit(trx, this.clock, {
            action: 'session.refresh_reuse',
            subjectUserId: replayed.user_id,
            details: { sessionId: replayed.id },
          });
        }
        return null;
      }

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
          previous_refresh_digest: oldDigest,
          csrf_token_digest: csrfToken ? digest(csrfToken) : null,
          refresh_count: eb('refresh_count', '+', 1),
          idle_expires_at: new Date(
            Math.min(now.getTime() + SESSION_POLICY.idleMs, current.expires_at.getTime()),
          ),
        }))
        .where('id', '=', current.id)
        .execute();
      return {
        sessionId: current.id,
        accessToken,
        refreshToken: nextRefresh,
        csrfToken,
        accessExpiresAt,
        expiresAt: current.expires_at,
      };
    });
  }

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
      }
    });
  }

  /** Revoke every open session of a user, on every device. Returns how many were revoked. */
  async revokeAllForUser(
    userId: string,
    actorUserId: string,
    reason: SessionRevokeReason,
    trx?: Transaction<Database>,
  ): Promise<number> {
    const run = async (tx: Transaction<Database>) => {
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

  async setActiveShop(sessionId: string, retailerId: string, shopId: string): Promise<void> {
    await this.db
      .updateTable('sessions')
      .set({ active_retailer_id: retailerId, active_shop_id: shopId })
      .where('id', '=', sessionId)
      .where('revoked_at', 'is', null)
      .execute();
  }
}
