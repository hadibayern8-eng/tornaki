import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { audit, enqueue, type BillingDeps } from './context.js';
import { lookupAndApply } from './payments.js';
import { completeRefund } from './refunds.js';
import { settleAttempt } from './settlement.js';
import { addBusinessDays, UNCERTAIN_PAYMENT_POLICY } from '@tornaki/domain';

/**
 * Receive a provider callback (docs/product/billing.md, "Receipt of a callback"): verify the
 * signature over the raw body, store the raw-body digest and the event once under
 * (provider, provider_event_id), acknowledge, and leave processing to the worker. Nothing is
 * applied here; a redelivery is acknowledged and not stored again.
 */
export async function receiveWebhook(
  deps: BillingDeps,
  rawBody: Buffer,
  headers: Record<string, string | undefined>,
): Promise<{ accepted: boolean; duplicate: boolean }> {
  const now = deps.clock.now();
  const event = deps.gateway.verifyWebhook(rawBody, headers, now);
  if (!event) return { accepted: false, duplicate: false };
  const stored = await deps.db
    .insertInto('payment_events')
    .values({
      provider: deps.gateway.provider,
      provider_event_id: event.eventId,
      raw_digest: createHash('sha256').update(rawBody).digest('hex'),
      event_type: event.type,
      provider_reference: event.providerReference,
      order_reference: event.orderReference ?? null,
      amount_minor: event.amountMinor ?? null,
      currency: event.currency ?? null,
      occurred_at: event.occurredAt ?? null,
      received_at: now,
    })
    .onConflict((conflict) => conflict.columns(['provider', 'provider_event_id']).doNothing())
    .returning('id')
    .executeTakeFirst();
  return { accepted: true, duplicate: stored === undefined };
}

/**
 * Worker: process stored events. Every terminal claim in an event is checked against the
 * provider's current state by lookup before anything is applied, so duplicate, late and
 * out-of-order events (a failure after a success, a refund before its capture) reconcile to
 * the provider's truth and apply at most once.
 */
export async function processWebhookEvents(deps: BillingDeps, limit = 20): Promise<number> {
  const events = await deps.db
    .selectFrom('payment_events')
    .selectAll()
    .where('processed_at', 'is', null)
    .orderBy('received_at')
    .limit(limit)
    .execute();
  for (const event of events) {
    let outcome: string;
    try {
      outcome = await processOne(deps, event);
    } catch (error) {
      await deps.db
        .updateTable('payment_events')
        .set((eb) => ({ attempts: eb('attempts', '+', 1) }))
        .where('id', '=', event.id)
        .execute();
      console.error(
        JSON.stringify({ event: 'payment_event_failed', eventId: event.id, error: (error as Error).message }),
      );
      continue;
    }
    await deps.db
      .updateTable('payment_events')
      .set({ processed_at: deps.clock.now(), outcome })
      .where('id', '=', event.id)
      .where('processed_at', 'is', null)
      .execute();
  }
  return events.length;
}

type EventRow = {
  id: string;
  provider: string;
  event_type: string;
  provider_reference: string | null;
  order_reference: string | null;
  amount_minor: number | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The attempt an event belongs to: by the provider's reference, or else by the order reference
 * the provider echoes back (the attempt ID). A charge that timed out never returned its provider
 * reference, so only the order reference can match its callback.
 */
async function attemptFor(deps: BillingDeps, event: EventRow) {
  if (event.provider_reference) {
    const byReference = await deps.db
      .selectFrom('payment_attempts')
      .selectAll()
      .where('provider', '=', event.provider)
      .where('provider_reference', '=', event.provider_reference)
      .executeTakeFirst();
    if (byReference) return byReference;
  }
  if (!event.order_reference || !UUID.test(event.order_reference)) return undefined;
  const byOrder = await deps.db
    .selectFrom('payment_attempts')
    .selectAll()
    .where('id', '=', event.order_reference)
    .where('provider', '=', event.provider)
    .executeTakeFirst();
  if (!byOrder) return undefined;
  if (byOrder.provider_reference === null && event.provider_reference) {
    await deps.db
      .updateTable('payment_attempts')
      .set({ provider_reference: event.provider_reference })
      .where('id', '=', byOrder.id)
      .where('provider_reference', 'is', null)
      .execute();
    return { ...byOrder, provider_reference: event.provider_reference };
  }
  // A known provider reference that differs from the event's is not the same charge.
  return byOrder.provider_reference === event.provider_reference ? byOrder : undefined;
}

async function processOne(deps: BillingDeps, event: EventRow): Promise<string> {
  const attempt = await attemptFor(deps, event);
  if (!attempt) return unmatched(deps, event);

  if (event.event_type === 'refund.succeeded' || event.event_type === 'refund.failed') {
    // A refund event may arrive before its capture is known here: settle the capture first.
    if (['created', 'pending', 'uncertain'].includes(attempt.status)) await lookupAndApply(deps, attempt.id);
    const refund = await deps.db
      .selectFrom('refunds')
      .select(['id', 'status'])
      .where('attempt_id', '=', attempt.id)
      .where('status', 'in', ['submitted', 'uncertain'])
      .executeTakeFirst();
    if (!refund) return unmatched(deps, event, 'refund_unknown');
    if (event.event_type === 'refund.succeeded') {
      await deps.db.transaction().execute((trx) => completeRefund(trx, deps, refund.id, null));
      return 'refund_applied';
    }
    await enqueue2(deps, refund.id);
    return 'refund_resubmitted';
  }

  if (['created', 'pending', 'uncertain'].includes(attempt.status)) {
    const result = await lookupAndApply(deps, attempt.id);
    return `looked_up_${result}`;
  }
  if (attempt.status === 'succeeded') return 'already_applied';

  // The attempt was resolved as failed or not settled, yet the provider reports a capture: ask
  // the provider; if money moved, apply it once (or refund it as a duplicate).
  if (event.event_type === 'payment.succeeded') {
    const truth = await deps.gateway.lookup({
      attemptId: attempt.id,
      providerReference: attempt.provider_reference,
    });
    if (truth.status === 'succeeded') {
      const result = await deps.db
        .transaction()
        .execute((trx) =>
          settleAttempt(trx, deps, attempt.id, { capturedAt: truth.capturedAt }, 'late_callback'),
        );
      return `late_capture_${result}`;
    }
  }
  return 'stale_event';
}

async function enqueue2(deps: BillingDeps, refundId: string): Promise<void> {
  await deps.db.transaction().execute((trx) => enqueue(trx, 'payment.refund.submit', { refundId }));
}

async function unmatched(deps: BillingDeps, event: EventRow, outcome = 'unmatched'): Promise<string> {
  const now = deps.clock.now();
  await deps.db.transaction().execute(async (trx) => {
    const created = await trx
      .insertInto('reconciliation_cases')
      .values({
        payment_event_id: event.id,
        reason: 'unmatched_event',
        status: 'open',
        opened_at: now,
        due_at: addBusinessDays(now, UNCERTAIN_PAYMENT_POLICY.financeTargetBusinessDays),
      })
      .onConflict((conflict) => conflict.column('payment_event_id').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (created) {
      await audit(trx, now, 'billing.reconciliation_opened', null, null, {
        caseId: created.id,
        reason: 'unmatched_event',
      });
      await enqueue(trx, 'alert.billing', { kind: 'unmatched_payment_event', caseId: created.id });
    }
  });
  return outcome;
}

/** Alert when stored callbacks stay unprocessed (business flow, Production monitoring). */
export async function unprocessedEventAge(deps: BillingDeps): Promise<number | null> {
  const { rows } = await sql<{ oldest: Date | null }>`
    SELECT min(received_at) AS oldest FROM payment_events WHERE processed_at IS NULL`.execute(deps.db);
  const oldest = rows[0]?.oldest;
  return oldest ? deps.clock.now().getTime() - oldest.getTime() : null;
}
