import {
  availabilityIntervals,
  historicalEntitlementAt,
  type HistoricalEntitlement,
  type HistoryFacts,
  type Interval,
  type ShopHistoryFacts,
} from '@tornaki/domain';
import type { Db, Trx } from './context.js';

/**
 * Historical entitlement from stored facts (docs/decisions/0015; the pure policy is
 * `historicalEntitlementAt` in @tornaki/domain). Use it to judge earning at a purchase instant;
 * use `loadEffectiveEntitlement` for what a retailer may do now. Phase 04 calls it (through the
 * ledger) for ordinary claims, pending claims and outage receipts alike, always with the original
 * purchase time.
 *
 * Every fact it reads is written once and guarded by migration 0007: covered periods, invoice
 * settlement times, attempt uncertainty and first resolution, slot payment and end dates.
 */
export async function loadHistoryFacts(db: Db | Trx, retailerId: string): Promise<HistoryFacts> {
  const sub = await db
    .selectFrom('subscriptions')
    .select(['id', 'status', 'frozen_at', 'term_started_at'])
    .where('retailer_id', '=', retailerId)
    .executeTakeFirst();
  if (!sub) return { subscription: null, coveredPeriods: [], graceAttempts: [] };
  const periods = await db
    .selectFrom('covered_periods as p')
    .leftJoin('invoices as i', (join) => join.onRef('i.id', '=', 'p.invoice_id').on('i.status', '=', 'paid'))
    .select(['p.starts_at', 'p.ends_at', 'p.superseded_at', 'i.paid_at'])
    .where('p.retailer_id', '=', retailerId)
    .where('p.subscription_id', '=', sub.id)
    .execute();
  const grace = await db
    .selectFrom('payment_attempts as a')
    .innerJoin('invoices as i', 'i.id', 'a.invoice_id')
    .select(['i.renewal_for', 'a.uncertain_since', 'a.resolved_at'])
    .where('a.retailer_id', '=', retailerId)
    .where('i.subscription_id', '=', sub.id)
    .where('i.kind', '=', 'renewal')
    .where('a.purpose', '=', 'renewal')
    .where('a.grace_applies', '=', true)
    .where('a.uncertain_since', 'is not', null)
    .execute();
  return {
    subscription: { status: sub.status, frozenAt: sub.frozen_at, termStartedAt: sub.term_started_at },
    coveredPeriods: periods.map((period) => ({
      startsAt: period.starts_at,
      endsAt: period.ends_at,
      supersededAt: period.superseded_at,
      activatedAt: period.paid_at ?? null,
    })),
    graceAttempts: grace
      .filter((row) => row.renewal_for !== null)
      .map((row) => ({
        renewalFor: row.renewal_for as Date,
        uncertainSince: row.uncertain_since,
        resolvedAt: row.resolved_at,
      })),
  };
}

export async function loadShopHistoryFacts(
  db: Db | Trx,
  retailerId: string,
  shopId: string,
): Promise<ShopHistoryFacts> {
  const shop = await db
    .selectFrom('shops')
    .select(['activated_at'])
    .where('retailer_id', '=', retailerId)
    .where('id', '=', shopId)
    .executeTakeFirst();
  const slots = await db
    .selectFrom('subscription_slots')
    .select(['status', 'subscribed_at', 'ended_at', 'removal_effective_at'])
    .where('retailer_id', '=', retailerId)
    .where('shop_id', '=', shopId)
    .execute();
  return {
    shopActivatedAt: shop?.activated_at ?? null,
    slots: slots.map((slot) => ({
      status: slot.status,
      subscribedAt: slot.subscribed_at,
      endedAt: slot.ended_at,
      removalEffectiveAt: slot.removal_effective_at,
    })),
  };
}

/**
 * Were earning benefits available for this retailer (and shop) at the original instant `at`?
 * `eligible`, `ineligible` with a reason, or `unresolved` when a needed fact is missing; never a
 * guess. Read-only.
 */
export async function loadHistoricalEntitlement(
  db: Db | Trx,
  retailerId: string,
  at: Date,
  shopId?: string,
): Promise<HistoricalEntitlement> {
  const facts = await loadHistoryFacts(db, retailerId);
  const shop = shopId ? await loadShopHistoryFacts(db, retailerId, shopId) : undefined;
  return historicalEntitlementAt(facts, at, shop);
}

/** When benefits were actually available (merged intervals), for compensation. */
export async function loadAvailability(db: Db | Trx, retailerId: string): Promise<Interval[]> {
  return availabilityIntervals(await loadHistoryFacts(db, retailerId));
}
