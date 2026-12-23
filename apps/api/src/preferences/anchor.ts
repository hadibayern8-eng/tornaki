import { sql, type Transaction } from 'kysely';
import type { Database } from '@tornaki/db';

type Trx = Transaction<Database>;

/**
 * The customer anchor (docs/decisions/0022, sections 6.1 and 6.3, M1): one `customer_messaging_profiles` row
 * per customer, created lazily and then locked `FOR NO KEY UPDATE`. Every change to a customer's marketing
 * eligibility (consent, mutes, device bindings, the reported zone) and, from checkpoint 5, every dispatch
 * decision for that customer takes it first, so they are serialized per customer and only per customer. A
 * missing preference row is covered too: the anchor exists before any preference does (race 14).
 *
 * Lock order (0022, section 6.3): the command prefix (operation claim, then the session), then M1, then the
 * customer's messaging rows (device bindings ascending by ID), then any retailer-side row by share lock.
 * Kept in the API until the checkpoint 5 worker needs it too; it then moves unchanged to the shared
 * messaging package that 0022 section 3 describes.
 */
export async function lockCustomerMessaging(trx: Trx, customerId: string, now: Date): Promise<void> {
  await lockCustomersMessaging(trx, [customerId], now);
}

/**
 * Several anchors (a device moving between accounts): always in ascending customer ID, so two such commands
 * can never wait for each other in opposite orders.
 */
export async function lockCustomersMessaging(
  trx: Trx,
  customerIds: readonly string[],
  now: Date,
): Promise<void> {
  const ordered = [...new Set(customerIds)].sort();
  for (const customerId of ordered) {
    await trx
      .insertInto('customer_messaging_profiles')
      .values({ customer_id: customerId, created_at: now, updated_at: now })
      .onConflict((conflict) => conflict.column('customer_id').doNothing())
      .execute();
    await trx
      .selectFrom('customer_messaging_profiles')
      .select('customer_id')
      .where('customer_id', '=', customerId)
      .forNoKeyUpdate()
      .executeTakeFirstOrThrow();
  }
}

/** Record that a customer's marketing eligibility changed (the anchor must be held). */
export async function bumpEligibility(trx: Trx, customerId: string, now: Date): Promise<void> {
  await trx
    .updateTable('customer_messaging_profiles')
    .set({
      eligibility_version: sql`eligibility_version + 1`,
      updated_at: sql`greatest(updated_at, ${now}::timestamptz)`,
    })
    .where('customer_id', '=', customerId)
    .execute();
}
