import type { SubscriptionStatus } from './state.js';

/**
 * What a retailer's subscription state allows (business flow Subscription experience,
 * including revision R3). Later phases call this before earning, publishing, campaigns,
 * nearby alerts and purchase QRs; phase 02 uses it for the dashboard, the cashier's
 * operational status and the purchase guards.
 */
export interface Entitlements {
  benefitsActive: boolean;
  earning: boolean;
  publishing: boolean;
  campaigns: boolean;
  nearbyAlerts: boolean;
  newPurchaseQr: boolean;
  /** Earned rewards stay collectable through their existing deadlines. */
  collection: boolean;
  /** What cashiers see (R3, rule 20). */
  operationalStatus: 'active' | 'payment_pending' | 'frozen' | 'inactive';
}

export function entitlementsFor(status: SubscriptionStatus | 'none'): Entitlements {
  switch (status) {
    case 'active':
      return all(true, 'active');
    case 'renewal_pending_confirmation':
      // Confirmation grace: benefits continue for at most 72 hours.
      return all(true, 'payment_pending');
    case 'frozen':
      return { ...all(false, 'frozen'), collection: true };
    case 'ended':
      return { ...all(false, 'inactive'), collection: true };
    default:
      return all(false, 'inactive');
  }
}

function all(on: boolean, operationalStatus: Entitlements['operationalStatus']): Entitlements {
  return {
    benefitsActive: on,
    earning: on,
    publishing: on,
    campaigns: on,
    nearbyAlerts: on,
    newPurchaseQr: on,
    collection: on,
    operationalStatus,
  };
}

/**
 * Rewards legitimately earned while benefits were active, including during the confirmation
 * grace period, stay valid whatever the payment outcome (R3, rule 3). A later freeze or a
 * failed confirmation never revokes them.
 */
export function earnedRewardRemainsValid(statusWhenEarned: SubscriptionStatus | 'none'): boolean {
  return entitlementsFor(statusWhenEarned).earning;
}

export type PurchaseKind = 'addon' | 'extension' | 'upgrade';

/**
 * Whether the retailer may start a paid change now. While a payment is uncertain, upgrades,
 * term extensions and additional shops wait (R3, rule 14). A frozen retailer may buy a new
 * term at a higher tier (business flow, upgrade paragraph), nothing else.
 */
export function purchaseBlockedReason(
  status: SubscriptionStatus | 'none',
  kind: PurchaseKind,
  paymentUncertain: boolean,
): 'payment_confirmation_pending' | 'subscription_frozen' | 'subscription_inactive' | null {
  if (paymentUncertain || status === 'renewal_pending_confirmation') return 'payment_confirmation_pending';
  if (status === 'frozen') return kind === 'upgrade' ? null : 'subscription_frozen';
  if (status !== 'active') return 'subscription_inactive';
  return null;
}
