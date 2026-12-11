import { UNCERTAIN_PAYMENT_POLICY, addBusinessDays, nextLookupAt } from '@tornaki/domain';
import {
  BillingError,
  audit,
  conflict,
  enqueue,
  lockSubscription,
  notFound,
  type BillingDeps,
  type Trx,
} from './context.js';
import { lockInvoice } from './invoices.js';
import { failAttempt, markUncertain, settleAttempt, type AttemptRow } from './settlement.js';

const OPEN = ['created', 'pending', 'uncertain'] as const;

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string })?.code === '23505';
}

export interface CheckoutStart {
  attemptId: string;
  status: 'pending' | 'succeeded';
  redirectUrl: string | null;
}

/**
 * Pay an open invoice through hosted checkout (also "Pay now"). At most one open attempt per
 * invoice (database guard): while an attempt is pending the same checkout is returned; while it
 * is uncertain, nothing new may start (business flow revision R3, rules 12, 13 and 16). A zero
 * total settles at once without contacting the gateway.
 */
export async function payInvoice(
  deps: BillingDeps,
  input: { actorUserId: string; retailerId: string; invoiceId: string; guard?: (trx: Trx) => Promise<void> },
): Promise<CheckoutStart> {
  const now = deps.clock.now();
  const prepared = await deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const sub = await lockSubscription(trx, input.retailerId);
    const invoice = await lockInvoice(trx, input.invoiceId);
    if (!sub || !invoice || invoice.retailer_id !== input.retailerId) {
      throw notFound('invoice_not_found', 'No such invoice for this retailer');
    }
    if (invoice.status !== 'open') throw conflict('invoice_not_open', 'This invoice is not open for payment');
    const open = await trx
      .selectFrom('payment_attempts')
      .selectAll()
      .where('invoice_id', '=', invoice.id)
      .where('status', 'in', [...OPEN])
      .executeTakeFirst();
    if (open) {
      if (open.status === 'pending' && open.redirect_url) {
        return { kind: 'existing' as const, attempt: open };
      }
      throw conflict(
        'payment_confirmation_pending',
        'A payment for this invoice is awaiting confirmation. Do not pay again.',
      );
    }
    const purpose =
      invoice.kind === 'renewal'
        ? ('pay_now' as const)
        : (invoice.kind as 'initial' | 'addon' | 'extension' | 'upgrade');
    const needsMethod = sub.renewal_mode === 'automatic' && sub.payment_method_id === null;
    let attempt: AttemptRow;
    try {
      attempt = await trx
        .insertInto('payment_attempts')
        .values({
          retailer_id: input.retailerId,
          invoice_id: invoice.id,
          channel: invoice.total_minor === 0 ? 'zero_amount' : 'hosted_checkout',
          purpose,
          status: 'created',
          amount_minor: invoice.total_minor,
          currency: invoice.currency,
          provider: invoice.total_minor === 0 ? 'platform' : deps.gateway.provider,
          store_method: needsMethod && deps.gateway.supportsStoredMethodRenewal,
          created_by: input.actorUserId,
          created_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('payment_confirmation_pending', 'A payment for this invoice is already in progress.');
      }
      throw error;
    }
    await audit(trx, now, 'billing.payment_started', input.retailerId, input.actorUserId, {
      attemptId: attempt.id,
      invoiceId: invoice.id,
      channel: attempt.channel,
    });
    if (invoice.total_minor === 0) {
      await settleAttempt(trx, deps, attempt.id, { capturedAt: now }, 'zero_amount');
      return { kind: 'settled' as const, attempt };
    }
    return { kind: 'new' as const, attempt, reference: invoice.reference };
  });

  if (prepared.kind === 'existing') {
    return { attemptId: prepared.attempt.id, status: 'pending', redirectUrl: prepared.attempt.redirect_url };
  }
  if (prepared.kind === 'settled')
    return { attemptId: prepared.attempt.id, status: 'succeeded', redirectUrl: null };

  const attempt = prepared.attempt;
  const session = await deps.gateway.createHostedCheckout({
    attemptId: attempt.id,
    invoiceReference: prepared.reference,
    amountMinor: attempt.amount_minor,
    currency: attempt.currency,
    storeMethod: attempt.store_method,
    returnUrl: deps.settings.returnUrl(input.retailerId, input.invoiceId),
  });
  if (session.status !== 'created') {
    await deps.db
      .transaction()
      .execute((trx) => failAttempt(trx, deps, attempt.id, 'gateway_unavailable', 'checkout', 'not_settled'));
    throw new BillingError('payment_unavailable', 503, 'Payments are not available right now');
  }
  await deps.db
    .updateTable('payment_attempts')
    .set({
      status: 'pending',
      provider_reference: session.providerReference,
      redirect_url: session.redirectUrl,
      next_lookup_at: nextLookupAt(attempt.created_at, 0),
    })
    .where('id', '=', attempt.id)
    .where('status', '=', 'created')
    .execute();
  return { attemptId: attempt.id, status: 'pending', redirectUrl: session.redirectUrl };
}

/**
 * The browser came back from hosted checkout. A redirect proves nothing (docs/product/billing.md):
 * the attempt becomes uncertain, blocking another payment, and the provider is asked at once.
 */
export async function checkoutReturned(
  deps: BillingDeps,
  input: { retailerId: string; invoiceId: string },
): Promise<{ status: string }> {
  const attempt = await deps.db
    .selectFrom('payment_attempts')
    .selectAll()
    .where('retailer_id', '=', input.retailerId)
    .where('invoice_id', '=', input.invoiceId)
    .orderBy('created_at', 'desc')
    .executeTakeFirst();
  if (!attempt) throw notFound('payment_not_found', 'No payment for this invoice');
  if (attempt.status === 'pending' && attempt.channel === 'hosted_checkout') {
    await deps.db.transaction().execute((trx) => markUncertain(trx, deps, attempt.id, 'checkout_return'));
  }
  if (['pending', 'uncertain'].includes(attempt.status) || attempt.status === 'created') {
    await lookupAndApply(deps, attempt.id);
  }
  const current = await deps.db
    .selectFrom('payment_attempts')
    .select('status')
    .where('id', '=', attempt.id)
    .executeTakeFirstOrThrow();
  return { status: current.status };
}

/** Charge a stored method for an attempt already recorded as 'created', then apply the outcome. */
export async function chargeStoredAttempt(deps: BillingDeps, attemptId: string): Promise<string> {
  const attempt = await deps.db
    .selectFrom('payment_attempts as a')
    .innerJoin('invoices as i', 'i.id', 'a.invoice_id')
    .innerJoin('subscriptions as s', 's.id', 'i.subscription_id')
    .leftJoin('payment_methods as m', 'm.id', 's.payment_method_id')
    .select([
      'a.id',
      'a.status',
      'a.amount_minor',
      'a.currency',
      'i.reference',
      'm.provider_token',
      'm.status as method_status',
    ])
    .where('a.id', '=', attemptId)
    .executeTakeFirstOrThrow();
  if (attempt.status !== 'created') return attempt.status;
  if (!attempt.provider_token || attempt.method_status !== 'active') {
    await deps.db
      .transaction()
      .execute((trx) => failAttempt(trx, deps, attemptId, 'no_payment_method', 'renewal'));
    return 'failed';
  }
  const outcome = await deps.gateway.chargeStoredMethod({
    attemptId,
    invoiceReference: attempt.reference,
    methodToken: attempt.provider_token,
    amountMinor: attempt.amount_minor,
    currency: attempt.currency,
  });
  return deps.db.transaction().execute(async (trx) => {
    if (outcome.providerReference) {
      await trx
        .updateTable('payment_attempts')
        .set({ provider_reference: outcome.providerReference })
        .where('id', '=', attemptId)
        .where('provider_reference', 'is', null)
        .execute();
    }
    if (outcome.status === 'succeeded') {
      await settleAttempt(trx, deps, attemptId, { capturedAt: outcome.capturedAt }, 'charge');
      return 'succeeded';
    }
    if (outcome.status === 'declined') {
      await failAttempt(trx, deps, attemptId, outcome.code, 'charge');
      return 'failed';
    }
    await markUncertain(trx, deps, attemptId, 'charge_timeout');
    return 'uncertain';
  });
}

/**
 * Ask the provider for the truth about an open attempt and apply it. Every lookup is recorded
 * for finance (R3, rule 21). Lookups follow the approved schedule (15 min, 1 h, 6 h, 24 h);
 * an attempt still unresolved 24 hours after it became uncertain is escalated to finance.
 */
export async function lookupAndApply(deps: BillingDeps, attemptId: string): Promise<string> {
  const attempt = await deps.db
    .selectFrom('payment_attempts')
    .selectAll()
    .where('id', '=', attemptId)
    .executeTakeFirst();
  if (!attempt || !OPEN.includes(attempt.status as (typeof OPEN)[number]))
    return attempt?.status ?? 'missing';
  const result = await deps.gateway.lookup({ attemptId, providerReference: attempt.provider_reference });
  const now = deps.clock.now();
  return deps.db.transaction().execute(async (trx) => {
    await trx
      .insertInto('payment_lookups')
      .values({
        retailer_id: attempt.retailer_id,
        attempt_id: attemptId,
        looked_up_at: now,
        outcome: result.status,
      })
      .execute();
    if (result.status === 'succeeded') {
      if (result.amountMinor !== attempt.amount_minor || result.currency !== attempt.currency) {
        await openCase(trx, deps, attempt, 'amount_mismatch');
        return 'amount_mismatch';
      }
      if (!attempt.provider_reference) {
        await trx
          .updateTable('payment_attempts')
          .set({ provider_reference: result.providerReference })
          .where('id', '=', attemptId)
          .execute();
      }
      await settleAttempt(
        trx,
        deps,
        attemptId,
        { capturedAt: result.capturedAt, methodToken: result.methodToken, methodLabel: result.methodLabel },
        'lookup',
      );
      return 'succeeded';
    }
    if (result.status === 'failed') {
      await failAttempt(trx, deps, attemptId, result.code, 'lookup');
      return 'failed';
    }
    if (result.status === 'not_settled') {
      await failAttempt(
        trx,
        deps,
        attemptId,
        'not_settled',
        'lookup',
        attempt.channel === 'hosted_checkout' ? 'not_settled' : 'failed',
      );
      return 'not_settled';
    }
    await scheduleNextLookup(trx, deps, attemptId);
    return 'unresolved';
  });
}

/** Advance the lookup schedule; escalate to finance once the 24-hour mark has passed. */
export async function scheduleNextLookup(trx: Trx, deps: BillingDeps, attemptId: string): Promise<void> {
  const now = deps.clock.now();
  const attempt = await trx
    .selectFrom('payment_attempts')
    .selectAll()
    .where('id', '=', attemptId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (!OPEN.includes(attempt.status as (typeof OPEN)[number])) return;
  const base = attempt.uncertain_since ?? attempt.created_at;
  let done = attempt.lookup_count + 1;
  let next = nextLookupAt(base, done);
  // A late worker never schedules a lookup in the past twice in a row.
  while (next && next.getTime() <= now.getTime()) {
    done += 1;
    next = nextLookupAt(base, done);
  }
  await trx
    .updateTable('payment_attempts')
    .set({ lookup_count: done, next_lookup_at: next })
    .where('id', '=', attemptId)
    .execute();
  if (
    now.getTime() - base.getTime() >= UNCERTAIN_PAYMENT_POLICY.escalateAfterMs &&
    attempt.escalated_at === null
  ) {
    await openCase(trx, deps, attempt, 'uncertain_payment');
  }
}

/**
 * Open a finance reconciliation case (R3, rules 5, 6 and 21). Target: two business days.
 */
export async function openCase(
  trx: Trx,
  deps: BillingDeps,
  attempt: AttemptRow,
  reason: 'uncertain_payment' | 'amount_mismatch',
): Promise<void> {
  const now = deps.clock.now();
  const created = await trx
    .insertInto('reconciliation_cases')
    .values({
      retailer_id: attempt.retailer_id,
      attempt_id: attempt.id,
      invoice_id: attempt.invoice_id,
      reason,
      status: 'open',
      opened_at: now,
      due_at: addBusinessDays(now, UNCERTAIN_PAYMENT_POLICY.financeTargetBusinessDays),
    })
    .onConflict((conflict) => conflict.column('attempt_id').doNothing())
    .returning('id')
    .executeTakeFirst();
  await trx.updateTable('payment_attempts').set({ escalated_at: now }).where('id', '=', attempt.id).execute();
  if (created) {
    await audit(trx, now, 'billing.reconciliation_opened', attempt.retailer_id, null, {
      caseId: created.id,
      attemptId: attempt.id,
      reason,
    });
    await enqueue(trx, 'alert.billing', { kind: 'reconciliation_opened', caseId: created.id, reason });
  }
}
