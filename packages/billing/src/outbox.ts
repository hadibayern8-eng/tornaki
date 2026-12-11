import { sql } from 'kysely';
import type { EmailSender } from '@tornaki/platform';
import { type BillingDeps } from './context.js';
import type { AccountingSink, AlertSink, BillingNoticeSender } from './providers.js';
import { submitRefund } from './refunds.js';

export interface OutboxSinks {
  email: EmailSender;
  whatsapp: BillingNoticeSender;
  accounting: AccountingSink;
  alerts: AlertSink;
}

const MAX_ATTEMPTS = 8;

/**
 * Deliver committed outbox events (docs/architecture/overview.md, consistency boundaries). Each
 * event is claimed with SKIP LOCKED, delivered outside any transaction, and marked published.
 * Failures retry with backoff, then move to dead-letter state. A delivery never changes billing
 * state: it only reports it. Deliveries are idempotent per event and channel.
 */
export async function dispatchOutbox(deps: BillingDeps, sinks: OutboxSinks, limit = 25): Promise<number> {
  const now = deps.clock.now();
  const claimed = await deps.db.transaction().execute(async (trx) => {
    const { rows } = await sql<{
      id: string;
      event_id: string;
      topic: string;
      payload: Record<string, unknown>;
      attempts: number;
    }>`
      SELECT id, event_id, topic, payload, attempts FROM outbox
      WHERE published_at IS NULL AND dead_at IS NULL AND (next_attempt_at IS NULL OR next_attempt_at <= ${now})
        AND topic IN ('notification.retailer', 'accounting.post', 'alert.billing', 'payment.refund.submit')
      ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED`.execute(trx);
    for (const row of rows) {
      // Lease the row for a minute so another worker does not deliver it concurrently.
      await trx
        .updateTable('outbox')
        .set({ next_attempt_at: new Date(now.getTime() + 60_000), attempts: row.attempts + 1 })
        .where('id', '=', row.id)
        .execute();
    }
    return rows;
  });
  for (const row of claimed) {
    try {
      await deliver(deps, sinks, row.topic, row.event_id, row.payload);
      await deps.db
        .updateTable('outbox')
        .set({ published_at: deps.clock.now(), last_error: null })
        .where('id', '=', row.id)
        .execute();
    } catch (error) {
      const attempts = row.attempts + 1;
      const message = (error as Error).message.slice(0, 500);
      await deps.db
        .updateTable('outbox')
        .set(
          attempts >= MAX_ATTEMPTS
            ? { dead_at: deps.clock.now(), last_error: message }
            : {
                next_attempt_at: new Date(deps.clock.now().getTime() + 30_000 * 2 ** attempts),
                last_error: message,
              },
        )
        .where('id', '=', row.id)
        .execute();
      if (attempts >= MAX_ATTEMPTS) {
        await sinks.alerts.raise({
          kind: 'outbox_dead_letter',
          details: { topic: row.topic, eventId: row.event_id },
        });
      }
    }
  }
  return claimed.length;
}

async function deliver(
  deps: BillingDeps,
  sinks: OutboxSinks,
  topic: string,
  eventId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  switch (topic) {
    case 'accounting.post':
      return postAccounting(deps, sinks.accounting, String(payload.accountingEventId));
    case 'alert.billing':
      return sinks.alerts.raise({
        kind: String(payload.kind),
        details: Object.fromEntries(
          Object.entries(payload).map(([key, value]) => [
            key,
            typeof value === 'number' ? value : value === null ? null : String(value),
          ]),
        ),
      });
    case 'payment.refund.submit': {
      const status = await submitRefund(deps, String(payload.refundId));
      if (status === 'uncertain') throw new Error('refund outcome uncertain; retrying');
      return;
    }
    case 'notification.retailer':
      return deliverNotice(deps, sinks, eventId, String(payload.noticeId));
  }
}

async function postAccounting(deps: BillingDeps, sink: AccountingSink, id: string): Promise<void> {
  const event = await deps.db
    .selectFrom('accounting_events')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirst();
  if (!event || event.status === 'posted') return;
  const result = await sink.post({
    key: event.id,
    kind: event.kind,
    retailerId: event.retailer_id,
    amountMinor: event.amount_minor,
    currency: event.currency,
    payload: event.payload,
  });
  if (result.status !== 'posted') throw new Error('accounting sink unavailable');
  await deps.db
    .updateTable('accounting_events')
    .set({ status: 'posted', posted_at: deps.clock.now(), external_reference: result.externalReference })
    .where('id', '=', event.id)
    .where('status', '=', 'pending')
    .execute();
}

const SUBJECTS: Record<string, string> = {
  payment_confirmed: 'Tornaki: payment confirmed',
  payment_failed: 'Tornaki: payment failed, action needed',
  payment_pending_confirmation: 'Tornaki: payment confirmation pending, do not pay again',
  frozen_at_grace_limit: 'Tornaki: benefits frozen while payment is confirmed',
  frozen_manual_unpaid: 'Tornaki: renewal unpaid, benefits frozen',
  refund_issued: 'Tornaki: refund issued',
  refund_pending_approval: 'Tornaki: refund being reviewed',
  renewal_reminder: 'Tornaki: your subscription renews soon',
  shop_approved: 'Tornaki: shop approved',
  shop_rejected: 'Tornaki: shop verification decision',
  subscription_ended: 'Tornaki: subscription ended',
  compensation_granted: 'Tornaki: account credit added',
};

const TEXTS: Record<string, string> = {
  payment_pending_confirmation:
    'We are waiting for the payment provider to confirm your payment. Do not pay again: we will tell you as soon as it is confirmed.',
  payment_confirmed: 'Your payment is confirmed.',
  payment_failed:
    'Your payment did not go through. Open the Subscription page to pay or update your payment method.',
  frozen_at_grace_limit:
    'Your payment is still not confirmed after 72 hours, so plan benefits are frozen. Do not pay again; our finance team is resolving it.',
  frozen_manual_unpaid:
    'Your renewal was not paid by the deadline, so plan benefits are frozen. Use Pay now to restore them.',
  refund_issued: 'A refund has been issued.',
  refund_pending_approval: 'A refund for a rejected shop is being reviewed by our finance team.',
  renewal_reminder:
    'Your Tornaki subscription renews soon. Check the Subscription page for the date and total.',
  shop_approved: 'A shop passed verification.',
  shop_rejected: 'A shop verification decision is available on your dashboard.',
  subscription_ended: 'Your subscription has ended.',
  compensation_granted: 'Noncash account credit was added for days when benefits were unavailable.',
};

/** Email the billing contact; WhatsApp only for retailers who opted in (R3, rule 18). */
async function deliverNotice(
  deps: BillingDeps,
  sinks: OutboxSinks,
  eventId: string,
  noticeId: string,
): Promise<void> {
  const notice = await deps.db
    .selectFrom('retailer_notices as n')
    .innerJoin('retailers as r', 'r.id', 'n.retailer_id')
    .select(['n.kind', 'n.retailer_id', 'r.billing_email', 'r.whatsapp_billing_opt_in'])
    .where('n.id', '=', noticeId)
    .executeTakeFirst();
  if (!notice) return;
  const done = await deps.db
    .selectFrom('notification_deliveries')
    .select('channel')
    .where('outbox_event_id', '=', eventId)
    .execute();
  const has = (channel: string) => done.some((row) => row.channel === channel);
  const now = deps.clock.now();
  const text = TEXTS[notice.kind] ?? 'There is an update on your Tornaki account.';
  if (!has('email')) {
    if (notice.billing_email) {
      await sinks.email.send({
        to: notice.billing_email,
        subject: SUBJECTS[notice.kind] ?? 'Tornaki update',
        text,
      });
    }
    await deps.db
      .insertInto('notification_deliveries')
      .values({
        outbox_event_id: eventId,
        channel: 'email',
        status: notice.billing_email ? 'sent' : 'skipped',
        detail: notice.billing_email ? null : 'no_billing_contact',
        delivered_at: now,
      })
      .onConflict((conflict) => conflict.columns(['outbox_event_id', 'channel']).doNothing())
      .execute();
  }
  if (!has('whatsapp')) {
    const result = notice.whatsapp_billing_opt_in
      ? await sinks.whatsapp.send({ retailerId: notice.retailer_id, kind: notice.kind, text })
      : 'not_opted_in';
    await deps.db
      .insertInto('notification_deliveries')
      .values({
        outbox_event_id: eventId,
        channel: 'whatsapp',
        status: result === 'sent' ? 'sent' : 'skipped',
        detail: result === 'sent' ? null : result === 'unavailable' ? 'not_configured' : 'not_opted_in',
        delivered_at: now,
      })
      .onConflict((conflict) => conflict.columns(['outbox_event_id', 'channel']).doNothing())
      .execute();
  }
}
