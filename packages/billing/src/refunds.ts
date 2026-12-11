import { sql } from 'kysely';
import { audit, conflict, enqueue, notFound, notify, type BillingDeps, type Trx } from './context.js';
import type { Guard } from './subscriptions.js';

/**
 * Final rejection of a shop on a paid add-on (business flow: "cancels that shop's add-on and
 * refunds all fees paid for that add-on, including the prorated first charge", across every
 * affected period including extension charges, prior refunds and credits; "never pay the same
 * value twice"). Runs inside the reviewer's decision transaction.
 *
 * Net refundable = the slot's paid charges − unused credit already returned from those lines −
 * earlier refunds. Cash goes back to the original payments, latest first, up to the cash each
 * one paid; any remainder (value that was settled with noncash credit) returns as account
 * credit. A plain cash case follows the approved rule automatically; a case involving credit
 * waits for a finance approver (docs/product/billing.md, interpretations awaiting confirmation).
 */
export async function refundRejectedSlot(
  trx: Trx,
  deps: BillingDeps,
  slotId: string,
  actorUserId: string | null,
): Promise<{ refundIds: string[]; netMinor: number; needsApproval: boolean }> {
  const now = deps.clock.now();
  const slot = await trx
    .selectFrom('subscription_slots')
    .selectAll()
    .where('id', '=', slotId)
    .forUpdate()
    .executeTakeFirst();
  if (!slot) throw notFound('slot_not_found', 'No such shop slot');
  if (slot.kind === 'included') {
    // Nothing was charged for the included shop beyond the base plan: free the slot for another shop.
    await trx.updateTable('subscription_slots').set({ shop_id: null }).where('id', '=', slot.id).execute();
    return { refundIds: [], netMinor: 0, needsApproval: false };
  }
  if (slot.status === 'rejected_refunded') return { refundIds: [], netMinor: 0, needsApproval: false };

  const { rows: charges } = await sql<{
    line_id: string;
    invoice_id: string;
    amount_minor: number;
    paid_by_attempt_id: string;
    invoice_total: number;
    invoice_subtotal: number;
    unused_credit_minor: number;
    account_credit_minor: number;
    currency: string;
    paid_at: Date;
  }>`
    SELECT l.id AS line_id, i.id AS invoice_id, l.amount_minor, i.paid_by_attempt_id, i.total_minor AS invoice_total,
           i.subtotal_minor AS invoice_subtotal, i.unused_credit_minor, i.account_credit_minor, i.currency, i.paid_at
    FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
    WHERE l.slot_id = ${slotId} AND l.kind = 'addon' AND l.active AND i.status = 'paid'
    ORDER BY i.paid_at DESC, i.id`.execute(trx);
  const chargedMinor = charges.reduce((sum, row) => sum + row.amount_minor, 0);
  const { rows: creditRows } = await sql<{ total: string | null }>`
    SELECT sum(c.amount_minor)::text AS total
    FROM invoice_lines c JOIN invoices i ON i.id = c.invoice_id
    WHERE c.kind = 'unused_credit' AND c.active AND i.status = 'paid'
      AND c.source_line_id IN (SELECT id FROM invoice_lines WHERE slot_id = ${slotId} AND kind = 'addon')`.execute(
    trx,
  );
  const creditsReturnedMinor = Number(creditRows[0]?.total ?? 0);
  const prior = await trx
    .selectFrom('refunds')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('amount_minor'), sql<number>`0`).as('total'))
    .where('slot_id', '=', slotId)
    .where('status', 'not in', ['rejected', 'failed'])
    .executeTakeFirstOrThrow();
  const priorRefundsMinor = Number(prior.total);
  const netMinor = Math.max(chargedMinor - creditsReturnedMinor - priorRefundsMinor, 0);
  const creditInvolved =
    creditsReturnedMinor > 0 ||
    charges.some((row) => row.unused_credit_minor > 0 || row.account_credit_minor > 0);
  const needsApproval = creditInvolved;
  const currency = charges[0]?.currency ?? 'USD';

  await trx
    .updateTable('subscription_slots')
    .set({ status: 'rejected_refunded', ended_at: now })
    .where('id', '=', slot.id)
    .execute();

  const allocations: { attemptId: string | null; amountMinor: number; destination: string }[] = [];
  let remaining = netMinor;
  for (const row of charges) {
    if (remaining <= 0) break;
    const refundedOnAttempt = await trx
      .selectFrom('refunds')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('amount_minor'), sql<number>`0`).as('total'))
      .where('attempt_id', '=', row.paid_by_attempt_id)
      .where('status', 'not in', ['rejected', 'failed'])
      .executeTakeFirstOrThrow();
    const attempt = await trx
      .selectFrom('payment_attempts')
      .select(['amount_minor', 'channel'])
      .where('id', '=', row.paid_by_attempt_id)
      .executeTakeFirstOrThrow();
    if (attempt.channel === 'zero_amount') continue;
    const cashLeft = attempt.amount_minor - Number(refundedOnAttempt.total);
    const amount = Math.min(remaining, row.amount_minor, cashLeft);
    if (amount <= 0) continue;
    allocations.push({
      attemptId: row.paid_by_attempt_id,
      amountMinor: amount,
      destination: 'original_method',
    });
    remaining -= amount;
  }
  if (remaining > 0)
    allocations.push({ attemptId: null, amountMinor: remaining, destination: 'account_credit' });

  const reconciliation = {
    chargedMinor,
    creditsReturnedMinor,
    priorRefundsMinor,
    netMinor,
    allocations,
  };
  const refundIds: string[] = [];
  for (const allocation of allocations) {
    const refund = await trx
      .insertInto('refunds')
      .values({
        retailer_id: slot.retailer_id,
        attempt_id: allocation.attemptId,
        slot_id: slot.id,
        reason: 'shop_rejected',
        destination: allocation.destination as 'original_method' | 'account_credit',
        amount_minor: allocation.amountMinor,
        currency,
        status: needsApproval ? 'pending_approval' : 'approved',
        source_key: `shop_rejected:${slot.id}:${allocation.attemptId ?? 'credit'}`,
        reconciliation: JSON.stringify(reconciliation),
        proposed_by: null,
        created_at: now,
        approved_at: needsApproval ? null : now,
      })
      .onConflict((conflict) => conflict.column('source_key').doNothing())
      .returning(['id', 'destination'])
      .executeTakeFirst();
    if (!refund) continue;
    refundIds.push(refund.id);
    if (!needsApproval) await releaseApprovedRefund(trx, deps, refund.id);
  }
  await audit(trx, now, 'billing.shop_refund_computed', slot.retailer_id, actorUserId, {
    slotId: slot.id,
    netMinor,
    chargedMinor,
    creditsReturnedMinor,
    priorRefundsMinor,
    needsApproval,
  });
  if (needsApproval && refundIds.length > 0) {
    await notify(trx, now, slot.retailer_id, 'refund_pending_approval', { netMinor, currency });
    await enqueue(trx, 'alert.billing', { kind: 'refund_awaiting_approval', slotId: slot.id });
  }
  return { refundIds, netMinor, needsApproval };
}

/**
 * Release an approved refund: to the original method through the gateway (from the outbox), or
 * as noncash account credit at once.
 */
export async function releaseApprovedRefund(trx: Trx, deps: BillingDeps, refundId: string): Promise<void> {
  const now = deps.clock.now();
  const refund = await trx
    .selectFrom('refunds')
    .selectAll()
    .where('id', '=', refundId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (refund.status !== 'approved') return;
  if (refund.destination === 'original_method') {
    await enqueue(trx, 'payment.refund.submit', { refundId });
    return;
  }
  await trx
    .insertInto('account_credits')
    .values({
      retailer_id: refund.retailer_id,
      amount_minor: refund.amount_minor,
      remaining_minor: refund.amount_minor,
      currency: refund.currency,
      source_kind: 'refund_to_credit',
      source_ref: refund.id,
      source_slot_id: refund.slot_id,
      created_at: now,
    })
    .onConflict((conflict) => conflict.columns(['source_kind', 'source_ref']).doNothing())
    .execute();
  await completeRefund(trx, deps, refundId, null);
}

/** Finance approver releases a refund waiting for approval (never their own proposal). */
export async function approveRefund(
  deps: BillingDeps,
  input: { guard?: Guard; approverUserId: string; refundId: string; approve: boolean },
): Promise<void> {
  const now = deps.clock.now();
  await deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const refund = await trx
      .selectFrom('refunds')
      .selectAll()
      .where('id', '=', input.refundId)
      .forUpdate()
      .executeTakeFirst();
    if (!refund) throw notFound('refund_not_found', 'No such refund');
    if (refund.status !== 'pending_approval')
      throw conflict('refund_not_pending', 'This refund is not awaiting approval');
    if (refund.proposed_by === input.approverUserId) {
      throw conflict('self_approval_forbidden', 'A different finance approver must approve this refund');
    }
    await trx
      .updateTable('refunds')
      .set(
        input.approve
          ? { status: 'approved', approved_by: input.approverUserId, approved_at: now }
          : { status: 'rejected', approved_by: input.approverUserId, approved_at: now, resolved_at: now },
      )
      .where('id', '=', refund.id)
      .execute();
    await audit(
      trx,
      now,
      input.approve ? 'billing.refund_approved' : 'billing.refund_rejected',
      refund.retailer_id,
      input.approverUserId,
      {
        refundId: refund.id,
        amountMinor: refund.amount_minor,
      },
    );
    if (input.approve) await releaseApprovedRefund(trx, deps, refund.id);
  });
}

/** A finance operator proposes a manual refund or adjustment against a captured payment. */
export async function proposeAdjustment(
  deps: BillingDeps,
  input: {
    guard?: Guard;
    proposerUserId: string;
    attemptId: string;
    amountMinor: number;
    destination: 'original_method' | 'account_credit';
    note: string;
  },
): Promise<string> {
  const now = deps.clock.now();
  return deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const attempt = await trx
      .selectFrom('payment_attempts')
      .selectAll()
      .where('id', '=', input.attemptId)
      .forUpdate()
      .executeTakeFirst();
    if (!attempt || attempt.status !== 'succeeded')
      throw notFound('payment_not_found', 'No captured payment with this ID');
    const refunded = await trx
      .selectFrom('refunds')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('amount_minor'), sql<number>`0`).as('total'))
      .where('attempt_id', '=', attempt.id)
      .where('status', 'not in', ['rejected', 'failed'])
      .executeTakeFirstOrThrow();
    if (
      !Number.isSafeInteger(input.amountMinor) ||
      input.amountMinor <= 0 ||
      input.amountMinor > attempt.amount_minor - Number(refunded.total)
    ) {
      throw conflict('refund_exceeds_payment', 'The refund exceeds what remains of this payment');
    }
    const refund = await trx
      .insertInto('refunds')
      .values({
        retailer_id: attempt.retailer_id,
        invoice_id: attempt.invoice_id,
        attempt_id: input.destination === 'original_method' ? attempt.id : null,
        reason: 'adjustment',
        destination: input.destination,
        amount_minor: input.amountMinor,
        currency: attempt.currency,
        status: 'pending_approval',
        source_key: `adjustment:${attempt.id}:${now.getTime()}`,
        reconciliation: JSON.stringify({ note: input.note.slice(0, 500), attemptId: attempt.id }),
        proposed_by: input.proposerUserId,
        created_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await audit(trx, now, 'billing.adjustment_proposed', attempt.retailer_id, input.proposerUserId, {
      refundId: refund.id,
      amountMinor: input.amountMinor,
    });
    return refund.id;
  });
}

/** Worker: send an approved refund to the gateway (idempotent by refund ID) and record the result. */
export async function submitRefund(deps: BillingDeps, refundId: string): Promise<string> {
  const refund = await deps.db
    .selectFrom('refunds as r')
    .leftJoin('payment_attempts as a', 'a.id', 'r.attempt_id')
    .select([
      'r.id',
      'r.status',
      'r.amount_minor',
      'r.currency',
      'r.destination',
      'a.provider_reference',
      'r.retailer_id',
    ])
    .where('r.id', '=', refundId)
    .executeTakeFirst();
  if (
    !refund ||
    !['approved', 'submitted', 'uncertain'].includes(refund.status) ||
    refund.destination !== 'original_method'
  ) {
    return refund?.status ?? 'missing';
  }
  if (!refund.provider_reference) return 'no_provider_reference';
  const now = deps.clock.now();
  await deps.db
    .updateTable('refunds')
    .set({ status: 'submitted', submitted_at: now })
    .where('id', '=', refundId)
    .where('status', '=', 'approved')
    .execute();
  const outcome = await deps.gateway.refund({
    refundId,
    providerReference: refund.provider_reference,
    amountMinor: refund.amount_minor,
    currency: refund.currency,
  });
  return deps.db.transaction().execute(async (trx) => {
    if (outcome.status === 'succeeded') {
      await completeRefund(trx, deps, refundId, outcome.providerRefundReference);
      return 'succeeded';
    }
    if (outcome.status === 'failed') {
      await trx
        .updateTable('refunds')
        .set({ status: 'failed', failure_code: outcome.code, resolved_at: now })
        .where('id', '=', refundId)
        .execute();
      await audit(trx, now, 'billing.refund_failed', refund.retailer_id, null, {
        refundId,
        code: outcome.code,
      });
      await enqueue(trx, 'alert.billing', { kind: 'refund_failed', refundId });
      return 'failed';
    }
    await trx.updateTable('refunds').set({ status: 'uncertain' }).where('id', '=', refundId).execute();
    return 'uncertain';
  });
}

/** Mark a refund succeeded once: accounting event, audit and the retailer's notice. */
export async function completeRefund(
  trx: Trx,
  deps: BillingDeps,
  refundId: string,
  providerRefundReference: string | null,
) {
  const now = deps.clock.now();
  const done = await trx
    .updateTable('refunds')
    .set({ status: 'succeeded', resolved_at: now, provider_refund_reference: providerRefundReference })
    .where('id', '=', refundId)
    .where('status', 'in', ['approved', 'submitted', 'uncertain'])
    .returningAll()
    .executeTakeFirst();
  if (!done) return;
  const event = await trx
    .insertInto('accounting_events')
    .values({
      retailer_id: done.retailer_id,
      kind: done.destination === 'account_credit' ? 'credit_issued' : 'refund_settled',
      source_id: done.id,
      amount_minor: done.amount_minor,
      currency: done.currency,
      payload: JSON.stringify({
        reason: done.reason,
        destination: done.destination,
        attemptId: done.attempt_id,
      }),
      status: 'pending',
      created_at: now,
    })
    .onConflict((conflict) => conflict.columns(['kind', 'source_id']).doNothing())
    .returning('id')
    .executeTakeFirst();
  if (event) await enqueue(trx, 'accounting.post', { accountingEventId: event.id });
  await audit(trx, now, 'billing.refund_succeeded', done.retailer_id, null, {
    refundId: done.id,
    amountMinor: done.amount_minor,
    destination: done.destination,
  });
  await notify(trx, now, done.retailer_id, 'refund_issued', {
    amountMinor: done.amount_minor,
    currency: done.currency,
    destination: done.destination,
  });
}
