import { sql } from 'kysely';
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
 * Every fact it reads is written once and guarded by migrations 0007 and 0008: covered periods,
 * invoice settlement times, attempt uncertainty and first resolution, slot payment, activation and
 * end dates, and the shop's first activation.
 *
 * **One snapshot.** All facts are read by a single SQL statement. Under PostgreSQL's default
 * isolation (read committed) one statement sees one snapshot, so the evaluation never mixes a
 * settlement, an upgrade, a slot activation or a removal half-applied by a concurrent transaction,
 * whatever the caller's transaction does. It takes no lock: it never waits for, or blocks, a billing
 * or loyalty transaction, so it adds nothing to their lock order.
 */
interface FactsRow {
  subscription: {
    id: string;
    status: string;
    frozen_at: string | null;
    term_started_at: string | null;
  } | null;
  periods: { starts_at: string; ends_at: string; superseded_at: string | null; paid_at: string | null }[];
  grace: { renewal_for: string; uncertain_since: string | null; resolved_at: string | null }[];
  shop: { activated_at: string | null; lifecycle: string } | null;
  slots: {
    status: string;
    subscribed_at: string | null;
    activated_at: string | null;
    ended_at: string | null;
    removal_effective_at: string | null;
  }[];
}

const toDate = (value: string | null): Date | null => (value === null ? null : new Date(value));

async function loadFacts(
  db: Db | Trx,
  retailerId: string,
  shopId: string | null,
): Promise<{ account: HistoryFacts; shop: ShopHistoryFacts }> {
  const { rows } = await sql<FactsRow>`
    WITH sub AS (
      SELECT id, status, frozen_at, term_started_at FROM subscriptions WHERE retailer_id = ${retailerId}
    )
    SELECT
      (SELECT row_to_json(sub) FROM sub) AS subscription,
      (SELECT coalesce(json_agg(json_build_object(
                'starts_at', p.starts_at, 'ends_at', p.ends_at,
                'superseded_at', p.superseded_at, 'paid_at', i.paid_at)), '[]'::json)
         FROM covered_periods p
         JOIN sub ON sub.id = p.subscription_id
         LEFT JOIN invoices i ON i.id = p.invoice_id AND i.status = 'paid'
        WHERE p.retailer_id = ${retailerId}) AS periods,
      (SELECT coalesce(json_agg(json_build_object(
                'renewal_for', i.renewal_for, 'uncertain_since', a.uncertain_since,
                'resolved_at', a.resolved_at)), '[]'::json)
         FROM payment_attempts a
         JOIN invoices i ON i.id = a.invoice_id
         JOIN sub ON sub.id = i.subscription_id
        WHERE a.retailer_id = ${retailerId} AND i.kind = 'renewal' AND i.renewal_for IS NOT NULL
          AND a.purpose = 'renewal' AND a.grace_applies AND a.uncertain_since IS NOT NULL) AS grace,
      (SELECT json_build_object('activated_at', s.activated_at, 'lifecycle', s.lifecycle_status)
         FROM shops s WHERE s.retailer_id = ${retailerId} AND s.id = ${shopId}::uuid) AS shop,
      (SELECT coalesce(json_agg(json_build_object(
                'status', sl.status, 'subscribed_at', sl.subscribed_at, 'activated_at', sl.activated_at,
                'ended_at', sl.ended_at, 'removal_effective_at', sl.removal_effective_at)), '[]'::json)
         FROM subscription_slots sl
        WHERE sl.retailer_id = ${retailerId} AND sl.shop_id = ${shopId}::uuid) AS slots`.execute(db);
  const row = rows[0] as FactsRow;
  const sub = row.subscription;
  return {
    account: sub
      ? {
          subscription: {
            status: sub.status,
            frozenAt: toDate(sub.frozen_at),
            termStartedAt: toDate(sub.term_started_at),
          },
          coveredPeriods: row.periods.map((period) => ({
            startsAt: new Date(period.starts_at),
            endsAt: new Date(period.ends_at),
            supersededAt: toDate(period.superseded_at),
            activatedAt: toDate(period.paid_at),
          })),
          graceAttempts: row.grace.map((attempt) => ({
            renewalFor: new Date(attempt.renewal_for),
            uncertainSince: toDate(attempt.uncertain_since),
            resolvedAt: toDate(attempt.resolved_at),
          })),
        }
      : { subscription: null, coveredPeriods: [], graceAttempts: [] },
    shop: {
      shopActivatedAt: toDate(row.shop?.activated_at ?? null),
      shopLifecycle: row.shop?.lifecycle ?? null,
      slots: row.slots.map((slot) => ({
        status: slot.status,
        subscribedAt: toDate(slot.subscribed_at),
        activatedAt: toDate(slot.activated_at),
        endedAt: toDate(slot.ended_at),
        removalEffectiveAt: toDate(slot.removal_effective_at),
      })),
    },
  };
}

export async function loadHistoryFacts(db: Db | Trx, retailerId: string): Promise<HistoryFacts> {
  return (await loadFacts(db, retailerId, null)).account;
}

export async function loadShopHistoryFacts(
  db: Db | Trx,
  retailerId: string,
  shopId: string,
): Promise<ShopHistoryFacts> {
  return (await loadFacts(db, retailerId, shopId)).shop;
}

/**
 * Were earning benefits available for this retailer (and shop) at the original instant `at`?
 * `eligible`, `ineligible` with a reason, or `unresolved` when a needed fact is missing; never a
 * guess. Read-only, from one consistent snapshot.
 */
export async function loadHistoricalEntitlement(
  db: Db | Trx,
  retailerId: string,
  at: Date,
  shopId?: string,
): Promise<HistoricalEntitlement> {
  const facts = await loadFacts(db, retailerId, shopId ?? null);
  return historicalEntitlementAt(facts.account, at, shopId ? facts.shop : undefined);
}

/**
 * When benefits were actually available (merged intervals), from the same facts and policy as
 * historical entitlement. Compensation subtracts these from the paid service period.
 */
export async function loadAvailability(db: Db | Trx, retailerId: string): Promise<Interval[]> {
  return availabilityIntervals(await loadHistoryFacts(db, retailerId));
}
