import { sql, type Kysely, type Transaction } from 'kysely';
import { localDateText, type Database } from '@tornaki/db';
import { matchTill, onlineResolution, type OnlineResolution, type SaleStatus } from '@tornaki/domain';
import type { OutageClaimRow } from './outage-model.js';
import { effectiveStatus } from './sale-model.js';

type Db = Kysely<Database> | Transaction<Database>;

/**
 * What else exists for the receipt of an outage claim (docs/decisions/0018): competing claims of
 * other customers, credits already recorded, and online purchases. One implementation serves the
 * review page (many claims, a fixed number of queries) and the decision, which reads it again inside
 * its transaction after locking the receipt group.
 */
export interface OnlineMatch {
  id: string;
  reference: string;
  /** The status as server time reads it, before any sweep writes it. */
  status: SaleStatus;
  resolution: OnlineResolution;
  purchasedAt: string;
  receiptReference: string | null;
  tillId: string | null;
  /**
   * receipt: the same receipt and till. till_ambiguous: the same reference, with a till on one side
   * only. claimant_no_receipt: the claimant's own purchase here that day, recorded without a receipt.
   */
  match: 'receipt' | 'till_ambiguous' | 'claimant_no_receipt';
}

export interface ReceiptMatches {
  /** Unresolved claims (pending or with support) of other customers for the same or an ambiguous receipt. */
  rivals: { id: string; status: OutageClaimRow['status'] }[];
  credits: { source: 'sale' | 'outage_claim'; tillId: string | null; match: 'same' | 'ambiguous' }[];
  online: OnlineMatch[];
}

/** Why an ordinary approval cannot credit this claim now, most decisive first. */
export type ApprovalBlocker =
  | 'receipt_already_credited'
  | 'receipt_ownership_contested'
  | 'receipt_till_ambiguous'
  | 'online_transaction_unresolved';

export function approvalBlocker(matches: ReceiptMatches): ApprovalBlocker | null {
  if (matches.credits.some((credit) => credit.match === 'same')) return 'receipt_already_credited';
  if (matches.rivals.length > 0) return 'receipt_ownership_contested';
  if (matches.credits.length > 0) return 'receipt_till_ambiguous';
  if (matches.online.some((sale) => sale.resolution === 'unresolved')) return 'online_transaction_unresolved';
  return null;
}

/** The matches of claims at one shop. */
export async function receiptMatches(
  db: Db,
  scope: { retailerId: string; shopId: string },
  claims: readonly OutageClaimRow[],
  now: Date,
): Promise<Map<string, ReceiptMatches>> {
  if (claims.length === 0) return new Map();
  const dates = claims.map((claim) => localDateText(claim.business_date));
  const receipts = claims.map((claim) => claim.receipt_reference);
  const customers = claims.map((claim) => claim.customer_id);
  const sameReceipt = (table: 'o' | 'r' | 's') =>
    sql<boolean>`(${sql.ref(`${table}.business_date`)}, ${sql.ref(`${table}.receipt_reference`)})
      in (select * from unnest(${dates}::date[], ${receipts}::text[]))`;

  const others = await db
    .selectFrom('outage_claims as o')
    .select(['o.id', 'o.status', 'o.customer_id', 'o.business_date', 'o.receipt_reference', 'o.till_id'])
    .where('o.retailer_id', '=', scope.retailerId)
    .where('o.shop_id', '=', scope.shopId)
    .where('o.status', 'in', ['pending', 'needs_support'])
    .where(sameReceipt('o'))
    .orderBy('o.submitted_at')
    .orderBy('o.id')
    .execute();
  const credits = await db
    .selectFrom('receipt_credits as r')
    .select(['r.source_kind', 'r.outage_claim_id', 'r.business_date', 'r.receipt_reference', 'r.till_id'])
    .where('r.retailer_id', '=', scope.retailerId)
    .where('r.shop_id', '=', scope.shopId)
    .where(sameReceipt('r'))
    .execute();
  const onlineSales = () =>
    db
      .selectFrom('sales as s')
      .leftJoin('pending_claims as p', (join) =>
        join.onRef('p.sale_id', '=', 's.id').on('p.status', '=', 'open'),
      )
      .leftJoin('qr_tokens as t', (join) =>
        join
          .onRef('t.sale_id', '=', 's.id')
          .on('t.scanned_at', 'is', null)
          .on('t.invalidated_at', 'is', null),
      )
      .select([
        's.id',
        's.reference',
        's.status',
        's.park_expires_at',
        's.purchased_at',
        's.business_date',
        's.receipt_reference',
        's.till_id',
        's.customer_id',
        'p.expires_at as pending_expires_at',
        't.first_scan_deadline',
      ])
      .where('s.retailer_id', '=', scope.retailerId)
      .where('s.shop_id', '=', scope.shopId)
      .orderBy('s.created_at')
      .orderBy('s.id');
  const byReceipt = await onlineSales().where(sameReceipt('s')).execute();
  // A purchase recorded without a receipt cannot be matched by it; the claimant's own one of that day
  // may still be this purchase (an approved offer has no receipt until Confirm paid).
  const byClaimant = await onlineSales()
    .where('s.receipt_reference', 'is', null)
    .where('s.status', 'in', ['approved', 'claimed', 'settled'])
    .where(
      sql<boolean>`(s.customer_id, s.business_date)
        in (select * from unnest(${customers}::uuid[], ${dates}::date[]))`,
    )
    .execute();

  const view = (sale: (typeof byReceipt)[number], match: OnlineMatch['match']): OnlineMatch => {
    const status = effectiveStatus(sale, sale.first_scan_deadline, sale.pending_expires_at, now);
    return {
      id: sale.id,
      reference: sale.reference,
      status,
      resolution: onlineResolution(status),
      purchasedAt: sale.purchased_at.toISOString(),
      receiptReference: sale.receipt_reference,
      tillId: sale.till_id,
      match,
    };
  };
  return new Map(
    claims.map((claim) => {
      const date = localDateText(claim.business_date);
      const same = (row: { business_date: Date; receipt_reference: string | null }) =>
        row.receipt_reference === claim.receipt_reference && localDateText(row.business_date) === date;
      const matches: ReceiptMatches = {
        rivals: others
          .filter(
            (row) =>
              same(row) &&
              row.customer_id !== claim.customer_id &&
              matchTill(claim.till_id, row.till_id) !== 'different',
          )
          .map((row) => ({ id: row.id, status: row.status })),
        credits: credits.flatMap((row) => {
          const match = matchTill(claim.till_id, row.till_id);
          return same(row) && row.outage_claim_id !== claim.id && match !== 'different'
            ? [{ source: row.source_kind, tillId: row.till_id, match }]
            : [];
        }),
        online: [
          ...byReceipt.flatMap((row) => {
            const match = matchTill(claim.till_id, row.till_id);
            return same(row) && match !== 'different'
              ? [view(row, match === 'same' ? 'receipt' : 'till_ambiguous')]
              : [];
          }),
          ...byClaimant
            .filter(
              (row) => row.customer_id === claim.customer_id && localDateText(row.business_date) === date,
            )
            .map((row) => view(row, 'claimant_no_receipt')),
        ],
      };
      return [claim.id, matches] as const;
    }),
  );
}
