import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import {
  retailerGrants,
  shopGrants,
  type Grant,
  type RetailerCapability,
  type ShopCapability,
  type ShopRole,
} from '@tornaki/domain';
import type { Principal } from '../auth/session.service.js';
import { ApiError, forbidden } from '../errors.js';

export interface ShopAccess {
  retailer: { id: string; name: string };
  shop: { id: string; name: string };
  shopRole: ShopRole | null;
  isOwner: boolean;
  grants: Grant<ShopCapability>[];
}

type Db = Kysely<Database> | Transaction<Database>;

export const mfaRequired = () =>
  new ApiError(HttpStatus.FORBIDDEN, 'mfa_required', 'This action needs a session verified with MFA');

/**
 * Tenant and shop authorization (docs/decisions/0006-tenant-isolation.md). Every check
 * reads the actor's active assignments from PostgreSQL at the time of the request. Retailer
 * and shop IDs from the path are only lookup keys: access follows from the assignments,
 * never from client-supplied roles, claims or tenant IDs. Deny by default.
 *
 * Protected writes pass their transaction: the actor's active assignments are then locked
 * FOR SHARE before they are read, so a concurrent revocation (which locks the assignment
 * FOR UPDATE) either commits first and the write is denied, or waits until the write has
 * committed. A write can never commit on an assignment revoked while it ran.
 */
export class AuthorizationService {
  constructor(private readonly db: Kysely<Database>) {}

  /** Lock the actor's active assignments that can grant anything at this shop. */
  async #lockForShop(trx: Transaction<Database>, userId: string, shopId: string): Promise<void> {
    await sql`
      SELECT a.id FROM role_assignments a
      JOIN shops s ON s.retailer_id = a.retailer_id
      WHERE s.id = ${shopId} AND a.user_id = ${userId} AND a.status = 'active'
        AND (a.role = 'owner' OR a.shop_id = s.id)
      FOR SHARE OF a`.execute(trx);
  }

  /** Lock the actor's active owner assignment at this retailer. */
  async #lockOwner(trx: Transaction<Database>, userId: string, retailerId: string): Promise<void> {
    await sql`
      SELECT id FROM role_assignments
      WHERE user_id = ${userId} AND retailer_id = ${retailerId} AND role = 'owner' AND status = 'active'
      FOR SHARE`.execute(trx);
  }

  /** The actor's roles at a shop. Null when the shop does not exist. */
  async shopAccess(userId: string, shopId: string, db: Db = this.db): Promise<ShopAccess | null> {
    const row = await db
      .selectFrom('shops as s')
      .innerJoin('retailers as r', 'r.id', 's.retailer_id')
      .select([
        's.id as shop_id',
        's.name as shop_name',
        'r.id as retailer_id',
        'r.legal_name as retailer_name',
        sql<ShopRole | null>`(
          SELECT a.role FROM role_assignments a
          WHERE a.user_id = ${userId} AND a.retailer_id = s.retailer_id AND a.shop_id = s.id
            AND a.status = 'active' AND a.role IN ('manager', 'cashier'))`.as('shop_role'),
        sql<boolean>`EXISTS (
          SELECT 1 FROM role_assignments o
          WHERE o.user_id = ${userId} AND o.retailer_id = s.retailer_id
            AND o.role = 'owner' AND o.status = 'active')`.as('is_owner'),
      ])
      .where('s.id', '=', shopId)
      .executeTakeFirst();
    if (!row) return null;
    const roles = { shopRole: row.shop_role, isOwner: row.is_owner };
    return {
      retailer: { id: row.retailer_id, name: row.retailer_name },
      shop: { id: row.shop_id, name: row.shop_name },
      ...roles,
      grants: shopGrants(roles),
    };
  }

  /**
   * Require one capability at one shop. Same 403 whether the shop is foreign or absent.
   * With a transaction, the actor's assignments stay locked until it ends.
   */
  async requireShop(
    principal: Principal,
    shopId: string,
    capability: ShopCapability,
    trx?: Transaction<Database>,
  ): Promise<ShopAccess> {
    if (trx) await this.#lockForShop(trx, principal.userId, shopId);
    const access = await this.shopAccess(principal.userId, shopId, trx ?? this.db);
    const grant = access?.grants.find((candidate) => candidate.capability === capability);
    if (!access || !grant) throw forbidden();
    if (grant.requiresMfa && !principal.mfaVerified) throw mfaRequired();
    return access;
  }

  /**
   * Require one retailer-wide capability. Only an active owner holds these, always with MFA.
   * With a transaction, the owner assignment stays locked until it ends.
   */
  async requireRetailer(
    principal: Principal,
    retailerId: string,
    capability: RetailerCapability,
    trx?: Transaction<Database>,
  ): Promise<{ id: string; name: string }> {
    if (trx) await this.#lockOwner(trx, principal.userId, retailerId);
    const row = await (trx ?? this.db)
      .selectFrom('retailers as r')
      .select([
        'r.id',
        'r.legal_name',
        sql<boolean>`EXISTS (
          SELECT 1 FROM role_assignments o
          WHERE o.user_id = ${principal.userId} AND o.retailer_id = r.id
            AND o.role = 'owner' AND o.status = 'active')`.as('is_owner'),
      ])
      .where('r.id', '=', retailerId)
      .executeTakeFirst();
    const grant = retailerGrants(row?.is_owner ?? false).find(
      (candidate) => candidate.capability === capability,
    );
    if (!row || !grant) throw forbidden();
    if (grant.requiresMfa && !principal.mfaVerified) throw mfaRequired();
    return { id: row.id, name: row.legal_name };
  }

  /** Capabilities usable now: owner-derived ones count only in an MFA-verified session. */
  usable(access: ShopAccess, principal: Principal): ShopCapability[] {
    return access.grants
      .filter((grant) => !grant.requiresMfa || principal.mfaVerified)
      .map((grant) => grant.capability)
      .sort();
  }
}
