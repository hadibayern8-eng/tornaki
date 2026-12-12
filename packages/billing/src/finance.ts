import { localDateText } from '@tornaki/db';
import { bankTransferCapture, unavailableWithin } from '@tornaki/domain';
import {
  audit,
  conflict,
  enqueue,
  lockSubscription,
  marketFor,
  notFound,
  notify,
  unprocessable,
  type BillingDeps,
  type Trx,
} from './context.js';
import { loadAvailability } from './history.js';
import type { Guard } from './subscriptions.js';
import { lockInvoice, type InvoiceRow } from './invoices.js';
import { failAttempt, recordCompensation, settleAttempt } from './settlement.js';

/**
 * Finance actions under dual control (business flow revision R3, rule 22): one finance actor
 * proposes with evidence, a different approver applies. The database also refuses an approver
 * equal to the proposer. Every step is audited.
 */

export async function proposeResolution(
  deps: BillingDeps,
  input: {
    guard?: Guard;
    proposerUserId: string;
    caseId: string;
    resolution: 'settled' | 'not_settled';
    capturedAt?: Date;
    evidenceReference: string;
    note?: string;
  },
): Promise<void> {
  const now = deps.clock.now();
  await deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const found = await trx
      .selectFrom('reconciliation_cases')
      .selectAll()
      .where('id', '=', input.caseId)
      .forUpdate()
      .executeTakeFirst();
    if (!found) throw notFound('case_not_found', 'No such reconciliation case');
    if (found.status !== 'open') throw conflict('case_not_open', 'This case is not open');
    if (!found.attempt_id)
      throw conflict('case_needs_manual_review', 'Unmatched events are reviewed without a resolution here');
    if (input.resolution === 'settled' && !input.capturedAt) {
      throw conflict(
        'captured_at_required',
        'A settled resolution records when the provider captured the payment',
      );
    }
    await trx
      .updateTable('reconciliation_cases')
      .set({
        status: 'resolution_proposed',
        proposed_resolution: input.resolution,
        proposed_captured_at: input.capturedAt ?? null,
        evidence_reference: input.evidenceReference,
        proposal_note: input.note ?? null,
        proposed_by: input.proposerUserId,
        proposed_at: now,
      })
      .where('id', '=', found.id)
      .execute();
    await audit(trx, now, 'billing.resolution_proposed', found.retailer_id, input.proposerUserId, {
      caseId: found.id,
      resolution: input.resolution,
      evidenceReference: input.evidenceReference,
    });
  });
}

export async function approveResolution(
  deps: BillingDeps,
  input: { guard?: Guard; approverUserId: string; caseId: string; approve: boolean },
): Promise<void> {
  const now = deps.clock.now();
  await deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const head = await trx
      .selectFrom('reconciliation_cases')
      .select(['retailer_id'])
      .where('id', '=', input.caseId)
      .executeTakeFirst();
    if (!head) throw notFound('case_not_found', 'No such reconciliation case');
    // Settlement locks the subscription before it resolves a case: take the same order, then
    // re-read the case, so a concurrent approval, rejection or provider callback decides it once.
    if (head.retailer_id) await lockSubscription(trx, head.retailer_id);
    const found = await trx
      .selectFrom('reconciliation_cases')
      .selectAll()
      .where('id', '=', input.caseId)
      .forUpdate()
      .executeTakeFirst();
    if (!found || !found.attempt_id) throw notFound('case_not_found', 'No such reconciliation case');
    if (found.status !== 'resolution_proposed')
      throw conflict('case_not_proposed', 'No resolution awaits approval');
    if (found.proposed_by === input.approverUserId) {
      throw conflict('self_approval_forbidden', 'A different finance approver must approve this resolution');
    }
    if (!input.approve) {
      await trx
        .updateTable('reconciliation_cases')
        .set({
          status: 'open',
          proposed_resolution: null,
          proposed_captured_at: null,
          proposed_by: null,
          proposed_at: null,
        })
        .where('id', '=', found.id)
        .execute();
      await audit(trx, now, 'billing.resolution_rejected', found.retailer_id, input.approverUserId, {
        caseId: found.id,
      });
      return;
    }
    const attempt = await trx
      .selectFrom('payment_attempts')
      .select(['status', 'channel'])
      .where('id', '=', found.attempt_id)
      .executeTakeFirstOrThrow();
    if (['created', 'pending', 'uncertain'].includes(attempt.status)) {
      if (found.proposed_resolution === 'settled') {
        await settleAttempt(
          trx,
          deps,
          found.attempt_id,
          { capturedAt: found.proposed_captured_at ?? now },
          'finance',
        );
      } else {
        await failAttempt(
          trx,
          deps,
          found.attempt_id,
          'not_settled_confirmed',
          'finance',
          attempt.channel === 'hosted_checkout' ? 'not_settled' : 'failed',
        );
      }
    }
    await trx
      .updateTable('reconciliation_cases')
      .set({
        status: 'resolved',
        approved_by: input.approverUserId,
        approved_at: now,
        resolved_at: now,
        resolved_by_system: false,
      })
      .where('id', '=', found.id)
      .execute();
    await audit(trx, now, 'billing.resolution_approved', found.retailer_id, input.approverUserId, {
      caseId: found.id,
      resolution: found.proposed_resolution,
      proposedBy: found.proposed_by,
    });
  });
}

/**
 * Bank transfer matched to an invoice reference (business flow: unique reference and
 * cleared-funds reconciliation; quarterly and annual terms, or monthly only through a confirmed
 * low-cost domestic channel, which is not configured). One finance operator proposes it with the
 * bank's value date; a different approver settles it (owner decision 14, revision R11).
 *
 * Refused: an invoice that is not open, a bank reference already recorded, a second transfer
 * already proposed for the invoice, an invalid or future value date, and (at approval) while
 * another payment for the invoice is open (R3, rule 12).
 */
export async function proposeBankTransfer(
  deps: BillingDeps,
  input: {
    guard?: Guard;
    proposerUserId: string;
    invoiceReference: string;
    amountMinor: number;
    bankReference: string;
    valueDate: string;
  },
): Promise<string> {
  const now = deps.clock.now();
  return deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const head = await trx
      .selectFrom('invoices')
      .select(['id', 'retailer_id'])
      .where('reference', '=', input.invoiceReference)
      .executeTakeFirst();
    if (!head) throw notFound('invoice_not_found', 'No invoice with this reference');
    // The billing lock order: subscription, invoice, then the invoice's transfers.
    await lockSubscription(trx, head.retailer_id);
    const invoice = await lockInvoice(trx, head.id);
    if (!invoice || invoice.status !== 'open') throw conflict('invoice_not_open', 'This invoice is not open');
    const market = await bankMarket(trx, invoice.retailer_id);
    checkTransferTerms(invoice, input.amountMinor);
    const capture = bankTransferCapture({
      valueDate: input.valueDate,
      timeZone: market.time_zone,
      eligibleFrom: invoice.created_at,
      now,
    });
    if (!capture.ok) throw captureRefusal(capture.reason);
    const reused = await trx
      .selectFrom('bank_transfers')
      .select('id')
      .where('bank_reference', '=', input.bankReference)
      .executeTakeFirst();
    if (reused) throw conflict('bank_reference_duplicate', 'This bank reference was already recorded');
    const pending = await trx
      .selectFrom('bank_transfers')
      .select('id')
      .where('invoice_id', '=', invoice.id)
      .where('status', '=', 'proposed')
      .executeTakeFirst();
    if (pending)
      throw conflict('transfer_already_proposed', 'Another transfer for this invoice awaits a decision');
    let transferId: string;
    try {
      const transfer = await trx
        .insertInto('bank_transfers')
        .values({
          retailer_id: invoice.retailer_id,
          invoice_id: invoice.id,
          amount_minor: input.amountMinor,
          currency: invoice.currency,
          bank_reference: input.bankReference,
          value_date: input.valueDate,
          status: 'proposed',
          proposed_by: input.proposerUserId,
          created_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      transferId = transfer.id;
    } catch (error) {
      // The unique bank reference is the database's backstop against a concurrent duplicate.
      if ((error as { constraint?: string }).constraint === 'bank_transfers_reference_key') {
        throw conflict('bank_reference_duplicate', 'This bank reference was already recorded');
      }
      throw error;
    }
    await audit(trx, now, 'billing.bank_transfer_proposed', invoice.retailer_id, input.proposerUserId, {
      transferId,
      invoiceId: invoice.id,
      valueDate: input.valueDate,
    });
    return transferId;
  });
}

async function bankMarket(trx: Trx, retailerId: string) {
  const market = await marketFor(trx, retailerId);
  if (!market?.bank_transfer_supported)
    throw conflict('bank_transfer_unsupported', 'Bank transfer is not offered in this market');
  return market;
}

function checkTransferTerms(invoice: InvoiceRow, amountMinor: number): void {
  if (invoice.term_months !== 3 && invoice.term_months !== 12) {
    throw conflict('bank_transfer_term_unsupported', 'Bank transfer applies to three-month and annual terms');
  }
  if (amountMinor !== invoice.total_minor)
    throw conflict('amount_mismatch', 'The amount must equal the invoice total');
}

function captureRefusal(reason: 'value_date_invalid' | 'value_date_in_future' | 'bank_time_zone_missing') {
  if (reason === 'bank_time_zone_missing')
    return conflict(reason, 'This market has no time zone for bank value dates');
  return unprocessable(
    reason,
    reason === 'value_date_in_future'
      ? 'The value date is after today: the funds have not cleared yet'
      : 'The value date is not a valid calendar date',
  );
}

/**
 * Settle (or reject) a proposed bank transfer. Under the billing locks (subscription, invoice,
 * transfer, then the attempt) it rechecks the decision state, dual control, the invoice and the
 * retailer's eligibility to pay it, and the value date, so concurrent approvals, a rejection or a
 * card payment racing it settle the invoice exactly once.
 *
 * The payment is dated at the verified cleared-funds value date (`bankTransferCapture`), never at
 * the approval; benefits start only now, at the approval. When that leaves paid service time
 * without benefits (the value date before the approval), the R6 compensation for that time is
 * recorded as a suggestion; a named finance proposer and a different approver decide it.
 */
export async function approveBankTransfer(
  deps: BillingDeps,
  input: { guard?: Guard; approverUserId: string; transferId: string; approve: boolean; reason?: string },
): Promise<void> {
  const now = deps.clock.now();
  await deps.db.transaction().execute(async (trx) => {
    // The finance actor's role is rechecked (and held) inside this transaction.
    await input.guard?.(trx);
    const head = await trx
      .selectFrom('bank_transfers')
      .select(['retailer_id', 'invoice_id'])
      .where('id', '=', input.transferId)
      .executeTakeFirst();
    if (!head) throw notFound('transfer_not_found', 'No such bank transfer');
    const sub = await lockSubscription(trx, head.retailer_id);
    const invoice = await lockInvoice(trx, head.invoice_id);
    const transfer = await trx
      .selectFrom('bank_transfers')
      .selectAll()
      .where('id', '=', input.transferId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (transfer.status !== 'proposed')
      throw conflict('transfer_not_proposed', 'This transfer was already decided');
    if (transfer.proposed_by === input.approverUserId) {
      throw conflict('self_approval_forbidden', 'A different finance approver must approve this transfer');
    }
    if (!input.approve) {
      await trx
        .updateTable('bank_transfers')
        .set({
          status: 'rejected',
          approved_by: input.approverUserId,
          decided_at: now,
          decision_reason: input.reason ?? null,
        })
        .where('id', '=', transfer.id)
        .execute();
      await audit(trx, now, 'billing.bank_transfer_rejected', transfer.retailer_id, input.approverUserId, {
        transferId: transfer.id,
      });
      return;
    }
    if (!sub || !invoice) throw notFound('invoice_not_found', 'No invoice for this transfer');
    if (invoice.status !== 'open') {
      throw conflict(
        'invoice_not_open',
        'This invoice is no longer open: reject the transfer and return the funds',
      );
    }
    const open = await trx
      .selectFrom('payment_attempts')
      .select('id')
      .where('invoice_id', '=', transfer.invoice_id)
      .where('status', 'in', ['created', 'pending', 'uncertain'])
      .executeTakeFirst();
    if (open)
      throw conflict(
        'payment_confirmation_pending',
        'Another payment for this invoice is awaiting confirmation',
      );
    // Eligibility to pay this invoice, now: an initial invoice only while the first term is
    // unpaid; a renewal only for the current renewal date; a change invoice only for the
    // subscription version it was priced on (a stale one would otherwise be voided and refunded).
    const eligible =
      invoice.kind === 'initial'
        ? sub.status === 'awaiting_initial_payment'
        : invoice.kind === 'renewal'
          ? sub.paid_through !== null && invoice.renewal_for?.getTime() === sub.paid_through.getTime()
          : invoice.base_subscription_version === null || invoice.base_subscription_version === sub.version;
    if (!eligible) throw conflict('payment_not_eligible', 'This invoice can no longer be paid');
    const market = await bankMarket(trx, transfer.retailer_id);
    checkTransferTerms(invoice, transfer.amount_minor);
    if (transfer.currency !== invoice.currency)
      throw conflict('amount_mismatch', 'The currency must equal the invoice currency');
    let valueDate: string;
    try {
      valueDate = localDateText(transfer.value_date);
    } catch {
      throw captureRefusal('value_date_invalid');
    }
    const capture = bankTransferCapture({
      valueDate,
      timeZone: market.time_zone,
      eligibleFrom: invoice.created_at,
      now,
    });
    if (!capture.ok) throw captureRefusal(capture.reason);
    // When benefits were actually available before this settlement (for the compensation below).
    const available = await loadAvailability(trx, transfer.retailer_id);

    const attempt = await trx
      .insertInto('payment_attempts')
      .values({
        retailer_id: transfer.retailer_id,
        invoice_id: transfer.invoice_id,
        channel: 'bank_transfer',
        purpose:
          invoice.kind === 'renewal'
            ? 'pay_now'
            : (invoice.kind as 'initial' | 'addon' | 'extension' | 'upgrade'),
        status: 'created',
        amount_minor: transfer.amount_minor,
        currency: transfer.currency,
        provider: 'bank',
        provider_reference: transfer.bank_reference,
        created_by: input.approverUserId,
        created_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .updateTable('bank_transfers')
      .set({ status: 'approved', approved_by: input.approverUserId, decided_at: now, attempt_id: attempt.id })
      .where('id', '=', transfer.id)
      .execute();
    // The value date and the approval are kept apart: the date in bank_transfers.value_date, the
    // approval in decided_at, and the dated payment in payment_attempts.captured_at.
    await audit(trx, now, 'billing.bank_transfer_approved', transfer.retailer_id, input.approverUserId, {
      transferId: transfer.id,
      attemptId: attempt.id,
      valueDate,
      valueInstant: capture.valueInstant.toISOString(),
      capturedAt: capture.capturedAt.toISOString(),
      captureBasis: capture.basis,
      timeZone: market.time_zone,
    });
    const settled = await settleAttempt(
      trx,
      deps,
      attempt.id,
      { capturedAt: capture.capturedAt },
      'bank_transfer',
    );
    if (settled !== 'applied') throw conflict('payment_not_eligible', 'This invoice can no longer be paid');

    if (invoice.kind === 'initial' || invoice.kind === 'renewal' || invoice.kind === 'upgrade') {
      const after = await lockInvoice(trx, invoice.id);
      const fresh = await lockSubscription(trx, transfer.retailer_id);
      const row = await trx
        .selectFrom('payment_attempts')
        .selectAll()
        .where('id', '=', attempt.id)
        .executeTakeFirstOrThrow();
      if (after?.service_start && after.service_end && fresh) {
        const unavailable = unavailableWithin({ from: after.service_start, until: now }, available);
        if (unavailable.length > 0) {
          await recordCompensation(trx, deps, fresh, after, row, unavailable, {
            from: after.service_start,
            until: after.service_end,
          });
        }
      }
    }
  });
}

/**
 * A finance operator proposes the compensation for a wrongly frozen period (revision R6). The
 * amount is the one the approved formula produced and recorded; the operator adopts it as a named
 * proposal (an amount that differs from the formula is refused, not silently accepted).
 */
export async function proposeCompensation(
  deps: BillingDeps,
  input: {
    guard?: Guard;
    proposerUserId: string;
    compensationId: string;
    amountMinor?: number;
    note: string;
  },
): Promise<void> {
  const now = deps.clock.now();
  await deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const row = await trx
      .selectFrom('entitlement_compensations')
      .selectAll()
      .where('id', '=', input.compensationId)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw notFound('compensation_not_found', 'No such compensation');
    if (row.status !== 'suggested' && row.status !== 'pending_rule_confirmation') {
      throw conflict('compensation_not_suggested', 'This compensation is not awaiting a proposal');
    }
    const amount = row.suggested_amount_minor;
    if (input.amountMinor !== undefined && input.amountMinor !== amount) {
      throw conflict('amount_differs_from_formula', 'The approved formula sets this amount');
    }
    await trx
      .updateTable('entitlement_compensations')
      .set({
        status: 'proposed',
        amount_minor: amount,
        proposed_by: input.proposerUserId,
        proposed_at: now,
        note: input.note,
      })
      .where('id', '=', row.id)
      .execute();
    await audit(trx, now, 'billing.compensation_proposed', row.retailer_id, input.proposerUserId, {
      compensationId: row.id,
      amountMinor: amount,
    });
  });
}

export async function approveCompensation(
  deps: BillingDeps,
  input: { guard?: Guard; approverUserId: string; compensationId: string; approve: boolean },
): Promise<void> {
  const now = deps.clock.now();
  await deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const row = await trx
      .selectFrom('entitlement_compensations')
      .selectAll()
      .where('id', '=', input.compensationId)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw notFound('compensation_not_found', 'No such compensation');
    if (row.status === 'suggested' || row.status === 'pending_rule_confirmation') {
      throw conflict('proposal_required', 'A finance operator must propose this compensation first');
    }
    if (row.status !== 'proposed' || row.amount_minor === null || !row.proposed_by)
      throw conflict('compensation_not_proposed', 'No compensation awaits approval');
    if (row.proposed_by === input.approverUserId) {
      throw conflict(
        'self_approval_forbidden',
        'A different finance approver must approve this compensation',
      );
    }
    if (!input.approve) {
      await trx
        .updateTable('entitlement_compensations')
        .set({ status: 'declined', approved_by: input.approverUserId, decided_at: now })
        .where('id', '=', row.id)
        .execute();
      await audit(trx, now, 'billing.compensation_declined', row.retailer_id, input.approverUserId, {
        compensationId: row.id,
      });
      return;
    }
    let creditId: string | null = null;
    if (row.amount_minor > 0) {
      const credit = await trx
        .insertInto('account_credits')
        .values({
          retailer_id: row.retailer_id,
          amount_minor: row.amount_minor,
          remaining_minor: row.amount_minor,
          currency: row.currency,
          source_kind: 'compensation',
          source_ref: row.id,
          source_invoice_id: row.invoice_id,
          created_at: now,
        })
        .onConflict((conflict) => conflict.columns(['source_kind', 'source_ref']).doNothing())
        .returning('id')
        .executeTakeFirst();
      creditId = credit?.id ?? null;
      // Accounting sees issued noncash credit once (revision R6: accounting consistency).
      const event = await trx
        .insertInto('accounting_events')
        .values({
          retailer_id: row.retailer_id,
          kind: 'credit_issued',
          source_id: row.id,
          amount_minor: row.amount_minor,
          currency: row.currency,
          payload: JSON.stringify({
            reason: 'compensation',
            invoiceId: row.invoice_id,
            attemptId: row.attempt_id,
          }),
          status: 'pending',
          created_at: now,
        })
        .onConflict((conflict) => conflict.columns(['kind', 'source_id']).doNothing())
        .returning('id')
        .executeTakeFirst();
      if (event) await enqueue(trx, 'accounting.post', { accountingEventId: event.id });
    }
    await trx
      .updateTable('entitlement_compensations')
      .set({ status: 'granted', approved_by: input.approverUserId, decided_at: now, credit_id: creditId })
      .where('id', '=', row.id)
      .execute();
    await audit(trx, now, 'billing.compensation_granted', row.retailer_id, input.approverUserId, {
      compensationId: row.id,
      amountMinor: row.amount_minor,
    });
    await notify(trx, now, row.retailer_id, 'compensation_granted', {
      amountMinor: row.amount_minor,
      currency: row.currency,
    });
  });
}
