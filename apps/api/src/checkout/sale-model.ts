import { HttpStatus } from '@nestjs/common';
import type { Kysely, Selectable, Transaction, Updateable } from 'kysely';
import { safeInteger, type Database, type SalesTable } from '@tornaki/db';
import { isOpen, receiptRequired, releasesCashier, type SaleStatus } from '@tornaki/domain';
import { ApiError, forbidden } from '../errors.js';
import type { SelectionView } from './selection.js';

export type SaleRow = Selectable<SalesTable>;
type Db = Kysely<Database> | Transaction<Database>;
type Trx = Transaction<Database>;

/** A sale's tenant and shop, read without a lock to authorize before anything is locked. */
export async function saleScope(db: Db, saleId: string): Promise<{ retailerId: string; shopId: string }> {
  const row = await db
    .selectFrom('sales')
    .select(['retailer_id', 'shop_id'])
    .where('id', '=', saleId)
    .executeTakeFirst();
  // An unknown sale answers exactly like another shop's: no existence oracle.
  if (!row) throw forbidden();
  return { retailerId: row.retailer_id, shopId: row.shop_id };
}

/** Lock the sale row for a state change (lock order: after the session, before tokens and offers). */
export async function lockSale(trx: Trx, saleId: string, retailerId: string): Promise<SaleRow> {
  const sale = await trx
    .selectFrom('sales')
    .selectAll()
    .where('id', '=', saleId)
    .where('retailer_id', '=', retailerId)
    .forUpdate()
    .executeTakeFirst();
  if (!sale) throw forbidden();
  return sale;
}

/**
 * Write a state change: the version rises by exactly one (the database refuses anything else) and
 * the commit wakes long polls through the sales trigger's NOTIFY.
 */
export async function updateSale(
  trx: Trx,
  sale: SaleRow,
  set: Omit<Updateable<SalesTable>, 'version' | 'updated_at'>,
  now: Date,
): Promise<SaleRow> {
  const updated = await trx
    .updateTable('sales')
    .set({ ...set, version: sale.version + 1, updated_at: now })
    .where('id', '=', sale.id)
    .where('version', '=', sale.version)
    .returningAll()
    .executeTakeFirst();
  if (!updated) throw new Error('Sale changed while locked');
  return updated;
}

export const stateConflict = (code: string, message: string, sale?: Record<string, unknown>) =>
  new ApiError(HttpStatus.CONFLICT, code, message, sale ? { details: { sale } } : {});

/** The status a reader sees: a lapsed first-scan window or pending claim reads as what it is. */
export function effectiveStatus(
  sale: Pick<SaleRow, 'status' | 'park_expires_at'>,
  liveTokenDeadline: Date | null,
  pendingExpiresAt: Date | null,
  now: Date,
): SaleStatus {
  if (sale.status === 'issued' && liveTokenDeadline && !isOpen(liveTokenDeadline, now)) return 'qr_expired';
  if (sale.status === 'scanned' && pendingExpiresAt && !isOpen(pendingExpiresAt, now)) return 'expired';
  if (parkingLapsed(sale, now)) return 'expired';
  return sale.status;
}

/** A parked sale whose time is over: closed for approval and resume at once, before the sweep writes it. */
export function parkingLapsed(sale: Pick<SaleRow, 'status' | 'park_expires_at'>, now: Date): boolean {
  return sale.status === 'parked' && sale.park_expires_at !== null && !isOpen(sale.park_expires_at, now);
}

/**
 * The cashier's view of sales: committed state only, read now. No shopper identity, no token, no
 * receipt image. `releasesCashier` tells the app when to return to the tiles. A list costs the same
 * four queries as one sale.
 */
export async function cashierViews(db: Db, sales: readonly SaleRow[], now: Date) {
  if (sales.length === 0) return [];
  const ids = sales.map((sale) => sale.id);
  const offerIds = [...new Set(sales.flatMap((sale) => (sale.offer_id ? [sale.offer_id] : [])))];
  const [tokens, pendings, offers, credits] = await Promise.all([
    db
      .selectFrom('qr_tokens')
      .select(['sale_id', 'first_scan_deadline'])
      .where('sale_id', 'in', ids)
      .where('scanned_at', 'is', null)
      .where('invalidated_at', 'is', null)
      .execute(),
    db
      .selectFrom('pending_claims')
      .select(['sale_id', 'expires_at', 'status'])
      .where('sale_id', 'in', ids)
      .execute(),
    offerIds.length === 0
      ? []
      : db
          .selectFrom('offers')
          .select(['id', 'title', 'kind', 'value_minor', 'currency', 'earns_loyalty', 'ends_at'])
          .where('id', 'in', offerIds)
          .execute(),
    db
      .selectFrom('sale_credits as c')
      .innerJoin('programs as p', 'p.id', 'c.program_id')
      .select(['c.sale_id', 'c.program_id', 'p.name', 'c.quantity', 'c.status'])
      .where('c.sale_id', 'in', ids)
      .orderBy('c.program_id')
      .execute(),
  ]);
  return sales.map((sale) => {
    const pending = pendings.find((row) => row.sale_id === sale.id);
    const offer = offers.find((row) => row.id === sale.offer_id);
    const qrDeadline = tokens.find((row) => row.sale_id === sale.id)?.first_scan_deadline ?? null;
    const pendingDeadline = pending?.status === 'open' ? pending.expires_at : null;
    const status = effectiveStatus(sale, qrDeadline, pendingDeadline, now);
    const offerView = offer
      ? {
          id: offer.id,
          title: offer.title,
          kind: offer.kind,
          valueMinor: safeInteger(offer.value_minor),
          currency: offer.currency,
          earnsLoyalty: offer.earns_loyalty,
          endsAt: offer.ends_at.toISOString(),
        }
      : null;
    return {
      id: sale.id,
      reference: sale.reference,
      shopId: sale.shop_id,
      status,
      version: sale.version,
      purchasedAt: sale.purchased_at.toISOString(),
      offerStatus: sale.offer_status,
      offerRefusal: sale.offer_refusal,
      offer: offerView,
      posCanPark: sale.pos_can_park,
      parkExpiresAt: sale.park_expires_at?.toISOString() ?? null,
      qrDeadline: status === 'issued' && qrDeadline ? qrDeadline.toISOString() : null,
      pendingClaimExpiresAt: pendingDeadline?.toISOString() ?? null,
      receiptRequired: receiptRequired(
        offerView
          ? { kind: offerView.kind, valueMinor: offerView.valueMinor, currency: offerView.currency }
          : null,
      ),
      receiptReference: sale.receipt_reference,
      tillId: sale.till_id,
      inputs: sale.inputs,
      selection: sale.selection as SelectionView,
      credits: credits
        .filter((credit) => credit.sale_id === sale.id)
        .map((credit) => ({
          programId: credit.program_id,
          name: credit.name,
          quantity: safeInteger(credit.quantity),
          status: credit.status,
        })),
      voidReason: sale.void_reason,
      /** Credited through an outage claim instead (owner decision 43): closed to every command. */
      reconciledByOutage: sale.outage_claim_id !== null,
      releasesCashier: releasesCashier({
        status,
        offerStatus: sale.offer_status,
        reconciledByOutage: sale.outage_claim_id !== null,
      }),
      serverTime: now.toISOString(),
    };
  });
}

export async function cashierView(db: Db, sale: SaleRow, now: Date): Promise<CashierSaleView> {
  return (await cashierViews(db, [sale], now))[0] as CashierSaleView;
}

export type CashierSaleView = Awaited<ReturnType<typeof cashierViews>>[number];
