import { sql } from 'kysely';
import { UNCERTAIN_PAYMENT_POLICY, manualInvoiceLeadMs, reminderLeadMs } from '@tornaki/domain';
import {
  audit,
  bumpVersion,
  enqueue,
  lockSubscription,
  notify,
  termOf,
  type BillingDeps,
} from './context.js';
import { voidInvoice } from './invoices.js';
import { chargeStoredAttempt, lookupAndApply } from './payments.js';
import { failAttempt, settleAttempt } from './settlement.js';
import { automaticOffered, issueRenewalInvoice, renewalTotal } from './subscriptions.js';

export interface CycleReport {
  renewalsProcessed: number;
  retriesRun: number;
  lookups: number;
  graceExpired: number;
  overdueAlerts: number;
  remindersSent: number;
  manualInvoicesIssued: number;
  changeInvoicesExpired: number;
  recovered: number;
}

/**
 * One pass of the billing schedule. Each step is its own short transaction; network calls run
 * between transactions, never inside one. Safe to run concurrently in several workers: every
 * effect is guarded by row locks and unique constraints.
 */
export async function runBillingCycle(deps: BillingDeps, limit = 50): Promise<CycleReport> {
  return {
    manualInvoicesIssued: await issueManualRenewalInvoices(deps, limit),
    remindersSent: await sendRenewalReminders(deps, limit),
    renewalsProcessed: await processDueRenewals(deps, limit),
    retriesRun: await processRetries(deps, limit),
    lookups: await processLookups(deps, limit),
    recovered: await recoverCreatedAttempts(deps, limit),
    graceExpired: await processGraceLimits(deps, limit),
    overdueAlerts: await processOverdueCases(deps, limit),
    changeInvoicesExpired: await expireChangeInvoices(deps, limit),
  };
}

/** At the paid-through date: end cancelled subscriptions, apply scheduled changes, renew or freeze. */
export async function processDueRenewals(deps: BillingDeps, limit: number): Promise<number> {
  const now = deps.clock.now();
  const due = await deps.db
    .selectFrom('subscriptions')
    .select('retailer_id')
    .where('status', '=', 'active')
    .where('paid_through', '<=', now)
    .orderBy('paid_through')
    .limit(limit)
    .execute();
  let processed = 0;
  for (const row of due) {
    const toCharge = await deps.db.transaction().execute(async (trx) => {
      const sub = await lockSubscription(trx, row.retailer_id);
      if (!sub || sub.status !== 'active' || !sub.paid_through || sub.paid_through > now) return null;
      processed += 1;
      if (sub.cancel_at_period_end) {
        await trx
          .updateTable('subscriptions')
          .set({ status: 'ended', ended_at: now, updated_at: now })
          .where('id', '=', sub.id)
          .execute();
        await trx
          .updateTable('subscription_slots')
          .set({ status: 'removed', ended_at: sub.paid_through })
          .where('subscription_id', '=', sub.id)
          .where('status', 'in', ['active', 'removal_scheduled'])
          .execute();
        const open = await trx
          .selectFrom('invoices')
          .select('id')
          .where('subscription_id', '=', sub.id)
          .where('status', '=', 'open')
          .execute();
        for (const invoice of open) await voidInvoice(trx, now, invoice.id, 'subscription_ended');
        await bumpVersion(trx, sub.id, now);
        await audit(trx, now, 'billing.subscription_ended', sub.retailer_id, null, {
          paidThrough: sub.paid_through.toISOString(),
        });
        await notify(trx, now, sub.retailer_id, 'subscription_ended', {
          endedAt: sub.paid_through.toISOString(),
        });
        return null;
      }
      // Scheduled downgrade and shop removals take effect on the renewal date.
      if (sub.scheduled_plan_id) {
        await trx
          .updateTable('subscriptions')
          .set({ plan_id: sub.scheduled_plan_id, scheduled_plan_id: null })
          .where('id', '=', sub.id)
          .execute();
      }
      await trx
        .updateTable('subscription_slots')
        .set({ status: 'removed', ended_at: sub.paid_through })
        .where('subscription_id', '=', sub.id)
        .where('status', '=', 'removal_scheduled')
        .execute();
      const fresh = (await lockSubscription(trx, sub.retailer_id)) ?? sub;
      let invoice = await trx
        .selectFrom('invoices')
        .selectAll()
        .where('subscription_id', '=', sub.id)
        .where('kind', '=', 'renewal')
        .where('renewal_for', '=', sub.paid_through)
        .where('status', '<>', 'void')
        .executeTakeFirst();
      invoice ??= await issueRenewalInvoice(trx, deps, fresh);
      if (invoice.status === 'paid') return null;

      if (invoice.total_minor === 0) {
        // Fully covered by account credit: settle on the renewal date without any charge.
        const zero = await trx
          .insertInto('payment_attempts')
          .values({
            retailer_id: sub.retailer_id,
            invoice_id: invoice.id,
            channel: 'zero_amount',
            purpose: 'renewal',
            status: 'created',
            amount_minor: 0,
            currency: invoice.currency,
            provider: 'platform',
            created_at: now,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await settleAttempt(trx, deps, zero.id, { capturedAt: now }, 'zero_amount');
        return null;
      }
      const automatic = fresh.renewal_mode === 'automatic' && automaticOffered(deps);
      if (!automatic) {
        // Manual renewal unpaid at the deadline: immediate freeze, Pay now (no automatic charge).
        await trx
          .updateTable('subscriptions')
          .set({ status: 'frozen', frozen_at: now, freeze_reason: 'manual_unpaid', updated_at: now })
          .where('id', '=', sub.id)
          .execute();
        await bumpVersion(trx, sub.id, now);
        await audit(trx, now, 'billing.frozen', sub.retailer_id, null, {
          reason: 'manual_unpaid',
          invoiceId: invoice.id,
        });
        await notify(trx, now, sub.retailer_id, 'frozen_manual_unpaid', {
          invoiceReference: invoice.reference,
        });
        return null;
      }
      const open = await trx
        .selectFrom('payment_attempts')
        .select('id')
        .where('invoice_id', '=', invoice.id)
        .where('status', 'in', ['created', 'pending', 'uncertain'])
        .executeTakeFirst();
      if (open) return null;
      const attempt = await trx
        .insertInto('payment_attempts')
        .values({
          retailer_id: sub.retailer_id,
          invoice_id: invoice.id,
          channel: 'stored_method',
          purpose: 'renewal',
          status: 'created',
          amount_minor: invoice.total_minor,
          currency: invoice.currency,
          provider: deps.gateway.provider,
          grace_applies: true,
          created_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await audit(trx, now, 'billing.renewal_attempt_created', sub.retailer_id, null, {
        attemptId: attempt.id,
        invoiceId: invoice.id,
      });
      return { attemptId: attempt.id };
    });
    if (toCharge) await chargeStoredAttempt(deps, toCharge.attemptId);
  }
  return processed;
}

/**
 * Automatic retries 24 h and 72 h after the original failed charge, one at a time. A retry never
 * runs while another attempt for the invoice is open (R3, rule 12): it waits and runs once the
 * block lifts.
 */
export async function processRetries(deps: BillingDeps, limit: number): Promise<number> {
  const now = deps.clock.now();
  const due = await deps.db
    .selectFrom('renewal_retries')
    .select(['id', 'retailer_id', 'invoice_id', 'retry_number'])
    .where('status', '=', 'scheduled')
    .where('due_at', '<=', now)
    .orderBy('due_at')
    .limit(limit)
    .execute();
  let run = 0;
  // At most one retry per invoice per pass, so two overdue retries never run back to back.
  const handled = new Set<string>();
  for (const retry of due) {
    if (handled.has(retry.invoice_id)) continue;
    handled.add(retry.invoice_id);
    const attemptId = await deps.db.transaction().execute(async (trx) => {
      const sub = await lockSubscription(trx, retry.retailer_id);
      const invoice = await trx
        .selectFrom('invoices')
        .selectAll()
        .where('id', '=', retry.invoice_id)
        .forUpdate()
        .executeTakeFirst();
      const row = await trx
        .selectFrom('renewal_retries')
        .selectAll()
        .where('id', '=', retry.id)
        .forUpdate()
        .executeTakeFirst();
      if (!sub || !invoice || !row || row.status !== 'scheduled') return null;
      if (invoice.status !== 'open' || sub.status !== 'frozen' || !automaticOffered(deps)) {
        await trx
          .updateTable('renewal_retries')
          .set({ status: 'cancelled' })
          .where('id', '=', row.id)
          .execute();
        return null;
      }
      const blocking = await trx
        .selectFrom('payment_attempts')
        .select('id')
        .where('invoice_id', '=', invoice.id)
        .where('status', 'in', ['created', 'pending', 'uncertain'])
        .executeTakeFirst();
      if (blocking) return null;
      const earlier = await trx
        .selectFrom('renewal_retries')
        .select('id')
        .where('invoice_id', '=', invoice.id)
        .where('retry_number', '<', row.retry_number)
        .where('status', '=', 'scheduled')
        .executeTakeFirst();
      if (earlier) return null;
      const attempt = await trx
        .insertInto('payment_attempts')
        .values({
          retailer_id: sub.retailer_id,
          invoice_id: invoice.id,
          channel: 'stored_method',
          purpose: 'renewal_retry',
          retry_number: row.retry_number,
          status: 'created',
          amount_minor: invoice.total_minor,
          currency: invoice.currency,
          provider: deps.gateway.provider,
          created_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .updateTable('renewal_retries')
        .set({ status: 'done', attempt_id: attempt.id })
        .where('id', '=', row.id)
        .execute();
      await audit(trx, now, 'billing.renewal_retry', sub.retailer_id, null, {
        attemptId: attempt.id,
        retry: row.retry_number,
      });
      return attempt.id;
    });
    if (attemptId) {
      run += 1;
      await chargeStoredAttempt(deps, attemptId);
    }
  }
  return run;
}

export async function processLookups(deps: BillingDeps, limit: number): Promise<number> {
  const now = deps.clock.now();
  const due = await deps.db
    .selectFrom('payment_attempts')
    .select('id')
    .where('status', 'in', ['pending', 'uncertain'])
    .where('next_lookup_at', '<=', now)
    .orderBy('next_lookup_at')
    .limit(limit)
    .execute();
  for (const attempt of due) await lookupAndApply(deps, attempt.id);
  return due.length;
}

/** Attempts left 'created' by a crash between the database and the gateway. */
export async function recoverCreatedAttempts(deps: BillingDeps, limit: number): Promise<number> {
  const cutoff = new Date(deps.clock.now().getTime() - 2 * 60 * 1000);
  const stuck = await deps.db
    .selectFrom('payment_attempts')
    .select(['id', 'channel'])
    .where('status', '=', 'created')
    .where('created_at', '<=', cutoff)
    .limit(limit)
    .execute();
  for (const attempt of stuck) {
    if (attempt.channel === 'stored_method') {
      // Idempotent at the provider: the attempt ID is the order reference.
      await chargeStoredAttempt(deps, attempt.id);
      continue;
    }
    const result = await deps.gateway.lookup({ attemptId: attempt.id, providerReference: null });
    if (result.status === 'not_found' || result.status === 'not_settled') {
      await deps.db
        .transaction()
        .execute((trx) =>
          failAttempt(trx, deps, attempt.id, 'checkout_not_started', 'recovery', 'not_settled'),
        );
    } else {
      await lookupAndApply(deps, attempt.id);
    }
  }
  return stuck.length;
}

/** Grace ends 72 hours after the renewal attempt became uncertain: benefits freeze (R3, rule 7). */
export async function processGraceLimits(deps: BillingDeps, limit: number): Promise<number> {
  const now = deps.clock.now();
  const cutoff = new Date(now.getTime() - UNCERTAIN_PAYMENT_POLICY.graceMs);
  const expired = await deps.db
    .selectFrom('payment_attempts')
    .select(['id', 'retailer_id', 'invoice_id'])
    .where('status', '=', 'uncertain')
    .where('grace_applies', '=', true)
    .where('uncertain_since', '<=', cutoff)
    .limit(limit)
    .execute();
  let frozen = 0;
  for (const attempt of expired) {
    await deps.db.transaction().execute(async (trx) => {
      const sub = await lockSubscription(trx, attempt.retailer_id);
      if (!sub || sub.status !== 'renewal_pending_confirmation') return;
      const current = await trx
        .selectFrom('payment_attempts')
        .select('status')
        .where('id', '=', attempt.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (current.status !== 'uncertain') return;
      await trx
        .updateTable('subscriptions')
        .set({
          status: 'frozen',
          frozen_at: now,
          freeze_reason: 'confirmation_grace_expired',
          updated_at: now,
        })
        .where('id', '=', sub.id)
        .execute();
      await bumpVersion(trx, sub.id, now);
      await audit(trx, now, 'billing.frozen', sub.retailer_id, null, {
        reason: 'confirmation_grace_expired',
        attemptId: attempt.id,
      });
      await notify(trx, now, sub.retailer_id, 'frozen_at_grace_limit', {});
      frozen += 1;
    });
  }
  return frozen;
}

/** A reconciliation case past its target pages the billing alert owner once (R3, rule 25). */
export async function processOverdueCases(deps: BillingDeps, limit: number): Promise<number> {
  const now = deps.clock.now();
  const overdue = await deps.db
    .updateTable('reconciliation_cases')
    .set({ overdue_alerted_at: now })
    .where('id', 'in', (eb) =>
      eb
        .selectFrom('reconciliation_cases')
        .select('id')
        .where('status', '<>', 'resolved')
        .where('due_at', '<=', now)
        .where('overdue_alerted_at', 'is', null)
        .limit(limit),
    )
    .returning(['id', 'retailer_id'])
    .execute();
  for (const row of overdue) {
    await deps.db.transaction().execute(async (trx) => {
      await enqueue(trx, 'alert.billing', { kind: 'reconciliation_overdue', caseId: row.id });
      await audit(trx, now, 'billing.reconciliation_overdue', row.retailer_id, null, { caseId: row.id });
    });
  }
  return overdue.length;
}

/** Reminders 3, 7 or 14 days ahead, once per paid-through date (an extension reschedules them). */
export async function sendRenewalReminders(deps: BillingDeps, limit: number): Promise<number> {
  const now = deps.clock.now();
  const subs = await deps.db
    .selectFrom('subscriptions')
    .select(['id', 'retailer_id', 'term_months', 'paid_through'])
    .where('status', '=', 'active')
    .where('cancel_at_period_end', '=', false)
    .where('paid_through', '>', now)
    .where('paid_through', '<=', new Date(now.getTime() + reminderLeadMs(12)))
    .limit(limit * 4)
    .execute();
  let sent = 0;
  for (const sub of subs) {
    if (
      !sub.paid_through ||
      sub.paid_through.getTime() - reminderLeadMs(termOf(sub.term_months)) > now.getTime()
    )
      continue;
    await deps.db.transaction().execute(async (trx) => {
      const locked = await lockSubscription(trx, sub.retailer_id);
      if (!locked?.paid_through || locked.paid_through.getTime() !== sub.paid_through?.getTime()) return;
      const inserted = await trx
        .insertInto('renewal_reminders')
        .values({ subscription_id: sub.id, paid_through: locked.paid_through, sent_at: now })
        .onConflict((conflict) => conflict.columns(['subscription_id', 'paid_through']).doNothing())
        .returning('subscription_id')
        .executeTakeFirst();
      if (!inserted) return;
      await notify(trx, now, sub.retailer_id, 'renewal_reminder', {
        renewsAt: locked.paid_through.toISOString(),
        totalMinor: await renewalTotal(trx, locked),
        mode: locked.renewal_mode,
      });
      sent += 1;
    });
  }
  return sent;
}

/** Manual renewals: the invoice is issued ahead of the deadline so the retailer can pay on time. */
export async function issueManualRenewalInvoices(deps: BillingDeps, limit: number): Promise<number> {
  const now = deps.clock.now();
  const { rows } = await sql<{
    retailer_id: string;
    term_months: number;
    paid_through: Date;
    renewal_mode: string;
  }>`
    SELECT s.retailer_id, s.term_months, s.paid_through, s.renewal_mode
    FROM subscriptions s
    WHERE s.status = 'active' AND NOT s.cancel_at_period_end AND s.paid_through > ${now}
      AND s.paid_through <= ${new Date(now.getTime() + manualInvoiceLeadMs(12))}
      AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.subscription_id = s.id AND i.kind = 'renewal'
                      AND i.renewal_for = s.paid_through AND i.status <> 'void')
    LIMIT ${limit}`.execute(deps.db);
  let issued = 0;
  for (const row of rows) {
    const manual = row.renewal_mode === 'manual' || !automaticOffered(deps);
    if (!manual || row.paid_through.getTime() - manualInvoiceLeadMs(termOf(row.term_months)) > now.getTime())
      continue;
    await deps.db.transaction().execute(async (trx) => {
      const sub = await lockSubscription(trx, row.retailer_id);
      if (
        !sub?.paid_through ||
        sub.paid_through.getTime() !== row.paid_through.getTime() ||
        sub.cancel_at_period_end
      )
        return;
      const existing = await trx
        .selectFrom('invoices')
        .select('id')
        .where('subscription_id', '=', sub.id)
        .where('kind', '=', 'renewal')
        .where('renewal_for', '=', sub.paid_through)
        .where('status', '<>', 'void')
        .executeTakeFirst();
      if (existing) return;
      await issueRenewalInvoice(trx, deps, sub);
      issued += 1;
    });
  }
  return issued;
}

export async function expireChangeInvoices(deps: BillingDeps, limit: number): Promise<number> {
  const now = deps.clock.now();
  const cutoff = new Date(now.getTime() - deps.settings.changeInvoiceTtlMs);
  const stale = await deps.db
    .selectFrom('invoices')
    .select(['id', 'retailer_id'])
    .where('status', '=', 'open')
    .where('kind', 'in', ['addon', 'extension', 'upgrade'])
    .where('created_at', '<=', cutoff)
    .limit(limit)
    .execute();
  let expired = 0;
  for (const invoice of stale) {
    await deps.db.transaction().execute(async (trx) => {
      await lockSubscription(trx, invoice.retailer_id);
      const open = await trx
        .selectFrom('payment_attempts')
        .select('id')
        .where('invoice_id', '=', invoice.id)
        .where('status', 'in', ['created', 'pending', 'uncertain'])
        .executeTakeFirst();
      if (!open && (await voidInvoice(trx, now, invoice.id, 'expired'))) expired += 1;
    });
  }
  await deps.db
    .updateTable('quotes')
    .set({ status: 'expired' })
    .where('status', '=', 'open')
    .where('expires_at', '<=', now)
    .execute();
  return expired;
}
