import { HttpStatus } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import type { AssignmentListResponse, StaffContextResponse } from '@tornaki/contracts';
import { loadEffectiveEntitlement, requestHash } from '@tornaki/billing';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { ApiError, forbidden, unauthenticated } from '../errors.js';
import type { AuthorizationService, ShopAccess } from './authorization.service.js';

/** The shift start's command name in idempotency_records. */
export const SHIFT_COMMAND = 'shift.start';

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
   * Select the shop at the start of a shift (business flow, Cashier checkout). One logical
   * selection is one operation key (`Idempotency-Key`); repeating it never repeats its effects
   * (ST-04, owner decision 37; docs/architecture/data-api.md, idempotent retries).
   *
   * One transaction, in this order:
   * 1. the assignment is locked FOR SHARE and `shift.start` checked (403 when revoked or foreign);
   * 2. the operation is claimed: its idempotency record is inserted with ON CONFLICT DO NOTHING.
   *    A concurrent request with the same key waits here on the primary key until the first
   *    transaction ends, then sees its record (committed) or claims the key itself (rolled back),
   *    so at most one of them ever reaches step 4. It holds no session lock while it waits;
   * 3. the session is locked FOR NO KEY UPDATE (its user FOR SHARE) and must still be usable
   *    (401 after sign-out). Shift starts with different keys on one session queue here, one at
   *    a time, each holding no session lock until its turn (ST-07, owner decision 38); none takes
   *    a shared lock it would later have to upgrade;
   * 4. new operation: the active shop is recorded and `shift.started` audited. Replay: nothing is
   *    written; it answers with the present state only while the session's active shop is still
   *    this one, and 409 `shift_superseded` once the cashier has selected another.
   * A failure anywhere rolls back the record with the effects. A revocation or sign-out racing
   * this request either wins (403 or 401) or waits for it, as before.
   */
  async startShift(
    principal: Principal,
    shopId: string,
    operationKey: string,
  ): Promise<StaffContextResponse> {
    return this.db.transaction().execute(async (trx) => {
      const access = await this.authz.requireShop(principal, shopId, 'shift.start', trx);
      const claim = await this.#claimShiftOperation(trx, principal, access, operationKey);
      if (!(await this.sessions.lockActiveForChange(trx, principal.sessionId))) throw unauthenticated();
      if (claim === 'replay') {
        const current = await trx
          .selectFrom('sessions')
          .select(['active_retailer_id', 'active_shop_id'])
          .where('id', '=', principal.sessionId)
          .executeTakeFirst();
        if (current?.active_shop_id !== access.shop.id || current.active_retailer_id !== access.retailer.id) {
          throw new ApiError(
            HttpStatus.CONFLICT,
            'shift_superseded',
            'This shift start was replaced by a later shop selection. Select the shop again.',
          );
        }
        return this.#context(access, principal);
      }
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

  /**
   * Claim one shift operation in the caller's transaction. The key is scoped to the actor and
   * the command by the table's primary key, and bound to the session and shop by the request
   * hash: the same key from another session, or for another shop, is `idempotency_key_reused`.
   * The record holds no token or credential, only the hash and the selected shop.
   */
  async #claimShiftOperation(
    trx: Transaction<Database>,
    principal: Principal,
    access: ShopAccess,
    key: string,
  ): Promise<'new' | 'replay'> {
    const hash = requestHash(SHIFT_COMMAND, { sessionId: principal.sessionId, shopId: access.shop.id });
    const claimed = await trx
      .insertInto('idempotency_records')
      .values({
        actor_user_id: principal.userId,
        command: SHIFT_COMMAND,
        idempotency_key: key,
        request_hash: hash,
        response_status: HttpStatus.OK,
        response_body: JSON.stringify({ retailerId: access.retailer.id, shopId: access.shop.id }),
        created_at: this.clock.now(),
      })
      .onConflict((conflict) => conflict.columns(['actor_user_id', 'command', 'idempotency_key']).doNothing())
      .returning('request_hash')
      .executeTakeFirst();
    if (claimed) return 'new';
    const existing = await trx
      .selectFrom('idempotency_records')
      .select('request_hash')
      .where('actor_user_id', '=', principal.userId)
      .where('command', '=', SHIFT_COMMAND)
      .where('idempotency_key', '=', key)
      .executeTakeFirstOrThrow();
    if (existing.request_hash !== hash) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'idempotency_key_reused',
        'This Idempotency-Key was used for a different request',
      );
    }
    return 'replay';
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
