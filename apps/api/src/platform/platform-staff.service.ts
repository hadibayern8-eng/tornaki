import { HttpStatus } from '@nestjs/common';
import type { Kysely } from 'kysely';
import type { Database, PlatformRoleName } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal } from '../auth/session.service.js';
import { ApiError, isUniqueViolation } from '../errors.js';
import type { PlatformAuthorizationService } from './platform-authorization.service.js';

const FINANCE_PAIR: readonly PlatformRoleName[] = ['finance_operator', 'finance_approver'];

/**
 * Minimum platform staff administration (docs/decisions/0009). A platform administrator grants
 * and revokes staff roles with MFA. Nobody grants roles to themselves, and one person never
 * holds both finance roles, so dual control cannot collapse into a single account.
 */
export class PlatformStaffService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly platform: PlatformAuthorizationService,
  ) {}

  async list(principal: Principal) {
    await this.platform.require(principal, 'platform.staff.manage');
    const rows = await this.db
      .selectFrom('platform_staff_assignments as p')
      .innerJoin('users as u', 'u.id', 'p.user_id')
      .select(['p.id', 'p.role', 'p.status', 'p.granted_at', 'u.id as user_id', 'u.display_name'])
      .where('p.status', '=', 'active')
      .orderBy('p.granted_at')
      .execute();
    return {
      staff: rows.map((row) => ({
        id: row.id,
        role: row.role,
        user: { id: row.user_id, displayName: row.display_name },
        grantedAt: row.granted_at.toISOString(),
      })),
    };
  }

  async grant(
    principal: Principal,
    input: { userId: string; role: PlatformRoleName },
  ): Promise<{ id: string }> {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      await this.platform.require(principal, 'platform.staff.manage', trx);
      if (input.userId === principal.userId) {
        throw new ApiError(
          HttpStatus.FORBIDDEN,
          'self_grant_forbidden',
          'Another administrator must grant your roles',
        );
      }
      const user = await trx
        .selectFrom('users')
        .select(['id', 'status'])
        .where('id', '=', input.userId)
        .executeTakeFirst();
      if (!user || user.status !== 'active')
        throw new ApiError(HttpStatus.NOT_FOUND, 'user_not_found', 'No such active user');
      if (FINANCE_PAIR.includes(input.role)) {
        const other = await trx
          .selectFrom('platform_staff_assignments')
          .select('id')
          .where('user_id', '=', input.userId)
          .where('status', '=', 'active')
          .where(
            'role',
            'in',
            FINANCE_PAIR.filter((role) => role !== input.role),
          )
          .executeTakeFirst();
        if (other) {
          throw new ApiError(
            HttpStatus.CONFLICT,
            'dual_control_conflict',
            'One person cannot hold both finance roles',
          );
        }
      }
      try {
        const row = await trx
          .insertInto('platform_staff_assignments')
          .values({ user_id: input.userId, role: input.role, granted_by: principal.userId, granted_at: now })
          .returning('id')
          .executeTakeFirstOrThrow();
        await writeAudit(trx, this.clock, {
          action: 'platform_staff.granted',
          actorUserId: principal.userId,
          subjectUserId: input.userId,
          details: { role: input.role, assignmentId: row.id },
        });
        return { id: row.id };
      } catch (error) {
        if (isUniqueViolation(error, 'platform_staff_active_role_key')) {
          throw new ApiError(HttpStatus.CONFLICT, 'role_already_granted', 'This user already holds the role');
        }
        throw error;
      }
    });
  }

  async revoke(principal: Principal, assignmentId: string, reason: string): Promise<void> {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      await this.platform.require(principal, 'platform.staff.manage', trx);
      const row = await trx
        .selectFrom('platform_staff_assignments')
        .select(['id', 'user_id', 'role', 'status'])
        .where('id', '=', assignmentId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'assignment_not_found', 'No such staff assignment');
      if (row.status === 'revoked') return;
      await trx
        .updateTable('platform_staff_assignments')
        .set({ status: 'revoked', revoked_at: now, revoked_by: principal.userId, revoke_reason: reason })
        .where('id', '=', row.id)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'platform_staff.revoked',
        actorUserId: principal.userId,
        subjectUserId: row.user_id,
        details: { role: row.role, assignmentId: row.id },
      });
    });
  }
}
