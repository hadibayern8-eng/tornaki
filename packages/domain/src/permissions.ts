/**
 * Staff capability policy. The scopes come from docs/product/roles-permissions.md and the
 * business flow (revision R1: cashier permissions). This module only answers "which
 * capabilities follow from these active roles"; the API resolves the roles from the
 * database on every request and never from the client.
 */

export type StaffRole = 'owner' | 'manager' | 'cashier';
export type ShopRole = Exclude<StaffRole, 'owner'>;

/** Capabilities a role may hold at one shop. */
export const SHOP_CAPABILITIES = [
  'shift.start',
  'qr.purchase.issue',
  'qr.collection.issue',
  'sale.confirm_payment',
  'sale.void_own_unsettled',
  'sale.void_any_unsettled',
  'reward.verify_code',
  'cashier.invite',
  'program.draft',
  'sale.return',
  'sale.correct',
  'outage_claim.review',
  'dispute.respond',
  'shop.assignments.read',
] as const;
export type ShopCapability = (typeof SHOP_CAPABILITIES)[number];

/** Capabilities that apply to the whole retailer account. */
export const RETAILER_CAPABILITIES = [
  'retailer.assignments.read',
  'assignment.revoke',
  'program.publish',
  'subscription.manage',
] as const;
export type RetailerCapability = (typeof RETAILER_CAPABILITIES)[number];

/**
 * Approved cashier actions (business flow revision R1): QR issue, payment confirmation,
 * voiding their own unsettled sale, reward short-code verification. Nothing managerial,
 * financial or campaign-related.
 */
const CASHIER: readonly ShopCapability[] = [
  'shift.start',
  'qr.purchase.issue',
  'qr.collection.issue',
  'sale.confirm_payment',
  'sale.void_own_unsettled',
  'reward.verify_code',
];

/** Same-shop manager: everything a cashier can do plus the manager duties of the business flow. */
const MANAGER: readonly ShopCapability[] = [
  ...CASHIER,
  'sale.void_any_unsettled',
  'cashier.invite',
  'program.draft',
  'sale.return',
  'sale.correct',
  'outage_claim.review',
  'dispute.respond',
  'shop.assignments.read',
];

/**
 * Retailer owner at any shop of the retailer. The owner holds no cashier or manager duty
 * by default: the business flow does not give the owner checkout, returns or dispute duties.
 */
const OWNER_AT_SHOP: readonly ShopCapability[] = ['cashier.invite', 'program.draft', 'shop.assignments.read'];

const OWNER_RETAILER: readonly RetailerCapability[] = [
  'retailer.assignments.read',
  'assignment.revoke',
  'program.publish',
  'subscription.manage',
];

export interface ShopRoles {
  /** The actor's active role at this shop, if any. */
  shopRole: ShopRole | null;
  /** The actor holds the active owner role of the shop's retailer. */
  isOwner: boolean;
}

export interface Grant<C extends string> {
  capability: C;
  /** Granted through the owner role, which requires an MFA-verified session. */
  viaOwner: boolean;
}

/** Every capability the roles grant at one shop. Unknown or absent roles grant nothing. */
export function shopGrants(roles: ShopRoles): Grant<ShopCapability>[] {
  const grants = new Map<ShopCapability, boolean>();
  const fromShopRole = roles.shopRole === 'manager' ? MANAGER : roles.shopRole === 'cashier' ? CASHIER : [];
  for (const capability of fromShopRole) grants.set(capability, false);
  if (roles.isOwner) {
    for (const capability of OWNER_AT_SHOP) if (!grants.has(capability)) grants.set(capability, true);
  }
  return [...grants].map(([capability, viaOwner]) => ({ capability, viaOwner }));
}

/** Retailer-wide capabilities: only the owner holds them, always behind MFA. */
export function retailerGrants(isOwner: boolean): Grant<RetailerCapability>[] {
  return isOwner ? OWNER_RETAILER.map((capability) => ({ capability, viaOwner: true })) : [];
}

export function isShopCapability(value: string): value is ShopCapability {
  return (SHOP_CAPABILITIES as readonly string[]).includes(value);
}
