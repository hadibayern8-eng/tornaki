import { sql, type Selectable } from 'kysely';
import type { PaymentAttemptsTable } from '@tornaki/db';
import {
  UNCERTAIN_PAYMENT_POLICY,
  addMonths,
  compensationForIntervals,
  intervalsOverlap,
  nextLookupAt,
  renewalTermStart,
  retryDecisionsAfterFailure,
  unavailableAfterRenewal,
  type Interval,
} from '@tornaki/domain';
import { ensureInvoiceFunding } from './funding.js';
import {
  audit,
  bumpVersion,
  enqueue,
  lockSubscription,
  notify,
  planById,
  termOf,
  type BillingDeps,
  type SubscriptionRow,
  type Trx,
} from './context.js';
import { lockInvoice, voidInvoice, type InvoiceRow } from './invoices.js';

export type AttemptRow = Selectable<PaymentAttemptsTable>;
export type SettleResult = 'applied' | 'already_applied' | 'duplicate' | 'unapplied';

export interface CapturedPayment {
  capturedAt: Date;
  methodToken?: string;
  methodLabel?: string;
}

/**
 * Lock in the fixed order used by every billing transaction: subscription, invoice, attempt.
 */
async function lockAll(
  trx: Trx,
  attemptId: string,
): Promise<{ sub: SubscriptionRow; invoice: InvoiceRow; attempt: AttemptRow } | null> {
  const head = await trx
    .selectFrom('payment_attempts')
    .select(['retailer_id', 'invoice_id'])
    .where('id', '=', attemptId)
    .executeTakeFirst();
  if (!head) return null;
  const sub = await lockSubscription(trx, head.retailer_id);
  const invoice = await lockInvoice(trx, head.invoice_id);
  const attempt = await trx
    .selectFrom('payment_attempts')
    .selectAll()
    .where('id', '=', attemptId)
    .forUpdate()
    .executeTakeFirst();
  if (!sub || !invoice || !attempt) return null;
  return { sub, invoice, attempt };
}

async function resolveCase(trx: Trx, attemptId: string, now: Date): Promise<void> {
  await trx
    .updateTable('reconciliation_cases')
    .set({ status: 'resolved', resolved_at: now, resolved_by_system: true })
    .where('attempt_id', '=', attemptId)
    .where('status', '=', 'open')
    .execute();
}

/**
 * Apply a confirmed capture. One effect per invoice (docs/product/billing.md, invariants 2 and
 * 3): a repeat for the same attempt changes nothing; a capture by a different attempt for an
 * invoice that is already paid (or void) is a duplicate payment and is refunded to its original
 * method (business flow revision R3, rule 15).
 */
export async function settleAttempt(
  trx: Trx,
  deps: BillingDeps,
  attemptId: string,
  payment: CapturedPayment,
  source: string,
): Promise<SettleResult> {
  const now = deps.clock.now();
  const locked = await lockAll(trx, attemptId);
  if (!locked) return 'unapplied';
  const { sub, invoice, attempt } = locked;

  if (attempt.status === 'succeeded') {
    return invoice.paid_by_attempt_id === attempt.id ? 'already_applied' : 'duplicate';
  }

  // resolved_at keeps the first definitive resolution (an attempt reported failed and later found
  // captured): it bounds the confirmation grace in historical entitlement (migration 0007 guard).
  await trx
    .updateTable('payment_attempts')
    .set({
      status: 'succeeded',
      captured_at: payment.capturedAt,
      resolved_at: attempt.resolved_at ?? now,
      next_lookup_at: null,
    })
    .where('id', '=', attempt.id)
    .execute();
  await resolveCase(trx, attempt.id, now);
  await audit(trx, now, 'billing.payment_captured', sub.retailer_id, null, {
    attemptId: attempt.id,
    invoiceId: invoice.id,
    source,
    amountMinor: attempt.amount_minor,
  });

  const stale =
    invoice.status === 'open' &&
    ['addon', 'extension', 'upgrade'].includes(invoice.kind) &&
    invoice.base_subscription_version !== null &&
    invoice.base_subscription_version !== sub.version;
  if (invoice.status !== 'open' || stale) {
    if (stale) await voidInvoice(trx, now, invoice.id, 'stale_after_change');
    await refundUnapplied(trx, deps, sub, invoice, attempt, stale ? 'stale' : 'duplicate');
    return stale ? 'unapplied' : 'duplicate';
  }

  await applyEffect(trx, deps, sub, invoice, attempt, payment.capturedAt);

  await trx
    .updateTable('invoices')
    .set({ status: 'paid', paid_at: now, paid_by_attempt_id: attempt.id })
    .where('id', '=', invoice.id)
    .execute();
  // Revision R7: record how each charge line was funded, traced to its root sources.
  await ensureInvoiceFunding(trx, invoice.id, now);

  if (attempt.store_method && payment.methodToken) {
    const method = await trx
      .insertInto('payment_methods')
      .values({
        retailer_id: sub.retailer_id,
        provider: attempt.provider,
        provider_token: payment.methodToken,
        label: payment.methodLabel ?? 'Saved card',
        status: 'active',
        created_at: now,
      })
      .onConflict((conflict) => conflict.columns(['provider', 'provider_token']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (method) {
      await trx
        .updateTable('subscriptions')
        .set({ payment_method_id: method.id })
        .where('id', '=', sub.id)
        .execute();
    }
  }

  // One accounting event per settled invoice, posted only on confirmed settlement (R3, rule 24).
  const event = await trx
    .insertInto('accounting_events')
    .values({
      retailer_id: sub.retailer_id,
      kind: 'invoice_settled',
      source_id: invoice.id,
      amount_minor: invoice.total_minor,
      currency: invoice.currency,
      payload: JSON.stringify({
        reference: invoice.reference,
        invoiceKind: invoice.kind,
        subtotalMinor: invoice.subtotal_minor,
        unusedCreditMinor: invoice.unused_credit_minor,
        accountCreditMinor: invoice.account_credit_minor,
        taxMinor: invoice.tax_minor,
        taxConfirmed: invoice.tax_confirmed,
        attemptId: attempt.id,
      }),
      status: 'pending',
      created_at: now,
    })
    .onConflict((conflict) => conflict.columns(['kind', 'source_id']).doNothing())
    .returning('id')
    .executeTakeFirst();
  if (event) await enqueue(trx, 'accounting.post', { accountingEventId: event.id });

  await trx
    .updateTable('renewal_retries')
    .set({ status: 'cancelled' })
    .where('invoice_id', '=', invoice.id)
    .where('status', '=', 'scheduled')
    .execute();
  await bumpVersion(trx, sub.id, now);
  await audit(trx, now, 'billing.invoice_settled', sub.retailer_id, null, {
    invoiceId: invoice.id,
    attemptId: attempt.id,
    kind: invoice.kind,
  });
  await notify(trx, now, sub.retailer_id, 'payment_confirmed', {
    invoiceReference: invoice.reference,
    amountMinor: invoice.total_minor,
    currency: invoice.currency,
  });
  return 'applied';
}

async function shiftLines(trx: Trx, invoiceId: string, start: Date, end: Date): Promise<void> {
  await trx
    .updateTable('invoice_lines')
    .set({ service_start: start, service_end: end })
    .where('invoice_id', '=', invoiceId)
    .where('kind', 'in', ['base', 'addon'])
    .execute();
  await trx
    .updateTable('invoices')
    .set({ service_start: start, service_end: end })
    .where('id', '=', invoiceId)
    .execute();
}

async function addCoveredPeriod(
  trx: Trx,
  sub: SubscriptionRow,
  invoice: InvoiceRow,
  planId: string,
  term: number,
  start: Date,
  end: Date,
  source: 'initial' | 'renewal' | 'extension' | 'upgrade',
): Promise<void> {
  await trx
    .insertInto('covered_periods')
    .values({
      retailer_id: sub.retailer_id,
      subscription_id: sub.id,
      plan_id: planId,
      term_months: termOf(term),
      starts_at: start,
      ends_at: end,
      source,
      invoice_id: invoice.id,
    })
    .execute();
}

async function applyEffect(
  trx: Trx,
  deps: BillingDeps,
  sub: SubscriptionRow,
  invoice: InvoiceRow,
  attempt: AttemptRow,
  capturedAt: Date,
): Promise<void> {
  const now = deps.clock.now();
  const term = invoice.term_months ?? sub.term_months;
  switch (invoice.kind) {
    case 'initial': {
      // Revision R5: the first term starts on the verified successful payment date (the
      // provider's capture time, even when its confirmation arrives later), never on approval.
      const start = capturedAt;
      const end = addMonths(start, term);
      await shiftLines(trx, invoice.id, start, end);
      await trx
        .updateTable('subscriptions')
        .set({ status: 'active', term_started_at: start, paid_through: end, updated_at: now })
        .where('id', '=', sub.id)
        .execute();
      await trx
        .updateTable('subscription_slots')
        .set({ status: 'active', subscribed_at: start })
        .where('subscription_id', '=', sub.id)
        .where('kind', '=', 'included')
        .where('status', '=', 'pending_payment')
        .execute();
      await addCoveredPeriod(trx, sub, invoice, invoice.plan_id, term, start, end, 'initial');
      return;
    }
    case 'addon': {
      // Billing for an additional shop starts on the day the retailer subscribes to it.
      await trx
        .updateTable('subscription_slots')
        .set({ status: 'active', subscribed_at: capturedAt })
        .where('status', '=', 'pending_payment')
        .where('id', 'in', (eb) =>
          eb
            .selectFrom('invoice_lines')
            .select('slot_id')
            .where('invoice_id', '=', invoice.id)
            .where('kind', '=', 'addon'),
        )
        .execute();
      return;
    }
    case 'extension': {
      if (!sub.paid_through) throw new Error('Extension without a paid term');
      const start = sub.paid_through;
      const end = addMonths(start, term);
      await shiftLines(trx, invoice.id, start, end);
      await trx
        .updateTable('subscriptions')
        .set({ paid_through: end, updated_at: now })
        .where('id', '=', sub.id)
        .execute();
      await addCoveredPeriod(trx, sub, invoice, invoice.plan_id, term, start, end, 'extension');
      return;
    }
    case 'upgrade': {
      // The higher plan starts once the net amount due is settled; all shops share the new date.
      const start = capturedAt;
      const end = addMonths(start, term);
      await shiftLines(trx, invoice.id, start, end);
      await trx
        .updateTable('covered_periods')
        .set({ superseded_at: now })
        .where('subscription_id', '=', sub.id)
        .where('superseded_at', 'is', null)
        .execute();
      await addCoveredPeriod(trx, sub, invoice, invoice.plan_id, term, start, end, 'upgrade');
      await trx
        .updateTable('subscriptions')
        .set({
          plan_id: invoice.plan_id,
          term_months: termOf(term),
          term_started_at: start,
          paid_through: end,
          status: 'active',
          frozen_at: null,
          freeze_reason: null,
          scheduled_plan_id: null,
          updated_at: now,
        })
        .where('id', '=', sub.id)
        .execute();
      if (invoice.excess_credit_minor > 0) {
        await trx
          .insertInto('account_credits')
          .values({
            retailer_id: sub.retailer_id,
            amount_minor: invoice.excess_credit_minor,
            remaining_minor: invoice.excess_credit_minor,
            currency: invoice.currency,
            source_kind: 'upgrade_excess',
            source_ref: invoice.id,
            source_invoice_id: invoice.id,
            created_at: now,
          })
          .onConflict((conflict) => conflict.columns(['source_kind', 'source_ref']).doNothing())
          .execute();
      }
      // A frozen retailer's obsolete renewal invoice and retries are cancelled.
      const obsolete = await trx
        .selectFrom('invoices')
        .select('id')
        .where('subscription_id', '=', sub.id)
        .where('kind', '=', 'renewal')
        .where('status', '=', 'open')
        .execute();
      for (const row of obsolete) {
        const open = await trx
          .selectFrom('payment_attempts')
          .select('id')
          .where('invoice_id', '=', row.id)
          .where('status', 'in', ['created', 'pending', 'uncertain'])
          .executeTakeFirst();
        if (!open) {
          await trx
            .updateTable('renewal_retries')
            .set({ status: 'cancelled' })
            .where('invoice_id', '=', row.id)
            .where('status', '=', 'scheduled')
            .execute();
          await voidInvoice(trx, now, row.id, 'superseded_by_upgrade');
        }
      }
      return;
    }
    case 'renewal': {
      if (!invoice.renewal_for) throw new Error('Renewal invoice without renewal date');
      // Paid on time (by the renewal date, or the original attempt captured within its
      // confirmation window counted from when the platform made it): the term keeps the original
      // renewal date. A genuinely late payment starts a new term at its capture (business flow;
      // revision R3, rules 9 to 11). A late worker or a late confirmation never moves the date.
      const renewalFor = invoice.renewal_for;
      const { onTime, start } = renewalTermStart({
        purpose: attempt.purpose,
        renewalFor,
        capturedAt,
        attemptCreatedAt: attempt.created_at,
        graceMs: UNCERTAIN_PAYMENT_POLICY.graceMs,
      });
      const end = addMonths(start, term);
      await shiftLines(trx, invoice.id, start, end);
      await trx
        .updateTable('subscriptions')
        .set({
          status: 'active',
          term_started_at: start,
          paid_through: end,
          frozen_at: null,
          freeze_reason: null,
          updated_at: now,
        })
        .where('id', '=', sub.id)
        .execute();
      await addCoveredPeriod(trx, sub, invoice, invoice.plan_id, term, start, end, 'renewal');
      // Revision R6: the original renewal was paid on time, so any time without benefits since
      // the renewal date is compensable, whatever the stored status said. That includes a lapse
      // while a late worker had not made the attempt, and the time after the grace ended.
      if (attempt.purpose === 'renewal' && onTime) {
        const unavailable = unavailableAfterRenewal({
          renewalFor,
          attemptCreatedAt: attempt.created_at,
          graceApplies: attempt.grace_applies,
          graceMs: UNCERTAIN_PAYMENT_POLICY.graceMs,
          restoredAt: now,
        });
        if (unavailable.length > 0) await recordCompensation(trx, deps, sub, invoice, attempt, unavailable);
      }
      return;
    }
  }
}

/**
 * Benefits were unavailable although the original renewal payment had succeeded on time
 * (revision R6). The credit is the net eligible charge × the unavailable time inside the paid
 * service period ÷ that period, exact time, rounded once half up; several intervals are added
 * before rounding. Nothing is recorded when the result rounds to zero (a worker that ran seconds
 * after the renewal date). The system records a suggestion with every input; a finance operator
 * proposes it and a different approver grants it before any credit exists. The same period is
 * never compensated twice, and the shared renewal date is not moved.
 */
export async function recordCompensation(
  trx: Trx,
  deps: BillingDeps,
  sub: SubscriptionRow,
  invoice: InvoiceRow,
  attempt: AttemptRow,
  unavailable: Interval[],
  /** The paid service period; by default the renewal's, from its renewal date. */
  service?: Interval,
): Promise<void> {
  const now = deps.clock.now();
  const serviceStart = service?.from ?? invoice.renewal_for ?? (unavailable[0] as Interval).from;
  const serviceEnd = service?.until ?? addMonths(serviceStart, invoice.term_months ?? sub.term_months);
  const net = Math.max(invoice.subtotal_minor - invoice.unused_credit_minor, 0);
  const result = compensationForIntervals({ netChargeMinor: net, serviceStart, serviceEnd, unavailable });
  if (result.overlapMs <= 0 || result.amountMinor <= 0) return;
  const earlier = await trx
    .selectFrom('entitlement_compensations')
    .select(['id', 'unavailable_from', 'unavailable_until'])
    .where('subscription_id', '=', sub.id)
    .where('status', '<>', 'declined')
    .execute();
  if (
    earlier.some((row) =>
      result.intervals.some((interval) =>
        intervalsOverlap({ from: row.unavailable_from, until: row.unavailable_until }, interval),
      ),
    )
  ) {
    await audit(trx, now, 'billing.compensation_overlap_refused', sub.retailer_id, null, {
      attemptId: attempt.id,
    });
    return;
  }
  const row = await trx
    .insertInto('entitlement_compensations')
    .values({
      retailer_id: sub.retailer_id,
      subscription_id: sub.id,
      attempt_id: attempt.id,
      invoice_id: invoice.id,
      unavailable_from: result.from,
      unavailable_until: result.until,
      suggested_amount_minor: result.amountMinor,
      net_charge_minor: net,
      service_start: serviceStart,
      service_end: serviceEnd,
      currency: invoice.currency,
      status: 'suggested',
      created_at: now,
    })
    .onConflict((conflict) => conflict.column('attempt_id').doNothing())
    .returning('id')
    .executeTakeFirst();
  if (row) {
    await audit(trx, now, 'billing.compensation_recorded', sub.retailer_id, null, {
      compensationId: row.id,
      attemptId: attempt.id,
      invoiceId: invoice.id,
      unavailableFrom: result.from.toISOString(),
      unavailableUntil: result.until.toISOString(),
      // ISO 8601 intervals, comma-separated: the parts that were counted (grace excluded).
      unavailableIntervals: result.intervals
        .map((interval) => `${interval.from.toISOString()}/${interval.until.toISOString()}`)
        .join(','),
      unavailableMs: result.overlapMs,
      netChargeMinor: net,
      suggestedMinor: result.amountMinor,
    });
  }
}

/**
 * Durable retry decisions after a definitive renewal failure (revision R8). Thresholds come from
 * the original attempt; decisions are written in this transaction with the rows locked, so
 * later worker passes, restarts and other workers follow them instead of re-deciding.
 */
async function decideRetries(
  trx: Trx,
  deps: BillingDeps,
  invoiceId: string,
  retailerId: string,
  attempt: AttemptRow,
): Promise<void> {
  const now = deps.clock.now();
  const original = await trx
    .selectFrom('payment_attempts')
    .select('created_at')
    .where('invoice_id', '=', invoiceId)
    .where('purpose', '=', 'renewal')
    .orderBy('created_at')
    .executeTakeFirst();
  const failedRetryNumber = attempt.purpose === 'renewal_retry' ? ((attempt.retry_number ?? 1) as 1 | 2) : 0;
  const decisions = retryDecisionsAfterFailure({
    originalAttemptAt: original?.created_at ?? attempt.created_at,
    failedAt: now,
    failedRetryNumber,
  });
  for (const decision of decisions) {
    if (decision.kind === 'schedule') {
      await trx
        .insertInto('renewal_retries')
        .values({
          retailer_id: retailerId,
          invoice_id: invoiceId,
          retry_number: decision.retryNumber,
          due_at: decision.dueAt,
          threshold_at: decision.thresholdAt,
          status: 'scheduled',
          decided_at: now,
        })
        .onConflict((conflict) => conflict.columns(['invoice_id', 'retry_number']).doNothing())
        .execute();
    } else if (decision.kind === 'skip') {
      await trx
        .insertInto('renewal_retries')
        .values({
          retailer_id: retailerId,
          invoice_id: invoiceId,
          retry_number: decision.retryNumber,
          due_at: decision.thresholdAt,
          threshold_at: decision.thresholdAt,
          status: 'skipped',
          decision_reason: decision.reason,
          decided_at: now,
        })
        .onConflict((conflict) =>
          conflict
            .columns(['invoice_id', 'retry_number'])
            .doUpdateSet({ status: 'skipped', decision_reason: decision.reason, decided_at: now })
            .where('renewal_retries.status', '=', 'scheduled'),
        )
        .execute();
    }
  }
  const remaining = await trx
    .selectFrom('renewal_retries')
    .select('id')
    .where('invoice_id', '=', invoiceId)
    .where('status', '=', 'scheduled')
    .executeTakeFirst();
  if (!remaining && failedRetryNumber > 0) {
    await trx
      .updateTable('renewal_retries')
      .set({ status: 'exhausted', decision_reason: 'no_retry_left', decided_at: now })
      .where('invoice_id', '=', invoiceId)
      .where('retry_number', '=', failedRetryNumber as 1 | 2)
      .execute();
    await audit(trx, now, 'billing.retries_exhausted', retailerId, null, { invoiceId });
  }
}

/** A capture that cannot apply (duplicate or stale) goes back to its original payment method. */
async function refundUnapplied(
  trx: Trx,
  deps: BillingDeps,
  sub: SubscriptionRow,
  invoice: InvoiceRow,
  attempt: AttemptRow,
  why: 'duplicate' | 'stale',
): Promise<void> {
  const now = deps.clock.now();
  if (attempt.amount_minor <= 0) return;
  const refund = await trx
    .insertInto('refunds')
    .values({
      retailer_id: sub.retailer_id,
      invoice_id: invoice.id,
      attempt_id: attempt.id,
      reason: 'duplicate_payment',
      destination: 'original_method',
      amount_minor: attempt.amount_minor,
      currency: attempt.currency,
      status: 'approved',
      approval_basis: 'automatic_rule',
      root_kind: 'cash',
      source_key: `duplicate:${attempt.id}`,
      reconciliation: JSON.stringify({
        why,
        invoiceReference: invoice.reference,
        paidByAttemptId: invoice.paid_by_attempt_id,
      }),
      created_at: now,
      approved_at: now,
    })
    .onConflict((conflict) => conflict.column('source_key').doNothing())
    .returning('id')
    .executeTakeFirst();
  if (refund) {
    await enqueue(trx, 'payment.refund.submit', { refundId: refund.id });
    await audit(trx, now, 'billing.duplicate_payment', sub.retailer_id, null, {
      attemptId: attempt.id,
      invoiceId: invoice.id,
      refundId: refund.id,
      why,
    });
  }
}

/**
 * Apply a definitive failure. A failed original renewal freezes benefits and schedules the two
 * retries, anchored to the original attempt (24 h and 72 h); a retry whose time passed while it
 * was blocked becomes due now. No retry is ever scheduled twice (unique per invoice and number).
 */
export async function failAttempt(
  trx: Trx,
  deps: BillingDeps,
  attemptId: string,
  code: string,
  source: string,
  finalStatus: 'failed' | 'not_settled' = 'failed',
): Promise<'applied' | 'already_resolved'> {
  const now = deps.clock.now();
  const locked = await lockAll(trx, attemptId);
  if (!locked) return 'already_resolved';
  const { sub, invoice, attempt } = locked;
  if (!['created', 'pending', 'uncertain'].includes(attempt.status)) return 'already_resolved';

  await trx
    .updateTable('payment_attempts')
    .set({ status: finalStatus, failure_code: code, resolved_at: now, next_lookup_at: null })
    .where('id', '=', attempt.id)
    .execute();
  await resolveCase(trx, attempt.id, now);
  await audit(trx, now, 'billing.payment_failed', sub.retailer_id, null, {
    attemptId: attempt.id,
    invoiceId: invoice.id,
    code,
    source,
    status: finalStatus,
  });

  if (invoice.kind === 'renewal' && invoice.status === 'open') {
    if (attempt.purpose === 'renewal') {
      if (sub.status === 'active' || sub.status === 'renewal_pending_confirmation') {
        await trx
          .updateTable('subscriptions')
          .set({ status: 'frozen', frozen_at: now, freeze_reason: 'renewal_failed', updated_at: now })
          .where('id', '=', sub.id)
          .execute();
        await bumpVersion(trx, sub.id, now);
      }
    }
    if (
      sub.renewal_mode === 'automatic' &&
      (attempt.purpose === 'renewal' || attempt.purpose === 'renewal_retry')
    ) {
      await decideRetries(trx, deps, invoice.id, sub.retailer_id, attempt);
    }
    const next = await trx
      .selectFrom('renewal_retries')
      .select('due_at')
      .where('invoice_id', '=', invoice.id)
      .where('status', '=', 'scheduled')
      .orderBy('due_at')
      .executeTakeFirst();
    await notify(trx, now, sub.retailer_id, 'payment_failed', {
      invoiceReference: invoice.reference,
      nextRetryAt: next ? next.due_at.toISOString() : null,
    });
    return 'applied';
  }
  if (finalStatus === 'failed') {
    await notify(trx, now, sub.retailer_id, 'payment_failed', {
      invoiceReference: invoice.reference,
      nextRetryAt: null,
    });
  }
  return 'applied';
}

/**
 * Record that an attempt's result is unknown (gateway timeout, or a hosted checkout that came
 * back without confirmation). It stays open, blocking every other charge for its invoice, and
 * lookups are scheduled. A renewal of an active subscription enters the confirmation grace.
 */
export async function markUncertain(
  trx: Trx,
  deps: BillingDeps,
  attemptId: string,
  source: string,
): Promise<boolean> {
  const now = deps.clock.now();
  const locked = await lockAll(trx, attemptId);
  if (!locked) return false;
  const { sub, invoice, attempt } = locked;
  if (attempt.status !== 'created' && attempt.status !== 'pending') return false;
  const grace = attempt.grace_applies && sub.status === 'active';
  await trx
    .updateTable('payment_attempts')
    .set({ status: 'uncertain', uncertain_since: now, next_lookup_at: nextLookupAt(now, 0) })
    .where('id', '=', attempt.id)
    .execute();
  if (grace) {
    await trx
      .updateTable('subscriptions')
      .set({ status: 'renewal_pending_confirmation', updated_at: now })
      .where('id', '=', sub.id)
      .execute();
  }
  await audit(trx, now, 'billing.payment_uncertain', sub.retailer_id, null, {
    attemptId: attempt.id,
    invoiceId: invoice.id,
    source,
    grace,
  });
  await notify(trx, now, sub.retailer_id, 'payment_pending_confirmation', {
    invoiceReference: invoice.reference,
  });
  return true;
}

/** Plan code of a plan row, for read models. */
export async function planCodeOf(trx: Trx, planId: string): Promise<string> {
  return (await planById(trx, planId)).code;
}

/** Sum of active charge lines for a slot on paid invoices (used by refunds). */
export async function slotPaidCharges(trx: Trx, slotId: string) {
  const { rows } = await sql<{ line_id: string; invoice_id: string; amount_minor: number }>`
    SELECT l.id AS line_id, l.invoice_id, l.amount_minor
    FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
    WHERE l.slot_id = ${slotId} AND l.kind = 'addon' AND l.active AND i.status = 'paid'`.execute(trx);
  return rows;
}
