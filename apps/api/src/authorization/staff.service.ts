import { HttpStatus } from '@nestjs/common';
import type { Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import type { AssignmentListResponse, StaffContextResponse } from '@tornaki/contracts';
import { loadEffectiveEntitlement } from '@tornaki/billing';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { ApiError, forbidden, unauthenticated } from '../errors.js';
import type { AuthorizationService, ShopAccess } from './authorization.service.js';

/**
 * Staff assignments and shifts. Assignments are granted through invitations
 * (invitation.service.ts). Revocation takes effect on the next request from every device,
 * because every staff request re-reads the active assignment.
 */
export class StaffService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * Select the shop at the start of a shift (business flow, Cashier checkout). One
   * transaction: the assignment is locked, then the session, then the shop is recorded, so
   * a revocation or sign-out racing this request either wins (403 or 401) or waits for it.
   */
  async startShift(principal: Principal, shopId: string): Promise<StaffContextResponse> {
    return this.db.transaction().execute(async (trx) => {
      const access = await this.authz.requireShop(principal, shopId, 'shift.start', trx);
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      await this.sessions.setActiveShop(principal.sessionId, access.retailer.id, access.shop.id, trx);
      await writeAudit(trx, this.clock, {
        action: 'shift.started',
        actorUserId: principal.userId,
        retailerId: access.retailer.id,
        shopId: access.shop.id,
        details: { sessionId: principal.sessionId },
      });
      return this.#context(access, principal);
    });
  }

  async staffContext(principal: Principal, shopId: string): Promise<StaffContextResponse> {
    const access = await this.authz.shopAccess(principal.userId, shopId);
    if (!access || access.grants.length === 0) throw forbidden();
    return this.#context(access, principal);
  }

  async listForShop(principal: Principal, shopId: string): Promise<AssignmentListResponse> {
    const access = await this.authz.requireShop(principal, shopId, 'shop.assignments.read');
    return this.#list(access.retailer.id, shopId);
  }

  async listForRetailer(principal: Principal, retailerId: string): Promise<AssignmentListResponse> {
    const retailer = await this.authz.requireRetailer(principal, retailerId, 'retailer.assignments.read');
    return this.#list(retailer.id, null);
  }

  /**
   * Revoke a manager or cashier assignment. The owner role is not revoked here: ownership
   * transfer has its own audited procedure (business flow: "Who can take over a retailer?").
   */
  async revoke(
    principal: Principal,
    retailerId: string,
    assignmentId: string,
    reason: string,
  ): Promise<{ id: string; status: 'revoked'; revokedAt: string }> {
    // Retailer-wide path: owner-only, with MFA (managers revoke at their own shop through
    // revokeAtShop, revision R4). Authorization is checked inside the transaction, with the owner assignment and then
    // the acting session locked, so the decision holds until the revocation commits.
    return this.db.transaction().execute(async (trx) => {
      const retailer = await this.authz.requireRetailer(principal, retailerId, 'assignment.revoke', trx);
      const assignment = await trx
        .selectFrom('role_assignments')
        .select(['id', 'user_id', 'role', 'shop_id', 'status', 'revoked_at'])
        .where('id', '=', assignmentId)
        .where('retailer_id', '=', retailer.id)
        .forUpdate()
        .executeTakeFirst();
      if (!assignment) {
        throw new ApiError(
          HttpStatus.NOT_FOUND,
          'assignment_not_found',
          'No such assignment at this retailer',
        );
      }
      if (assignment.role === 'owner') {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'owner_transfer_required',
          'The owner role changes only through the ownership transfer procedure',
        );
      }
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      if (assignment.status === 'revoked' && assignment.revoked_at) {
        return {
          id: assignment.id,
          status: 'revoked' as const,
          revokedAt: assignment.revoked_at.toISOString(),
        };
      }
      const now = this.clock.now();
      await trx
        .updateTable('role_assignments')
        .set({ status: 'revoked', revoked_at: now, revoked_by: principal.userId, revoke_reason: reason })
        .where('id', '=', assignment.id)
        .execute();
      if (assignment.shop_id) {
        // Sessions that had selected this shop lose it on every device.
        await trx
          .updateTable('sessions')
          .set({ active_retailer_id: null, active_shop_id: null })
          .where('user_id', '=', assignment.user_id)
          .where('active_shop_id', '=', assignment.shop_id)
          .execute();
      }
      await writeAudit(trx, this.clock, {
        action: 'assignment.revoked',
        actorUserId: principal.userId,
        subjectUserId: assignment.user_id,
        retailerId: retailer.id,
        shopId: assignment.shop_id,
        details: { assignmentId: assignment.id, role: assignment.role },
      });
      return { id: assignment.id, status: 'revoked' as const, revokedAt: now.toISOString() };
    });
  }

  /**
   * Same-shop revocation (business flow revision R4, owner decision 7). A shop manager revokes
   * cashier assignments at a shop where the manager is actively assigned; the owner can do the
   * same here with MFA (unchanged owner rule). Never another shop or retailer, never a manager
   * or owner. The actor's assignment is locked FOR SHARE and the target FOR UPDATE in one
   * transaction, so the decision holds until the revocation commits, and a write by the revoked
   * cashier that is still running either finishes first or is denied.
   */
  async revokeAtShop(
    principal: Principal,
    shopId: string,
    assignmentId: string,
    reason: string,
  ): Promise<{ id: string; status: 'revoked'; revokedAt: string }> {
    return this.db.transaction().execute(async (trx) => {
      const access = await this.authz.requireShop(principal, shopId, 'cashier.revoke', trx);
      const assignment = await trx
        .selectFrom('role_assignments')
        .select(['id', 'user_id', 'role', 'shop_id', 'status', 'revoked_at'])
        .where('id', '=', assignmentId)
        .where('retailer_id', '=', access.retailer.id)
        .where('shop_id', '=', access.shop.id)
        .forUpdate()
        .executeTakeFirst();
      if (!assignment) {
        throw new ApiError(HttpStatus.NOT_FOUND, 'assignment_not_found', 'No such assignment at this shop');
      }
      if (assignment.role !== 'cashier') {
        throw new ApiError(
          HttpStatus.FORBIDDEN,
          'revocation_not_permitted',
          'Only cashier assignments can be revoked here',
        );
      }
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      if (assignment.status === 'revoked' && assignment.revoked_at) {
        return {
          id: assignment.id,
          status: 'revoked' as const,
          revokedAt: assignment.revoked_at.toISOString(),
        };
      }
      const now = this.clock.now();
      await trx
        .updateTable('role_assignments')
        .set({ status: 'revoked', revoked_at: now, revoked_by: principal.userId, revoke_reason: reason })
        .where('id', '=', assignment.id)
        .execute();
      await trx
        .updateTable('sessions')
        .set({ active_retailer_id: null, active_shop_id: null })
        .where('user_id', '=', assignment.user_id)
        .where('active_shop_id', '=', access.shop.id)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'assignment.revoked',
        actorUserId: principal.userId,
        subjectUserId: assignment.user_id,
        retailerId: access.retailer.id,
        shopId: access.shop.id,
        details: {
          assignmentId: assignment.id,
          role: assignment.role,
          actorRole: access.shopRole ?? 'owner',
        },
      });
      return { id: assignment.id, status: 'revoked' as const, revokedAt: now.toISOString() };
    });
  }

  async #operationalStatus(retailerId: string): Promise<StaffContextResponse['operationalStatus']> {
    // Time-aware: a stale stored status never shows cashiers "active" past coverage (finding 3).
    const view = await loadEffectiveEntitlement(this.db, retailerId, this.clock.now());
    return view.entitlements.operationalStatus;
  }

  async #context(access: ShopAccess, principal: Principal): Promise<StaffContextResponse> {
    return {
      retailer: access.retailer,
      shop: access.shop,
      role: access.shopRole,
      isOwner: access.isOwner,
      capabilities: this.authz.usable(access, principal),
      operationalStatus: await this.#operationalStatus(access.retailer.id),
    };
  }

  async #list(retailerId: string, shopId: string | null): Promise<AssignmentListResponse> {
    let query = this.db
      .selectFrom('role_assignments as a')
      .innerJoin('retailers as r', 'r.id', 'a.retailer_id')
      .innerJoin('users as u', 'u.id', 'a.user_id')
      .leftJoin('shops as s', (join) =>
        join.onRef('s.id', '=', 'a.shop_id').onRef('s.retailer_id', '=', 'a.retailer_id'),
      )
      .select([
        'a.id',
        'a.role',
        'a.status',
        'a.granted_at',
        'a.revoked_at',
        'r.id as retailer_id',
        'r.legal_name',
        's.id as shop_id',
        's.name as shop_name',
        'u.id as user_id',
        'u.display_name',
      ])
      .where('a.retailer_id', '=', retailerId)
      .orderBy('a.granted_at')
      .orderBy('a.id');
    if (shopId) query = query.where('a.shop_id', '=', shopId);
    const rows = await query.execute();
    return {
      assignments: rows.map((row) => ({
        id: row.id,
        role: row.role,
        status: row.status,
        retailer: { id: row.retailer_id, name: row.legal_name },
        shop: row.shop_id && row.shop_name ? { id: row.shop_id, name: row.shop_name } : null,
        user: { id: row.user_id, displayName: row.display_name },
        grantedAt: row.granted_at.toISOString(),
        revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
      })),
    };
  }
}
