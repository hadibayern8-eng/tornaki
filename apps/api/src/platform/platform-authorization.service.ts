import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import {
  isPlatformRole,
  platformCapabilities,
  type PlatformCapability,
  type PlatformRole,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { mfaRequired } from '../authorization/authorization.service.js';
import { ApiError, forbidden, unauthenticated } from '../errors.js';

type Db = Kysely<Database> | Transaction<Database>;

export interface PlatformAccess {
  userId: string;
  roles: PlatformRole[];
  capabilities: PlatformCapability[];
}

/**
 * Platform staff authorization (docs/decisions/0009). Roles come from
 * platform_staff_assignments, read from PostgreSQL on every request; no retailer role ever
 * grants a platform capability. Every platform capability needs an MFA-verified session (business
 * flow: "Require MFA for retailer owners and platform administrators"). Denials are audited.
 * With a transaction, the actor's staff rows and session are locked FOR SHARE so a concurrent
 * revocation or sign-out cannot be outrun.
 */
export class PlatformAuthorizationService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
  ) {}

  async roles(userId: string, db: Db = this.db, lock = false): Promise<PlatformRole[]> {
    const rows = lock
      ? (
          await sql<{ role: string }>`
            SELECT role FROM platform_staff_assignments WHERE user_id = ${userId} AND status = 'active' FOR SHARE`.execute(
            db,
          )
        ).rows
      : await db
          .selectFrom('platform_staff_assignments')
          .select('role')
          .where('user_id', '=', userId)
          .where('status', '=', 'active')
          .execute();
    return rows.map((row) => row.role).filter(isPlatformRole);
  }

  /** What the signed-in user may do in the platform console (no MFA needed to read this). */
  async describe(principal: Principal): Promise<PlatformAccess & { mfaVerified: boolean }> {
    const roles = await this.roles(principal.userId);
    return {
      userId: principal.userId,
      roles,
      capabilities: platformCapabilities(roles),
      mfaVerified: principal.mfaVerified,
    };
  }

  async require(
    principal: Principal,
    capability: PlatformCapability,
    trx?: Transaction<Database>,
  ): Promise<PlatformAccess> {
    const roles = await this.roles(principal.userId, trx ?? this.db, trx !== undefined);
    const capabilities = platformCapabilities(roles);
    if (!capabilities.includes(capability)) {
      await writeAudit(this.db, this.clock, {
        action: 'platform.access_denied',
        actorUserId: principal.userId,
        details: { capability },
      });
      throw forbidden();
    }
    if (!principal.mfaVerified) throw mfaRequired();
    if (trx && !(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
    return { userId: principal.userId, roles, capabilities };
  }

  /**
   * Conflict of interest: staff never decide on a retailer where they hold a retailer role
   * (business flow: "Retailers cannot approve their own flagged submissions").
   */
  async assertIndependent(db: Db, userId: string, retailerId: string): Promise<void> {
    const role = await db
      .selectFrom('role_assignments')
      .select('id')
      .where('user_id', '=', userId)
      .where('retailer_id', '=', retailerId)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (role) {
      throw new ApiError(
        HttpStatus.FORBIDDEN,
        'conflict_of_interest',
        'Staff cannot act on a retailer where they hold a role',
      );
    }
  }
}
