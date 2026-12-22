import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import { localDateText, safeInteger, type Database } from '@tornaki/db';
import { earningRuleOf, type EarningInputs, type EarningRule, type ReturnPolicy } from '@tornaki/domain';
import { ApiError } from '../errors.js';

type Db = Kysely<Database> | Transaction<Database>;
type Trx = Transaction<Database>;

/**
 * Final purchases as returns see them (docs/decisions/0021, section 3): a claimed or settled sale, or
 * an approved outage claim, at one shop. Their own rows never change; returns and corrections are
 * separate records. Another shop's or retailer's purchase answers exactly like a missing one.
 */
export type PurchaseKind = 'sale' | 'outage_claim';

export interface Purchase {
  kind: PurchaseKind;
  id: string;
  retailerId: string;
  shopId: string;
  customerId: string;
  /** The platform reference (sales only). */
  reference: string | null;
  receiptReference: string | null;
  tillId: string | null;
  businessDate: string;
  purchasedAt: Date;
  redemptionId: string | null;
}

export const purchaseNotFound = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'purchase_not_found', 'No such purchase at this shop');

async function readPurchase(db: Db, kind: PurchaseKind, id: string, lock: boolean): Promise<Purchase | null> {
  if (kind === 'sale') {
    let query = db
      .selectFrom('sales')
      .select([
        'id',
        'retailer_id',
        'shop_id',
        'customer_id',
        'reference',
        'receipt_reference',
        'till_id',
        'business_date',
        'purchased_at',
        'status',
      ])
      .where('id', '=', id);
    if (lock) query = query.forNoKeyUpdate();
    const sale = await query.executeTakeFirst();
    if (!sale || !sale.customer_id || (sale.status !== 'claimed' && sale.status !== 'settled')) return null;
    const redemption = await db
      .selectFrom('redemptions')
      .select('id')
      .where('sale_id', '=', sale.id)
      .where('status', '=', 'settled')
      .executeTakeFirst();
    return {
      kind,
      id: sale.id,
      retailerId: sale.retailer_id,
      shopId: sale.shop_id,
      customerId: sale.customer_id,
      reference: sale.reference,
      receiptReference: sale.receipt_reference,
      tillId: sale.till_id,
      businessDate: localDateText(sale.business_date),
      purchasedAt: sale.purchased_at,
      redemptionId: redemption?.id ?? null,
    };
  }
  let query = db
    .selectFrom('outage_claims')
    .select([
      'id',
      'retailer_id',
      'shop_id',
      'customer_id',
      'receipt_reference',
      'till_id',
      'business_date',
      'purchased_at',
      'status',
    ])
    .where('id', '=', id);
  if (lock) query = query.forNoKeyUpdate();
  const claim = await query.executeTakeFirst();
  if (!claim || claim.status !== 'approved') return null;
  return {
    kind,
    id: claim.id,
    retailerId: claim.retailer_id,
    shopId: claim.shop_id,
    customerId: claim.customer_id,
    reference: null,
    receiptReference: claim.receipt_reference,
    tillId: claim.till_id,
    businessDate: localDateText(claim.business_date),
    purchasedAt: claim.purchased_at,
    redemptionId: null,
  };
}

/** A final purchase of this shop, or 404 (missing, foreign and unfinished look the same). */
export async function findPurchase(
  db: Db,
  shopId: string,
  kind: PurchaseKind,
  id: string,
): Promise<Purchase> {
  const purchase = await readPurchase(db, kind, id, false);
  if (!purchase || purchase.shopId !== shopId) throw purchaseNotFound();
  return purchase;
}

/**
 * The purchase-level lock of every return and correction (ADR 0021, section 4): the sale or outage
 * claim row FOR NO KEY UPDATE, taken after the actor's authorization and session. It serializes every
 * mutation of the purchase without blocking the foreign keys that refer to it.
 */
export async function lockPurchase(
  trx: Trx,
  shopId: string,
  kind: PurchaseKind,
  id: string,
): Promise<Purchase> {
  const purchase = await readPurchase(trx, kind, id, true);
  if (!purchase || purchase.shopId !== shopId) throw purchaseNotFound();
  return purchase;
}

/** One program the purchase credited, with the facts its arithmetic needs. */
export interface CreditedProgram {
  programId: string;
  name: string;
  earnEntryId: string;
  version: number;
  /** The earning rule of the earn entry's own published version. */
  rule: EarningRule;
  originalInputs: EarningInputs;
  originalQuantity: number;
  returnPolicy: ReturnPolicy;
  threshold: number;
  endsAt: Date;
  timeZone: string;
}

/**
 * The programs a purchase credited, in program order: a sale's credited `sale_credits`, or an outage
 * claim's earn entries. A provisional or cancelled credit never reached the ledger and is not listed.
 */
export async function creditedPrograms(db: Db, purchase: Purchase): Promise<CreditedProgram[]> {
  const { rows } = await sql<{
    program_id: string;
    name: string;
    entry_id: string;
    program_version: number;
    quantity: string;
    earning_inputs: EarningInputs;
    return_policy: ReturnPolicy;
    threshold: number;
    ends_at: Date;
    time_zone: string;
    terms: { earning?: unknown };
  }>`
    SELECT e.program_id, p.name, e.id AS entry_id, e.program_version, e.quantity::text AS quantity,
           e.earning_inputs, p.return_policy, p.threshold, p.ends_at, p.time_zone, v.terms
      FROM ledger_entries e
      JOIN programs p ON p.id = e.program_id
      JOIN program_versions v ON v.program_id = e.program_id AND v.version = e.program_version
     WHERE e.entry_kind = 'earn'
       AND ${
         purchase.kind === 'sale'
           ? sql`e.id IN (SELECT ledger_entry_id FROM sale_credits WHERE sale_id = ${purchase.id} AND status = 'credited')`
           : sql`e.source_kind = 'outage_claim' AND e.source_ref = ${purchase.id}`
       }
     ORDER BY e.program_id`.execute(db);
  return rows.map((row) => {
    const rule = earningRuleOf(row.terms?.earning);
    if (!rule)
      throw new ApiError(HttpStatus.CONFLICT, 'version_snapshot_invalid', 'A program version cannot be read');
    return {
      programId: row.program_id,
      name: row.name,
      earnEntryId: row.entry_id,
      version: row.program_version,
      rule,
      originalInputs: row.earning_inputs ?? {},
      originalQuantity: safeInteger(row.quantity),
      returnPolicy: row.return_policy,
      threshold: row.threshold,
      endsAt: row.ends_at,
      timeZone: row.time_zone,
    };
  });
}
