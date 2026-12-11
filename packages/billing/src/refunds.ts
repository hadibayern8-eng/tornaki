import { sql } from 'kysely';
import { rejectedShopRefund, type RootAmount, type RootRow } from '@tornaki/domain';
import { audit, conflict, enqueue, notFound, notify, type BillingDeps, type Trx } from './context.js';
import { ensureInvoiceFunding } from './funding.js';
import type { Guard } from './subscriptions.js';

/**
 * Refunds (business flow: rejected-shop refunds, duplicate payments; revision R7: funding
 * sources; review finding 4: named two-person control). A rule-driven cash refund with no upgrade
 * and a single kind of funding is released automatically; anything involving an upgrade
 * credit or account credit is only a *suggestion* until a named finance operator proposes it and
 * a different approver approves it. The database refuses the shortcut too (migration 0005).
 */

const rowFrom = (row: {
  line_id: string;
  root_kind: 'cash' | 'account_credit';
  attempt_id: string | null;
  credit_id: string | null;
  via_line_id: string | null;
  amount_minor: number;
}): RootRow => ({
  lineId: row.line_id,
  rootKind: row.root_kind,
  attemptId: row.attempt_id,
  creditId: row.credit_id,
  viaLineId: row.via_line_id,
  amountMinor: row.amount_minor,
});

/**
 * Final rejection of a shop on a paid add-on. Every paid line of the slot is traced to its root
 * funding; value already moved out through upgrade credit and earlier refunds is deducted; cash is
 * refunded to its original payment (capped at what remains refundable on it) and account credit
 * is restored as credit. Runs inside the reviewer's decision transaction.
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

  const slotLines = await trx
    .selectFrom('invoice_lines as l')
    .innerJoin('invoices as i', 'i.id', 'l.invoice_id')
    .select(['l.id', 'l.invoice_id', 'l.amount_minor', 'i.currency'])
    .where('l.slot_id', '=', slotId)
    .where('l.kind', '=', 'addon')
    .where('l.active', '=', true)
    .where('i.status', '=', 'paid')
    .orderBy('l.id')
    .execute();
  for (const invoiceId of [...new Set(slotLines.map((line) => line.invoice_id))]) {
    await ensureInvoiceFunding(trx, invoiceId, now);
  }
  const lineIds = slotLines.map((line) => line.id);
  // Lines funded through one of this slot's lines: make sure their funding is recorded too.
  if (lineIds.length > 0) {
    const credited = await trx
      .selectFrom('invoice_lines as c')
      .innerJoin('invoices as i', 'i.id', 'c.invoice_id')
      .select('c.invoice_id')
      .where('c.source_line_id', 'in', lineIds)
      .where('c.active', '=', true)
      .where('i.status', '=', 'paid')
      .execute();
    for (const invoiceId of [...new Set(credited.map((row) => row.invoice_id))]) {
      await ensureInvoiceFunding(trx, invoiceId, now);
    }
  }
  const select = ['line_id', 'root_kind', 'attempt_id', 'credit_id', 'via_line_id', 'amount_minor'] as const;
  const slotLineRows =
    lineIds.length > 0
      ? (
          await trx
            .selectFrom('invoice_line_funding')
            .select(select)
            .where('line_id', 'in', lineIds)
            .execute()
        ).map(rowFrom)
      : [];
  const rowsViaSlotLines =
    lineIds.length > 0
      ? (
          await trx
            .selectFrom('invoice_line_funding')
            .select(select)
            .where('via_line_id', 'in', lineIds)
            .execute()
        ).map(rowFrom)
      : [];
  const prior = await trx
    .selectFrom('refunds')
    .select(['root_kind', 'attempt_id', 'credit_id', 'amount_minor', 'destination'])
    .where('slot_id', '=', slotId)
    .where('status', 'not in', ['rejected', 'failed'])
    .execute();
  const priorRefunds: RootAmount[] = prior.map((row) => ({
    rootKind: row.root_kind ?? (row.destination === 'account_credit' ? 'account_credit' : 'cash'),
    attemptId: row.attempt_id,
    creditId: row.credit_id,
    amountMinor: row.amount_minor,
  }));
  const roots = rejectedShopRefund({ slotLineRows, rowsViaSlotLines, priorRefunds });

  // Cap each cash root at what remains refundable on its payment (locked, in a fixed order).
  const capped: RootAmount[] = [];
  for (const root of roots) {
    if (root.rootKind !== 'cash' || !root.attemptId) {
      capped.push(root);
      continue;
    }
    const attempt = await trx
      .selectFrom('payment_attempts')
      .select('amount_minor')
      .where('id', '=', root.attemptId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const refunded = await trx
      .selectFrom('refunds')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('amount_minor'), sql<number>`0`).as('total'))
      .where('attempt_id', '=', root.attemptId)
      .where('status', 'not in', ['rejected', 'failed'])
      .executeTakeFirstOrThrow();
    const amount = Math.min(root.amountMinor, attempt.amount_minor - Number(refunded.total));
    if (amount > 0) capped.push({ ...root, amountMinor: amount });
  }

  const netMinor = capped.reduce((sum, root) => sum + root.amountMinor, 0);
  const kinds = new Set(capped.map((root) => root.rootKind));
  const throughUpgrade = slotLineRows.some((row) => row.viaLineId !== null) || rowsViaSlotLines.length > 0;
  const needsApproval = throughUpgrade || kinds.has('account_credit') || kinds.size > 1;
  const currency = slotLines[0]?.currency ?? 'USD';
  await trx
    .updateTable('subscription_slots')
    .set({ status: 'rejected_refunded', ended_at: now })
    .where('id', '=', slot.id)
    .execute();

  const reconciliation = {
    lines: slotLines.map((line) => ({ lineId: line.id, amountMinor: line.amount_minor })),
    fundingMinor: slotLineRows.reduce((sum, row) => sum + row.amountMinor, 0),
    returnedThroughUpgradeMinor: rowsViaSlotLines.reduce((sum, row) => sum + row.amountMinor, 0),
    priorRefundsMinor: priorRefunds.reduce((sum, row) => sum + row.amountMinor, 0),
    netMinor,
    roots: capped,
  };
  const refundIds: string[] = [];
  for (const root of capped) {
    const key = root.rootKind === 'cash' ? `cash:${root.attemptId}` : `credit:${root.creditId}`;
    const refund = await trx
      .insertInto('refunds')
      .values({
        retailer_id: slot.retailer_id,
        attempt_id: root.rootKind === 'cash' ? root.attemptId : null,
        credit_id: root.rootKind === 'account_credit' ? root.creditId : null,
        root_kind: root.rootKind,
        slot_id: slot.id,
        reason: 'shop_rejected',
        destination: root.rootKind === 'cash' ? 'original_method' : 'account_credit',
        amount_minor: root.amountMinor,
        currency,
        status: needsApproval ? 'suggested' : 'approved',
        approval_basis: needsApproval ? 'dual_control' : 'automatic_rule',
        source_key: `shop_rejected:${slot.id}:${key}`,
        reconciliation: JSON.stringify(reconciliation),
        created_at: now,
        approved_at: needsApproval ? null : now,
      })
      .onConflict((conflict) => conflict.column('source_key').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (!refund) continue;
    refundIds.push(refund.id);
    if (!needsApproval) await releaseApprovedRefund(trx, deps, refund.id);
  }
  await audit(trx, now, 'billing.shop_refund_computed', slot.retailer_id, actorUserId, {
    slotId: slot.id,
    netMinor,
    returnedThroughUpgradeMinor: reconciliation.returnedThroughUpgradeMinor,
    priorRefundsMinor: reconciliation.priorRefundsMinor,
    needsApproval,
  });
  if (needsApproval && refundIds.length > 0) {
    await notify(trx, now, slot.retailer_id, 'refund_pending_approval', { netMinor, currency });
    await enqueue(trx, 'alert.billing', { kind: 'refund_awaiting_proposal', slotId: slot.id });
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

/** A finance operator adopts a system-suggested refund as their own named proposal. */
export async function proposeRefund(
  deps: BillingDeps,
  input: { guard?: Guard; proposerUserId: string; refundId: string; note?: string },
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
    if (refund.status !== 'suggested')
      throw conflict('refund_not_suggested', 'This refund is not awaiting a proposal');
    await trx
      .updateTable('refunds')
      .set({ status: 'pending_approval', proposed_by: input.proposerUserId, proposed_at: now })
      .where('id', '=', refund.id)
      .execute();
    await audit(trx, now, 'billing.refund_proposed', refund.retailer_id, input.proposerUserId, {
      refundId: refund.id,
      amountMinor: refund.amount_minor,
      note: input.note?.slice(0, 200) ?? null,
    });
  });
}

/** A different finance approver approves or rejects a named proposal. */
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
    if (refund.status === 'suggested')
      throw conflict('proposal_required', 'A finance operator must propose this refund first');
    if (refund.status !== 'pending_approval' || !refund.proposed_by) {
      throw conflict('refund_not_pending', 'This refund is not awaiting approval');
    }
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
        proposedBy: refund.proposed_by,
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
        attempt_id: attempt.id,
        root_kind: 'cash',
        reason: 'adjustment',
        destination: input.destination,
        amount_minor: input.amountMinor,
        currency: attempt.currency,
        status: 'pending_approval',
        approval_basis: 'dual_control',
        source_key: `adjustment:${attempt.id}:${now.getTime()}`,
        reconciliation: JSON.stringify({ note: input.note.slice(0, 500), attemptId: attempt.id }),
        proposed_by: input.proposerUserId,
        proposed_at: now,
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

/**
 * Worker: send an approved refund to the gateway, idempotent by refund ID. The row is claimed
 * first (approved or uncertain → submitted), so two workers never send it at once. A thrown error
 * or timeout leaves it uncertain: the outbox retries with the same refund ID.
 */
export async function submitRefund(deps: BillingDeps, refundId: string): Promise<string> {
  const claimed = await deps.db
    .updateTable('refunds')
    .set({ status: 'submitted', submitted_at: deps.clock.now() })
    .where('id', '=', refundId)
    .where('destination', '=', 'original_method')
    .where('status', 'in', ['approved', 'uncertain'])
    .returning(['id', 'amount_minor', 'currency', 'attempt_id', 'retailer_id'])
    .executeTakeFirst();
  if (!claimed) {
    const current = await deps.db
      .selectFrom('refunds')
      .select('status')
      .where('id', '=', refundId)
      .executeTakeFirst();
    return current?.status ?? 'missing';
  }
  const attempt = claimed.attempt_id
    ? await deps.db
        .selectFrom('payment_attempts')
        .select('provider_reference')
        .where('id', '=', claimed.attempt_id)
        .executeTakeFirst()
    : undefined;
  if (!attempt?.provider_reference) {
    await deps.db.updateTable('refunds').set({ status: 'approved' }).where('id', '=', refundId).execute();
    return 'no_provider_reference';
  }
  let outcome: Awaited<ReturnType<BillingDeps['gateway']['refund']>>;
  try {
    outcome = await deps.gateway.refund({
      refundId,
      providerReference: attempt.provider_reference,
      amountMinor: claimed.amount_minor,
      currency: claimed.currency,
    });
  } catch {
    outcome = { status: 'uncertain' };
  }
  const now = deps.clock.now();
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
        .where('status', '=', 'submitted')
        .execute();
      await audit(trx, now, 'billing.refund_failed', claimed.retailer_id, null, {
        refundId,
        code: outcome.code,
      });
      await enqueue(trx, 'alert.billing', { kind: 'refund_failed', refundId });
      return 'failed';
    }
    await trx
      .updateTable('refunds')
      .set({ status: 'uncertain' })
      .where('id', '=', refundId)
      .where('status', '=', 'submitted')
      .execute();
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
