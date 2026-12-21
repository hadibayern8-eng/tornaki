import { sql, type Kysely } from 'kysely';
import type { PageQuery } from '@tornaki/contracts';
import { localDateText, type Database } from '@tornaki/db';
import { CHECKOUT_LIMITS, NEVER_SCANNED_STATUSES, type PurchaseInputs } from '@tornaki/domain';
import { invalidRequest } from '../errors.js';
import { pageOf } from '../pagination.js';
import type { OutageClaimRow } from './outage-model.js';
import { effectiveStatus } from './sale-model.js';

/** The recorded total of the whole transaction; program inputs (items, eligible spend) are never one. */
function recordedTotal(inputs: unknown) {
  const { currency, transactionSpendMinor } = inputs as PurchaseInputs;
  return currency && transactionSpendMinor !== undefined
    ? { amountMinor: transactionSpendMinor, currency }
    : null;
}

/**
 * Online purchases that may be the one an outage claim is about although its receipt does not match
 * (business flow, revision R20; docs/decisions/0020, section 2): same shop, purchased within 15 minutes
 * of the claimed time either way, never scanned, still open, and not one the receipt matching already
 * shows (`receiptMatches`). Information only: nothing here is locked, linked or decided, and no
 * customer, token or proof is returned.
 */
export async function relatedPurchases(
  db: Kysely<Database>,
  claim: OutageClaimRow,
  query: PageQuery,
  now: Date,
) {
  const claimed = claim.purchased_at.getTime();
  const nearby = db
    .selectFrom('sales as s')
    .where('s.retailer_id', '=', claim.retailer_id)
    .where('s.shop_id', '=', claim.shop_id)
    .where('s.purchased_at', '>=', new Date(claimed - CHECKOUT_LIMITS.relatedPurchaseMs))
    .where('s.purchased_at', '<=', new Date(claimed + CHECKOUT_LIMITS.relatedPurchaseMs));
  if (query.cursor && !(await nearby.select('s.id').where('s.id', '=', query.cursor).executeTakeFirst()))
    throw invalidRequest('Unknown cursor');
  const rows = await nearby
    .leftJoin('qr_tokens as t', (join) =>
      join.onRef('t.sale_id', '=', 's.id').on('t.scanned_at', 'is', null).on('t.invalidated_at', 'is', null),
    )
    .select([
      's.id',
      's.reference',
      's.status',
      's.park_expires_at',
      's.purchased_at',
      's.receipt_reference',
      's.till_id',
      's.inputs',
      't.first_scan_deadline',
    ])
    .where('s.status', 'in', [...NEVER_SCANNED_STATUSES])
    .where('s.outage_claim_id', 'is', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('qr_tokens as scanned')
            .select('scanned.id')
            .whereRef('scanned.sale_id', '=', 's.id')
            .where('scanned.scanned_at', 'is not', null),
        ),
      ),
    )
    // Not the claimed receipt: another reference or none, another business date, or two different tills.
    .where(
      sql<boolean>`(s.receipt_reference is distinct from ${claim.receipt_reference}
        or s.business_date <> ${localDateText(claim.business_date)}::date
        or s.till_id <> ${claim.till_id}::text)`,
    )
    .$if(query.cursor !== undefined, (qb) =>
      qb.where(
        sql<boolean>`(s.purchased_at, s.id) >
          (select c.purchased_at, c.id from sales c where c.id = ${query.cursor})`,
      ),
    )
    .orderBy('s.purchased_at')
    .orderBy('s.id')
    .limit(query.limit + 1)
    .execute();
  const page = pageOf(rows, query);
  return {
    purchases: page.rows.map((sale) => ({
      id: sale.id,
      reference: sale.reference,
      status: effectiveStatus(sale, sale.first_scan_deadline, null, now),
      purchasedAt: sale.purchased_at.toISOString(),
      receiptReference: sale.receipt_reference,
      tillId: sale.till_id,
      total: recordedTotal(sale.inputs),
    })),
    nextCursor: page.nextCursor,
  };
}
