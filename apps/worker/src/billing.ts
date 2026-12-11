import {
  DEFAULT_SETTINGS,
  DisabledAccountingSink,
  DisabledBillingNoticeSender,
  DisabledPaymentGateway,
  FakeAccountingSink,
  FakeBillingNoticeSender,
  FakePaymentGateway,
  LogAlertSink,
  dispatchOutbox,
  processWebhookEvents,
  runBillingCycle,
  unprocessedEventAge,
  type BillingDeps,
  type OutboxSinks,
} from '@tornaki/billing';
import type { Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import { DisabledEmailSender, LocalFileMailbox, type Clock } from '@tornaki/platform';
import type { WorkerConfig } from './config.js';

/** Stored callbacks older than this raise an alert (business flow: unprocessed payment webhooks). */
const STALE_EVENT_MS = 10 * 60 * 1000;

export function billingDeps(db: Kysely<Database>, clock: Clock, config: WorkerConfig): BillingDeps {
  return {
    db,
    clock,
    gateway:
      config.PAYMENT_GATEWAY_MODE === 'fake'
        ? new FakePaymentGateway(
            config.LOCAL_GATEWAY_DIR,
            clock,
            config.APP_ENV,
            config.PAYMENT_WEBHOOK_SECRET ?? '',
          )
        : new DisabledPaymentGateway(),
    settings: { ...DEFAULT_SETTINGS, autoRenewalEnabled: config.AUTO_RENEWAL === 'enabled' },
  };
}

export function outboxSinks(clock: Clock, config: WorkerConfig): OutboxSinks {
  return {
    email:
      config.EMAIL_MODE === 'local'
        ? new LocalFileMailbox(config.LOCAL_MAILBOX_DIR, clock, config.APP_ENV)
        : new DisabledEmailSender(),
    whatsapp:
      config.WHATSAPP_NOTICE_MODE === 'fake'
        ? new FakeBillingNoticeSender(config.LOCAL_NOTICE_DIR, config.APP_ENV)
        : new DisabledBillingNoticeSender(),
    accounting:
      config.ACCOUNTING_MODE === 'fake'
        ? new FakeAccountingSink(config.LOCAL_ACCOUNTING_DIR, config.APP_ENV)
        : new DisabledAccountingSink(),
    alerts: new LogAlertSink(),
  };
}

/**
 * One pass of the billing worker: process stored callbacks first (provider truth arrives there),
 * then the schedule, then deliver what those steps committed to the outbox.
 */
export async function billingPass(deps: BillingDeps, sinks: OutboxSinks) {
  const events = await processWebhookEvents(deps);
  const cycle = await runBillingCycle(deps);
  const delivered = await dispatchOutbox(deps, sinks);
  const staleMs = await unprocessedEventAge(deps);
  if (staleMs !== null && staleMs > STALE_EVENT_MS) {
    await sinks.alerts.raise({ kind: 'payment_webhooks_unprocessed', details: { oldestAgeMs: staleMs } });
  }
  return { events, ...cycle, delivered };
}
