import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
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

export const mfaRequired = () =>
  new ApiError(HttpStatus.FORBIDDEN, 'mfa_required', 'This action needs a session verified with MFA');

/**
 * Tenant and shop authorization (docs/decisions/0006-tenant-isolation.md). Every check
 * reads the actor's active assignments from PostgreSQL at the time of the request. Retailer
 * and shop IDs from the path are only lookup keys: access follows from the assignments,
 * never from client-supplied roles, claims or tenant IDs. Deny by default.
 */
export class AuthorizationService {
  constructor(private readonly db: Kysely<Database>) {}

  /** The actor's roles at a shop. Null when the shop does not exist. */
  async shopAccess(userId: string, shopId: string): Promise<ShopAccess | null> {
    const row = await this.db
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

  /** Require one capability at one shop. Same 403 whether the shop is foreign or absent. */
  async requireShop(principal: Principal, shopId: string, capability: ShopCapability): Promise<ShopAccess> {
    const access = await this.shopAccess(principal.userId, shopId);
    const grant = access?.grants.find((candidate) => candidate.capability === capability);
    if (!access || !grant) throw forbidden();
    if (grant.viaOwner && !principal.mfaVerified) throw mfaRequired();
    return access;
  }

  /** Require one retailer-wide capability. Only an active owner holds these, always with MFA. */
  async requireRetailer(
    principal: Principal,
    retailerId: string,
    capability: RetailerCapability,
  ): Promise<{ id: string; name: string }> {
    const row = await this.db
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
    if (grant.viaOwner && !principal.mfaVerified) throw mfaRequired();
    return { id: row.id, name: row.legal_name };
  }

  /** Capabilities usable now: owner-derived ones count only in an MFA-verified session. */
  usable(access: ShopAccess, principal: Principal): ShopCapability[] {
    return access.grants
      .filter((grant) => !grant.viaOwner || principal.mfaVerified)
      .map((grant) => grant.capability)
      .sort();
  }
}
