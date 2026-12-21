import { HttpStatus } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import { normalizeReceiptReference, normalizeTillId } from '@tornaki/domain';
import { ApiError, isUniqueViolation } from '../errors.js';

type Trx = Transaction<Database>;

/** Validate and normalize a typed receipt reference and till (decision D3). */
export function parseReceipt(input: { receiptReference?: string; tillId?: string }): {
  receiptReference: string | null;
  tillId: string | null;
} {
  let receiptReference: string | null = null;
  let tillId: string | null = null;
  if (input.receiptReference !== undefined) {
    const parsed = normalizeReceiptReference(input.receiptReference);
    if (!parsed.ok) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'receipt_reference_invalid',
        'Check the receipt reference',
        {
          details: { problem: parsed.problem },
        },
      );
    }
    receiptReference = parsed.value;
  }
  if (input.tillId !== undefined) {
    const parsed = normalizeTillId(input.tillId);
    if (!parsed.ok) {
      throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'till_id_invalid', 'Check the till', {
        details: { problem: parsed.problem },
      });
    }
    tillId = parsed.value;
  }
  if (tillId !== null && receiptReference === null) {
    throw new ApiError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'receipt_reference_required',
      'A till needs its receipt reference',
    );
  }
  return { receiptReference, tillId };
}

export interface ReceiptGroup {
  retailerId: string;
  shopId: string;
  businessDate: string;
  receiptReference: string;
}

/**
 * Serialize everything about one receipt reference at one shop and business date: the row the till
 * guard locks for every credit (migration 0009). An outage submission and an outage decision take it
 * too, so a decision sees every committed claim of the receipt and no new one can slip in behind it
 * (docs/decisions/0018); so does a purchase being given this receipt (0019). Lock order: after the
 * session and the sale or outage claim, before the ledger. Never wait for a sale while holding it: an
 * online claim holds its sale when it asks for this row.
 */
export async function lockReceiptGroup(trx: Trx, group: ReceiptGroup): Promise<void> {
  await trx
    .insertInto('receipt_groups')
    .values({
      retailer_id: group.retailerId,
      shop_id: group.shopId,
      business_date: group.businessDate,
      receipt_reference: group.receiptReference,
    })
    .onConflict((conflict) => conflict.doNothing())
    .execute();
  await trx
    .selectFrom('receipt_groups')
    .select('receipt_reference')
    .where('retailer_id', '=', group.retailerId)
    .where('shop_id', '=', group.shopId)
    .where('business_date', '=', sql<Date>`${group.businessDate}::date`)
    .where('receipt_reference', '=', group.receiptReference)
    .forUpdate()
    .execute();
}

export type ReceiptCreditOutcome = 'credited' | 'duplicate' | 'till_ambiguous';

/**
 * Record that one receipt identity is now credited (retailer, shop, business date, till or none,
 * reference), for an online sale or an outage claim. The database decides, serially per reference
 * (migration 0009, `receipt_credits_till_guard`): the same identity is a duplicate; a reference
 * already credited with a till and now without one (or the reverse) is ambiguous. The insert runs
 * under a savepoint, so a refusal leaves the caller's transaction usable: the caller decides (refuse
 * and roll back, or keep the case for manager or support review) and nothing is credited.
 */
export async function creditReceipt(
  trx: Trx,
  input: ReceiptGroup & {
    tillId: string | null;
    source: { kind: 'sale'; saleId: string } | { kind: 'outage_claim'; outageClaimId: string };
    now: Date;
  },
): Promise<ReceiptCreditOutcome> {
  await sql`SAVEPOINT receipt_credit`.execute(trx);
  try {
    await trx
      .insertInto('receipt_credits')
      .values({
        retailer_id: input.retailerId,
        shop_id: input.shopId,
        business_date: input.businessDate,
        receipt_reference: input.receiptReference,
        till_id: input.tillId,
        source_kind: input.source.kind,
        sale_id: input.source.kind === 'sale' ? input.source.saleId : null,
        outage_claim_id: input.source.kind === 'outage_claim' ? input.source.outageClaimId : null,
        created_at: input.now,
      })
      .execute();
    await sql`RELEASE SAVEPOINT receipt_credit`.execute(trx);
    return 'credited';
  } catch (error) {
    const outcome: ReceiptCreditOutcome | null = isUniqueViolation(error, 'receipt_credits_till_ambiguous')
      ? 'till_ambiguous'
      : isUniqueViolation(error, 'receipt_credits_identity_key')
        ? 'duplicate'
        : null;
    if (!outcome) throw error;
    await sql`ROLLBACK TO SAVEPOINT receipt_credit`.execute(trx);
    return outcome;
  }
}

export const receiptRefusal = (outcome: Exclude<ReceiptCreditOutcome, 'credited'>) =>
  outcome === 'duplicate'
    ? new ApiError(
        HttpStatus.CONFLICT,
        'receipt_already_credited',
        'This receipt was already credited to a purchase',
      )
    : new ApiError(
        HttpStatus.CONFLICT,
        'receipt_till_ambiguous',
        'This receipt reference was recorded with different till information. Enter the till, or ask the manager.',
      );
