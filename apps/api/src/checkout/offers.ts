import type { Transaction } from 'kysely';
import { sql } from 'kysely';
import { loadEffectiveEntitlement } from '@tornaki/billing';
import type { Database } from '@tornaki/db';
import { offerRefusal, type OfferRefusal } from '@tornaki/domain';
import type { SaleRow } from './sale-model.js';

type Trx = Transaction<Database>;

/** Raised inside the approval transaction; the caller rolls it back and records the refusal apart. */
export class OfferRefused extends Error {
  constructor(readonly code: OfferRefusal) {
    super(code);
    this.name = 'OfferRefused';
  }
}

/**
 * Approve a capped or customer-specific offer for this sale and customer, atomically (business flow:
 * "Check eligibility and inventory atomically when the customer confirms"; checkout rule 3; data and
 * API: capped or customer-specific offer approval).
 *
 * Lock order inside the caller's transaction (after the session and the sale): the offer row (it
 * holds the global ceiling), then the shop's allocation row, always in that order. Eligibility is
 * judged from those locked rows and the customer's current identity facts; stock is taken by
 * guarded decrements (`remaining > 0`), so two approvals racing for the last slot serialize on the
 * offer row and exactly one decrements it. The redemption's unique keys (one per sale; one approved
 * or settled per offer and verified number) back this up permanently. Any refusal throws
 * `OfferRefused`, which rolls back every decrement made so far.
 */
export async function approveOffer(
  trx: Trx,
  input: { sale: SaleRow; customerId: string; now: Date },
): Promise<{ redemptionId: string; earnsLoyalty: boolean }> {
  const { sale, customerId, now } = input;
  if (!sale.offer_id) throw new Error('No offer on this sale');
  const offer = await trx
    .selectFrom('offers')
    .selectAll()
    .where('id', '=', sale.offer_id)
    .where('retailer_id', '=', sale.retailer_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const allocation = await trx
    .selectFrom('offer_branch_allocations')
    .select(['remaining'])
    .where('offer_id', '=', offer.id)
    .where('shop_id', '=', sale.shop_id)
    .forUpdate()
    .executeTakeFirst();
  const effective = await loadEffectiveEntitlement(trx, sale.retailer_id, now, sale.shop_id);
  const phone = await trx
    .selectFrom('verified_phones')
    .select(['id', 'e164'])
    .where('user_id', '=', customerId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  const staff = await trx
    .selectFrom('role_assignments')
    .select('id')
    .where('user_id', '=', customerId)
    .where('retailer_id', '=', sale.retailer_id)
    .where('status', '=', 'active')
    .executeTakeFirst();
  const recipient =
    offer.kind === 'customer_specific'
      ? await trx
          .selectFrom('offer_recipients')
          .select('customer_id')
          .where('offer_id', '=', offer.id)
          .where('customer_id', '=', customerId)
          .executeTakeFirst()
      : undefined;
  const redeemed = phone
    ? await trx
        .selectFrom('redemptions')
        .select('id')
        .where('offer_id', '=', offer.id)
        .where('per_number_key', '=', phone.e164)
        .where('status', 'in', ['approved', 'settled'])
        .executeTakeFirst()
    : undefined;
  const cashierCount = await trx
    .selectFrom('redemptions')
    .select(sql<string>`count(*)`.as('count'))
    .where('offer_id', '=', offer.id)
    .where('issued_by', '=', sale.issued_by)
    .where('status', 'in', ['approved', 'settled'])
    .executeTakeFirstOrThrow();
  const refusal = offerRefusal({
    now,
    offer: {
      kind: offer.kind,
      startsAt: offer.starts_at,
      endsAt: offer.ends_at,
      oncePerNumber: offer.once_per_number,
      cashierLimit: offer.cashier_limit,
    },
    allocatedAtShop: allocation !== undefined,
    campaignBenefitsActive: effective.entitlements.campaigns && effective.shopCovered === true,
    verifiedPhoneId: phone?.id ?? null,
    isRetailerStaff: staff !== undefined,
    isRecipient: recipient !== undefined,
    numberAlreadyRedeemed: redeemed !== undefined,
    cashierRedemptions: Number(cashierCount.count),
  });
  if (refusal) throw new OfferRefused(refusal);
  if (!phone) throw new OfferRefused('phone_verification_required');

  if (offer.global_remaining !== null) {
    const global = await trx
      .updateTable('offers')
      .set({ global_remaining: sql`global_remaining - 1` })
      .where('id', '=', offer.id)
      .where('global_remaining', '>', 0)
      .returning('global_remaining')
      .executeTakeFirst();
    if (!global) throw new OfferRefused('out_of_stock');
  }
  const branch = await trx
    .updateTable('offer_branch_allocations')
    .set({ remaining: sql`remaining - 1` })
    .where('offer_id', '=', offer.id)
    .where('shop_id', '=', sale.shop_id)
    .where('remaining', '>', 0)
    .returning('remaining')
    .executeTakeFirst();
  if (!branch) throw new OfferRefused('out_of_stock');
  const redemption = await trx
    .insertInto('redemptions')
    .values({
      retailer_id: sale.retailer_id,
      offer_id: offer.id,
      sale_id: sale.id,
      shop_id: sale.shop_id,
      customer_id: customerId,
      verified_phone_id: phone.id,
      per_number_key: offer.once_per_number ? phone.e164 : null,
      issued_by: sale.issued_by,
      status: 'approved',
      approved_at: now,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { redemptionId: redemption.id, earnsLoyalty: offer.earns_loyalty };
}

/**
 * Release a held slot exactly once (pre-settlement void): the redemption moves from approved to
 * voided only if it is still approved, and only that update returns stock, global then branch.
 */
export async function releaseOffer(trx: Trx, sale: SaleRow, now: Date): Promise<boolean> {
  if (!sale.offer_id) return false;
  await trx
    .selectFrom('offers')
    .select('id')
    .where('id', '=', sale.offer_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const released = await trx
    .updateTable('redemptions')
    .set({ status: 'voided', voided_at: now })
    .where('sale_id', '=', sale.id)
    .where('status', '=', 'approved')
    .returning('id')
    .executeTakeFirst();
  if (!released) return false;
  await trx
    .updateTable('offers')
    .set({ global_remaining: sql`global_remaining + 1` })
    .where('id', '=', sale.offer_id)
    .where('global_remaining', 'is not', null)
    .execute();
  await trx
    .updateTable('offer_branch_allocations')
    .set({ remaining: sql`remaining + 1` })
    .where('offer_id', '=', sale.offer_id)
    .where('shop_id', '=', sale.shop_id)
    .execute();
  return true;
}

/** Settle the held redemption with the sale (Confirm paid). */
export async function settleRedemption(trx: Trx, sale: SaleRow, now: Date): Promise<void> {
  const settled = await trx
    .updateTable('redemptions')
    .set({ status: 'settled', settled_at: now })
    .where('sale_id', '=', sale.id)
    .where('status', '=', 'approved')
    .returning('id')
    .executeTakeFirst();
  if (!settled) throw new Error('No held redemption to settle');
}
