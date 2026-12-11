import {
  effectiveEntitlement,
  shopCovered,
  type EffectiveEntitlement,
  type SubscriptionStatus,
} from '@tornaki/domain';
import type { Db, Trx } from './context.js';

/**
 * The one place backend code asks "what may this retailer do now?" (review finding 3,
 * docs/product/billing.md "Effective entitlement"). It reads stored facts only (no provider
 * call) and judges them against the injected clock, so a stale `active` or
 * `renewal_pending_confirmation` never outlives paid coverage or the 72-hour grace. Phase 03
 * earning, publishing and purchase-QR checks must call this, not read `subscriptions.status`.
 */
export interface EffectiveView extends EffectiveEntitlement {
  storedStatus: SubscriptionStatus | 'none';
  paidThrough: Date | null;
  /** Only when a shop was asked about: whether its slot is covered now. */
  shopCovered?: boolean;
}

export async function loadEffectiveEntitlement(
  db: Db | Trx,
  retailerId: string,
  now: Date,
  shopId?: string,
): Promise<EffectiveView> {
  const sub = await db
    .selectFrom('subscriptions')
    .select(['id', 'status', 'paid_through', 'cancel_at_period_end'])
    .where('retailer_id', '=', retailerId)
    .executeTakeFirst();
  if (!sub) {
    const none = effectiveEntitlement({
      status: 'none',
      paidThrough: null,
      cancelAtPeriodEnd: false,
      uncertainRenewalFor: null,
      now,
    });
    return { ...none, storedStatus: 'none', paidThrough: null, ...(shopId ? { shopCovered: false } : {}) };
  }
  // A qualifying attempt: an automatic renewal attempt, uncertain now, for the current renewal date.
  const uncertain = await db
    .selectFrom('payment_attempts as a')
    .innerJoin('invoices as i', 'i.id', 'a.invoice_id')
    .select('i.renewal_for')
    .where('a.retailer_id', '=', retailerId)
    .where('i.subscription_id', '=', sub.id)
    .where('a.status', '=', 'uncertain')
    .where('a.grace_applies', '=', true)
    .where('i.kind', '=', 'renewal')
    .orderBy('i.renewal_for', 'desc')
    .executeTakeFirst();
  const view = effectiveEntitlement({
    status: sub.status as SubscriptionStatus,
    paidThrough: sub.paid_through,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    uncertainRenewalFor: uncertain?.renewal_for ?? null,
    now,
  });
  const result: EffectiveView = {
    ...view,
    storedStatus: sub.status as SubscriptionStatus,
    paidThrough: sub.paid_through,
  };
  if (shopId) {
    const slot = await db
      .selectFrom('subscription_slots')
      .select(['status', 'removal_effective_at'])
      .where('retailer_id', '=', retailerId)
      .where('subscription_id', '=', sub.id)
      .where('shop_id', '=', shopId)
      .where('status', 'in', ['active', 'removal_scheduled'])
      .executeTakeFirst();
    result.shopCovered =
      view.entitlements.benefitsActive &&
      slot !== undefined &&
      shopCovered({ status: slot.status, removalEffectiveAt: slot.removal_effective_at }, now);
  }
  return result;
}

/** The stored-status vocabulary the purchase guards understand, for an effective state. */
export function statusForPurchase(view: EffectiveEntitlement): SubscriptionStatus | 'none' {
  switch (view.state) {
    case 'grace':
      return 'renewal_pending_confirmation';
    case 'lapsed':
      return 'frozen';
    default:
      return view.state as SubscriptionStatus | 'none';
  }
}
