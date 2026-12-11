import { entitlementsFor, type Entitlements } from './entitlements.js';
import { UNCERTAIN_PAYMENT_POLICY, type SubscriptionStatus } from './state.js';

/**
 * Time-aware effective entitlement (docs/product/billing.md, "Effective entitlement"). The stored
 * status is what the worker last wrote; this function decides what it means *now*, from the paid
 * coverage, a qualifying uncertain renewal and the injected clock, so a delayed or stopped worker
 * never grants benefits beyond paid coverage or the 72-hour confirmation grace.
 */
export type EffectiveState =
  | 'none'
  | 'awaiting_approval'
  | 'awaiting_initial_payment'
  | 'active'
  | 'grace'
  | 'lapsed'
  | 'frozen'
  | 'ended';

export interface CoverageFacts {
  status: SubscriptionStatus | 'none';
  paidThrough: Date | null;
  cancelAtPeriodEnd: boolean;
  /** The renewal date of an automatic renewal attempt that is uncertain now, if any. */
  uncertainRenewalFor: Date | null;
  now: Date;
}

export interface EffectiveEntitlement {
  state: EffectiveState;
  entitlements: Entitlements;
  /** When benefits stop unless something changes: paid-through, or the end of grace. */
  benefitsUntil: Date | null;
  /** The stored status is behind the clock (the worker has not caught up). */
  stale: boolean;
}

export function graceEndsAt(renewalFor: Date): Date {
  return new Date(renewalFor.getTime() + UNCERTAIN_PAYMENT_POLICY.graceMs);
}

export function effectiveEntitlement(facts: CoverageFacts): EffectiveEntitlement {
  const now = facts.now.getTime();
  const result = (state: EffectiveState, until: Date | null, stale: boolean): EffectiveEntitlement => ({
    state,
    entitlements: entitlementsFor(
      state === 'grace'
        ? 'renewal_pending_confirmation'
        : state === 'lapsed'
          ? 'frozen'
          : state === 'active'
            ? 'active'
            : state,
    ),
    benefitsUntil: until,
    stale,
  });
  if (facts.status !== 'active' && facts.status !== 'renewal_pending_confirmation') {
    return result(facts.status, null, false);
  }
  const paid = facts.paidThrough;
  if (paid && now < paid.getTime()) return result('active', paid, facts.status !== 'active');
  if (facts.cancelAtPeriodEnd) return result('ended', null, true);
  const qualifying =
    paid !== null &&
    facts.uncertainRenewalFor !== null &&
    facts.uncertainRenewalFor.getTime() === paid.getTime() &&
    now < graceEndsAt(paid).getTime();
  if (qualifying && paid) {
    return result('grace', graceEndsAt(paid), facts.status !== 'renewal_pending_confirmation');
  }
  return result('lapsed', null, true);
}

/** An additional shop is covered until its confirmed removal date (revision R9). */
export function shopCovered(slot: { status: string; removalEffectiveAt: Date | null }, now: Date): boolean {
  if (slot.status === 'active') return true;
  if (slot.status === 'removal_scheduled') {
    return slot.removalEffectiveAt === null || now.getTime() < slot.removalEffectiveAt.getTime();
  }
  return false;
}
