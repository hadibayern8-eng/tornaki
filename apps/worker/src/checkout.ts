import { sql, type Kysely, type Transaction } from 'kysely';
import { insertAuditEvent, type Database } from '@tornaki/db';
import { postExpiryCollectionDeadline } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';

type Trx = Transaction<Database>;

/**
 * Checkout background work (phase 04; docs/decisions/0017, worker). Every sweep is safely
 * repeatable by any number of workers: candidates are found by the partial deadline indexes, each
 * one is handled in its own short transaction that locks the sale with SKIP LOCKED (a sale a
 * cashier or shopper is changing right now is left for the next pass), rechecks the committed
 * state and the deadline against the clock, and only then writes. Sweeps never credit, allocate
 * or release anything: they only close what lapsed. An approved sale awaiting payment is never
 * touched by any of them.
 */
export interface CheckoutSweepResult {
  qrExpired: number;
  claimsExpired: number;
  parksExpired: number;
  notices: number;
}

async function lockSaleSkip(trx: Trx, saleId: string) {
  return trx
    .selectFrom('sales')
    .selectAll()
    .where('id', '=', saleId)
    .forUpdate()
    .skipLocked()
    .executeTakeFirst();
}

async function bump(
  trx: Trx,
  sale: { id: string; version: number },
  set: Record<string, unknown>,
  now: Date,
) {
  await trx
    .updateTable('sales')
    .set({ ...set, version: sale.version + 1, updated_at: now })
    .where('id', '=', sale.id)
    .where('version', '=', sale.version)
    .execute();
}

/** Unscanned purchase QRs past their first-scan window: invalidated; the sale reads qr_expired. */
export async function expireQrTokens(db: Kysely<Database>, clock: Clock, limit = 100): Promise<number> {
  const now = clock.now();
  const due = await db
    .selectFrom('qr_tokens')
    .select(['id', 'sale_id'])
    .where('scanned_at', 'is', null)
    .where('invalidated_at', 'is', null)
    .where('first_scan_deadline', '<=', now)
    .orderBy('first_scan_deadline')
    .limit(limit)
    .execute();
  let count = 0;
  for (const token of due) {
    const done = await db.transaction().execute(async (trx) => {
      const sale = await lockSaleSkip(trx, token.sale_id);
      if (!sale) return false;
      const live = await trx
        .selectFrom('qr_tokens')
        .select('id')
        .where('id', '=', token.id)
        .where('scanned_at', 'is', null)
        .where('invalidated_at', 'is', null)
        .where('first_scan_deadline', '<=', now)
        .forUpdate()
        .executeTakeFirst();
      if (!live) return false;
      await trx
        .updateTable('qr_tokens')
        .set({ invalidated_at: now, invalidated_reason: 'expired' })
        .where('id', '=', token.id)
        .execute();
      if (sale.status === 'issued') await bump(trx, sale, { status: 'qr_expired' }, now);
      return true;
    });
    if (done) count += 1;
  }
  return count;
}

/**
 * Pending claims past their deadline: closed, and a sale still waiting at `scanned` becomes
 * expired (no credit was ever recorded for it; an open offer lapses without a slot).
 */
export async function expirePendingClaims(db: Kysely<Database>, clock: Clock, limit = 100): Promise<number> {
  const now = clock.now();
  const due = await db
    .selectFrom('pending_claims')
    .select(['id', 'sale_id'])
    .where('status', '=', 'open')
    .where('expires_at', '<=', now)
    .orderBy('expires_at')
    .limit(limit)
    .execute();
  let count = 0;
  for (const claim of due) {
    const done = await db.transaction().execute(async (trx) => {
      const sale = await lockSaleSkip(trx, claim.sale_id);
      if (!sale) return false;
      const open = await trx
        .selectFrom('pending_claims')
        .select('id')
        .where('id', '=', claim.id)
        .where('status', '=', 'open')
        .where('expires_at', '<=', now)
        .forUpdate()
        .executeTakeFirst();
      if (!open) return false;
      await trx.updateTable('pending_claims').set({ status: 'expired' }).where('id', '=', claim.id).execute();
      if (sale.status === 'scanned') {
        await bump(
          trx,
          sale,
          {
            status: 'expired',
            offer_status: sale.offer_status === 'open' ? 'lapsed' : sale.offer_status,
            closed_at: now,
          },
          now,
        );
      }
      return true;
    });
    if (done) count += 1;
  }
  return count;
}

/**
 * Parked, unapproved sales past their parking deadline: the attempt closes as expired. No slot was
 * held and no credit recorded, so nothing is released or reversed, and nothing becomes a confirmed
 * purchase. The status filter is the guarantee that an approved sale is never voided by this timer.
 */
export async function expireParkedSales(db: Kysely<Database>, clock: Clock, limit = 100): Promise<number> {
  const now = clock.now();
  const due = await db
    .selectFrom('sales')
    .select('id')
    .where('status', '=', 'parked')
    .where('park_expires_at', '<=', now)
    .orderBy('park_expires_at')
    .limit(limit)
    .execute();
  let count = 0;
  for (const row of due) {
    const done = await db.transaction().execute(async (trx) => {
      const sale = await lockSaleSkip(trx, row.id);
      if (!sale || sale.status !== 'parked' || !sale.park_expires_at || sale.park_expires_at > now)
        return false;
      await trx
        .updateTable('pending_claims')
        .set({ status: 'expired' })
        .where('sale_id', '=', sale.id)
        .where('status', '=', 'open')
        .execute();
      await bump(
        trx,
        sale,
        {
          status: 'expired',
          offer_status: sale.offer_status === 'open' ? 'lapsed' : sale.offer_status,
          parked_at: null,
          park_expires_at: null,
          parked_by: null,
          closed_at: now,
        },
        now,
      );
      await insertAuditEvent(trx, now, {
        action: 'sale.park_expired',
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        details: { saleId: sale.id },
      });
      return true;
    });
    if (done) count += 1;
  }
  return count;
}

/**
 * Reward-ready notices (transactional, no promotional content): each `loyalty.reward_earned`
 * outbox event becomes one in-app notice for its customer, once (unique per event and per reward).
 * The notice's commit is the confirmed delivery. A reward earned after its program ended (a delayed
 * outage credit) gets its individual collection deadline here, seven calendar days from that
 * delivery in the program's zone, never earlier and never from an unconfirmed send.
 */
export async function deliverRewardNotices(db: Kysely<Database>, clock: Clock, limit = 50): Promise<number> {
  const now = clock.now();
  const claimed = await db.transaction().execute(async (trx) => {
    const { rows } = await sql<{
      id: string;
      event_id: string;
      payload: { rewardId?: string };
      attempts: number;
    }>`
      SELECT id, event_id, payload, attempts FROM outbox
      WHERE published_at IS NULL AND dead_at IS NULL AND topic = 'loyalty.reward_earned'
        AND (next_attempt_at IS NULL OR next_attempt_at <= ${now})
      ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED`.execute(trx);
    for (const row of rows) {
      await trx
        .updateTable('outbox')
        .set({ next_attempt_at: new Date(now.getTime() + 60_000), attempts: row.attempts + 1 })
        .where('id', '=', row.id)
        .execute();
    }
    return rows;
  });
  let count = 0;
  for (const event of claimed) {
    await db.transaction().execute(async (trx) => {
      const reward = event.payload.rewardId
        ? await trx
            .selectFrom('program_rewards as r')
            .innerJoin('programs as p', 'p.id', 'r.program_id')
            .select([
              'r.id',
              'r.customer_id',
              'r.retailer_id',
              'r.earned_at',
              'r.individual_collect_until',
              'p.ends_at',
              'p.time_zone',
            ])
            .where('r.id', '=', event.payload.rewardId)
            .forUpdate('r')
            .executeTakeFirst()
        : undefined;
      if (reward) {
        const notice = await trx
          .insertInto('customer_notices')
          .values({
            customer_id: reward.customer_id,
            retailer_id: reward.retailer_id,
            kind: 'reward_ready',
            reward_id: reward.id,
            outbox_event_id: event.event_id,
            delivered_at: now,
          })
          .onConflict((conflict) => conflict.doNothing())
          .returning('delivered_at')
          .executeTakeFirst();
        if (
          notice &&
          reward.earned_at.getTime() >= reward.ends_at.getTime() &&
          reward.individual_collect_until === null
        ) {
          const until = postExpiryCollectionDeadline(notice.delivered_at, reward.time_zone);
          await trx
            .updateTable('program_rewards')
            .set({ individual_collect_until: until })
            .where('id', '=', reward.id)
            .execute();
        }
      }
      await trx
        .updateTable('outbox')
        .set({ published_at: now, last_error: null })
        .where('id', '=', event.id)
        .execute();
    });
    count += 1;
  }
  return count;
}

export async function runCheckoutSweeps(db: Kysely<Database>, clock: Clock): Promise<CheckoutSweepResult> {
  return {
    qrExpired: await expireQrTokens(db, clock),
    claimsExpired: await expirePendingClaims(db, clock),
    parksExpired: await expireParkedSales(db, clock),
    notices: await deliverRewardNotices(db, clock),
  };
}
