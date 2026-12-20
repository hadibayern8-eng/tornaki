import { HttpStatus } from '@nestjs/common';
import type { Kysely } from 'kysely';
import type { z } from 'zod';
import type { confirmPaidRequest, voidSaleRequest } from '@tornaki/contracts';
import { localDateText, safeInteger, type Database } from '@tornaki/db';
import { receiptRequired, type EarningInputs } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { SessionService, Principal } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { ApiError } from '../errors.js';
import { LedgerRefusal, recordEarning } from '../loyalty/ledger.js';
import { releaseOffer, settleRedemption } from './offers.js';
import { creditReceipt, parseReceipt, receiptRefusal } from './receipts.js';
import { beginSaleCommand, requireOutcome } from './sale-command.js';
import { cashierView, updateSale } from './sale-model.js';

/**
 * Settlement of promotional sales and pre-settlement voids (business flow: Promotional sale
 * settlement; checkout rule 5; data and API: Confirm paid, Void before settlement). Approval,
 * settlement and void are each idempotent; Confirm paid and Void are serialized on the sale row and
 * checked against the version the cashier saw, so only one final outcome can commit. The loser gets
 * 409 with the committed state.
 */
export class SettlementService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    readonly authz: AuthorizationService,
    readonly sessions: SessionService,
  ) {}

  /**
   * Confirm paid: verify the receipt, settle the held redemption, and only now record the
   * provisional credit in the ledger (usable progress and any reward), judged at the original
   * purchase instant. One transaction: sale, receipt identity, redemption, ledger, audit, operation.
   */
  async confirmPaid(
    principal: Principal,
    saleId: string,
    key: string,
    body: z.infer<typeof confirmPaidRequest>,
  ) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const begun = await beginSaleCommand(this, trx, {
        principal,
        saleId,
        capability: 'sale.confirm_payment',
        command: 'checkout.confirm_paid',
        key,
        body,
        now,
      });
      if (begun.replay) return { sale: await cashierView(trx, begun.sale, now), replayed: true };
      let sale = begun.sale;
      await requireOutcome(trx, sale, 'confirm_paid', now);
      const typed = parseReceipt(body);
      const receiptReference = typed.receiptReference ?? sale.receipt_reference;
      const tillId = typed.receiptReference !== null ? typed.tillId : sale.till_id;
      const offer = await trx
        .selectFrom('offers')
        .select(['kind', 'value_minor', 'currency'])
        .where('id', '=', sale.offer_id as string)
        .executeTakeFirstOrThrow();
      const required = receiptRequired({
        kind: offer.kind,
        valueMinor: safeInteger(offer.value_minor),
        currency: offer.currency,
      });
      if (required && !receiptReference) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'receipt_required',
          'Enter the POS receipt reference before confirming payment',
        );
      }
      if (receiptReference) {
        const outcome = await creditReceipt(trx, {
          retailerId: sale.retailer_id,
          shopId: sale.shop_id,
          businessDate: localDateText(sale.business_date),
          receiptReference,
          tillId,
          source: { kind: 'sale', saleId: sale.id },
          now,
        });
        if (outcome !== 'credited') throw receiptRefusal(outcome);
      }
      await settleRedemption(trx, sale, now);
      const credits = await trx
        .selectFrom('sale_credits')
        .selectAll()
        .where('sale_id', '=', sale.id)
        .where('status', '=', 'provisional')
        .orderBy('program_id')
        .execute();
      for (const credit of credits) {
        let result;
        try {
          result = await recordEarning(trx, now, {
            programId: credit.program_id,
            customerId: sale.customer_id as string,
            shopId: sale.shop_id,
            sourceKind: 'sale',
            sourceRef: sale.id,
            inputs: credit.inputs as EarningInputs,
            occurredAt: sale.purchased_at,
            actorUserId: principal.userId,
          });
        } catch (error) {
          if (error instanceof LedgerRefusal) {
            // The sale stays approved for the manager's shift-close reconciliation.
            throw new ApiError(
              HttpStatus.CONFLICT,
              'credit_refused',
              'The loyalty credit cannot be recorded; ask the manager',
              {
                details: { reason: error.code, programId: credit.program_id },
              },
            );
          }
          throw error;
        }
        await trx
          .updateTable('sale_credits')
          .set({
            status: 'credited',
            ledger_entry_id: result.entryId,
            balance_after: result.balance,
            reward_id: result.rewardId,
            resolved_at: now,
          })
          .where('sale_id', '=', sale.id)
          .where('program_id', '=', credit.program_id)
          .execute();
      }
      sale = await updateSale(
        trx,
        sale,
        {
          status: 'settled',
          offer_status: 'settled',
          settled_at: now,
          settled_by: principal.userId,
          receipt_reference: receiptReference,
          till_id: tillId,
          closed_at: now,
        },
        now,
      );
      await writeAudit(trx, this.clock, {
        action: 'sale.settled',
        actorUserId: principal.userId,
        subjectUserId: sale.customer_id,
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        details: { saleId, credits: credits.length, receipt: receiptReference !== null },
      });
      return { sale: await cashierView(trx, sale, now), replayed: false };
    });
  }

  /**
   * Void before settlement: only the issuing cashier (own sale) or a same-shop manager, after the
   * POS payment failed or the bill was cancelled. Cancels provisional credit (no ledger entry ever
   * existed for it), releases a held slot exactly once, closes any pending claim and live QR. A
   * settled sale is final here; returns are phase 05.
   */
  async void(principal: Principal, saleId: string, key: string, body: z.infer<typeof voidSaleRequest>) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const begun = await beginSaleCommand(this, trx, {
        principal,
        saleId,
        capability: (issuedBy) =>
          issuedBy === principal.userId ? 'sale.void_own_unsettled' : 'sale.void_any_unsettled',
        command: 'checkout.void',
        key,
        body,
        now,
      });
      if (begun.replay) return { sale: await cashierView(trx, begun.sale, now), replayed: true };
      let sale = begun.sale;
      await requireOutcome(trx, sale, 'void', now);
      await trx
        .updateTable('qr_tokens')
        .set({ invalidated_at: now, invalidated_reason: 'voided' })
        .where('sale_id', '=', sale.id)
        .where('scanned_at', 'is', null)
        .where('invalidated_at', 'is', null)
        .execute();
      await trx
        .updateTable('pending_claims')
        .set({ status: 'expired' })
        .where('sale_id', '=', sale.id)
        .where('status', '=', 'open')
        .execute();
      const released = await releaseOffer(trx, sale, now);
      const cancelled = await trx
        .updateTable('sale_credits')
        .set({ status: 'cancelled', resolved_at: now })
        .where('sale_id', '=', sale.id)
        .where('status', '=', 'provisional')
        .returning('program_id')
        .execute();
      sale = await updateSale(
        trx,
        sale,
        {
          status: 'voided',
          // An offer already closed without use stays recorded as that.
          offer_status: ['open', 'approved'].includes(sale.offer_status) ? 'released' : sale.offer_status,
          voided_at: now,
          voided_by: principal.userId,
          void_reason: body.reason,
          parked_at: null,
          park_expires_at: null,
          parked_by: null,
          closed_at: now,
        },
        now,
      );
      await writeAudit(trx, this.clock, {
        action: 'sale.voided',
        actorUserId: principal.userId,
        retailerId: sale.retailer_id,
        shopId: sale.shop_id,
        details: { saleId, reason: body.reason, slotReleased: released, creditsCancelled: cancelled.length },
      });
      return { sale: await cashierView(trx, sale, now), replayed: false };
    });
  }
}
