import { sql, type Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import { FINAL_SALE_STATUSES, matchTill } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import { lockReceiptGroup, receiptRefusal, type ReceiptGroup } from './receipts.js';
import { updateSale, type SaleRow } from './sale-model.js';

type Trx = Transaction<Database>;

/**
 * One purchase, one credit, when an outage claim and an online purchase share a receipt (owner
 * decision 43; docs/decisions/0019). Two rules together keep it true whatever is edited later:
 * - an outage approval closes the online purchases of its receipt that nobody claimed
 *   (`sales.outage_claim_id`; the database then refuses every other change to them);
 * - no purchase can be given a receipt an outage claim already credited, so none escapes the first.
 * Both hold the receipt group, so one of a racing approval and QR issue always sees the other.
 */

/** The purchases of a receipt (same till, or a till on one side only) that could still change. */
const openSalesOf = (trx: Trx, receipt: ReceiptGroup, tillId: string | null) =>
  trx
    .selectFrom('sales')
    .where('retailer_id', '=', receipt.retailerId)
    .where('shop_id', '=', receipt.shopId)
    .where('business_date', '=', sql<Date>`${receipt.businessDate}::date`)
    .where('receipt_reference', '=', receipt.receiptReference)
    .where('status', 'not in', [...FINAL_SALE_STATUSES])
    .where('outage_claim_id', 'is', null)
    .$if(tillId !== null, (qb) =>
      qb.where((eb) => eb.or([eb('till_id', 'is', null), eb('till_id', '=', tillId)])),
    );

/**
 * Lock the open purchases of a receipt whose group the caller holds, without ever waiting: a sale
 * someone else holds may itself be waiting for the group. Those are returned as `busy`; the caller
 * must not credit the receipt while there are any.
 */
export async function lockOpenSales(trx: Trx, receipt: ReceiptGroup, tillId: string | null) {
  const held: SaleRow[] = await openSalesOf(trx, receipt, tillId)
    .selectAll()
    .orderBy('id')
    .forUpdate()
    .skipLocked()
    .execute();
  const open = await openSalesOf(trx, receipt, tillId).select('id').execute();
  const locked = new Set(held.map((sale) => sale.id));
  return { held, busy: new Set(open.map((sale) => sale.id).filter((id) => !locked.has(id))) };
}

/** Close the held purchases: their loyalty is the outage claim's. Returns their references. */
export async function reconcileSales(
  trx: Trx,
  clock: Clock,
  sales: readonly SaleRow[],
  by: { outageClaimId: string; actorUserId: string; now: Date },
): Promise<string[]> {
  for (const sale of sales) {
    await updateSale(trx, sale, { outage_claim_id: by.outageClaimId }, by.now);
    await writeAudit(trx, clock, {
      action: 'sale.outage_reconciled',
      actorUserId: by.actorUserId,
      retailerId: sale.retailer_id,
      shopId: sale.shop_id,
      details: { saleId: sale.id, outageClaimId: by.outageClaimId, status: sale.status },
    });
  }
  return sales.map((sale) => sale.reference);
}

/**
 * Before a purchase is created with, or issued a QR for, a receipt: refuse one an outage claim already
 * credited. Taken after the sale, so the lock order is an online claim's. Two different tills stay
 * two receipts.
 */
export async function requireReceiptNotOutageCredited(
  trx: Trx,
  receipt: Omit<ReceiptGroup, 'receiptReference'> & {
    receiptReference: string | null;
    tillId: string | null;
  },
): Promise<void> {
  if (receipt.receiptReference === null) return;
  const group = { ...receipt, receiptReference: receipt.receiptReference };
  await lockReceiptGroup(trx, group);
  const credits = await trx
    .selectFrom('receipt_credits')
    .select('till_id')
    .where('retailer_id', '=', group.retailerId)
    .where('shop_id', '=', group.shopId)
    .where('business_date', '=', sql<Date>`${group.businessDate}::date`)
    .where('receipt_reference', '=', group.receiptReference)
    .where('source_kind', '=', 'outage_claim')
    .execute();
  const matches = credits.map((credit) => matchTill(receipt.tillId, credit.till_id));
  if (matches.includes('same')) throw receiptRefusal('duplicate');
  if (matches.includes('ambiguous')) throw receiptRefusal('till_ambiguous');
}
