import { mkdirSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ConfigError, fakesAllowed, type AppEnv } from '@tornaki/platform';

/**
 * Accounting sink port (Odoo is the candidate; business flow: "Odoo owns posted tax invoices,
 * credit notes and accounting entries"). The platform posts one event per settled invoice or
 * refund, keyed by the accounting event ID, so a redelivery never posts twice.
 */
export interface AccountingEntry {
  key: string;
  kind: 'invoice_settled' | 'refund_settled' | 'credit_issued';
  retailerId: string;
  amountMinor: number;
  currency: string;
  payload: unknown;
}

export interface AccountingSink {
  readonly mode: 'fake' | 'disabled';
  post(
    entry: AccountingEntry,
  ): Promise<{ status: 'posted'; externalReference: string } | { status: 'unavailable' }>;
}

/** Local Odoo stand-in: one JSON file per key. A second post of a key returns the first result. */
export class FakeAccountingSink implements AccountingSink {
  readonly mode = 'fake' as const;
  readonly #dir: string;

  constructor(directory: string, appEnv: AppEnv) {
    if (!fakesAllowed(appEnv)) throw new ConfigError(`FakeAccountingSink cannot run when APP_ENV=${appEnv}`);
    this.#dir = resolve(directory);
    mkdirSync(this.#dir, { recursive: true });
  }

  async post(entry: AccountingEntry): Promise<{ status: 'posted'; externalReference: string }> {
    if (!/^[0-9a-f-]{36}$/.test(entry.key)) throw new Error('Invalid accounting key');
    const path = join(this.#dir, `${entry.key}.json`);
    const externalReference = `fake-odoo-${entry.key.slice(0, 8)}`;
    if (!existsSync(path)) writeFileSync(path, JSON.stringify({ ...entry, externalReference }, null, 2));
    return { status: 'posted', externalReference };
  }

  /** Every posted key, for tests: proves an event was posted exactly once. */
  postedKeys(): string[] {
    return readdirSync(this.#dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -5));
  }
}

export class DisabledAccountingSink implements AccountingSink {
  readonly mode = 'disabled' as const;
  async post(): Promise<{ status: 'unavailable' }> {
    return { status: 'unavailable' };
  }
}

/**
 * WhatsApp billing notices, only for retailers who opted in and where permitted (business flow
 * revision R3, rule 18). No real WhatsApp message is ever sent from local code: the fake writes
 * the notice to a local folder; disabled records the channel as skipped.
 */
export interface BillingNoticeSender {
  readonly mode: 'fake' | 'disabled';
  send(notice: { retailerId: string; kind: string; text: string }): Promise<'sent' | 'unavailable'>;
}

export class FakeBillingNoticeSender implements BillingNoticeSender {
  readonly mode = 'fake' as const;
  readonly #dir: string;
  #sequence = 0;
  constructor(directory: string, appEnv: AppEnv) {
    if (!fakesAllowed(appEnv))
      throw new ConfigError(`FakeBillingNoticeSender cannot run when APP_ENV=${appEnv}`);
    this.#dir = resolve(directory);
    mkdirSync(this.#dir, { recursive: true });
  }
  async send(notice: { retailerId: string; kind: string; text: string }): Promise<'sent'> {
    this.#sequence += 1;
    writeFileSync(join(this.#dir, `${Date.now()}-${this.#sequence}.json`), JSON.stringify(notice));
    return 'sent';
  }
}

export class DisabledBillingNoticeSender implements BillingNoticeSender {
  readonly mode = 'disabled' as const;
  async send(): Promise<'unavailable'> {
    return 'unavailable';
  }
}

/**
 * Billing alerts for the billing alert owner (stuck renewals, overdue reconciliation, failing
 * webhooks). Launch routes them through the structured log to Grafana; the paging route is
 * configured in phase 07.
 */
export interface AlertSink {
  raise(alert: { kind: string; details: Record<string, string | number | null> }): Promise<void>;
}

export class LogAlertSink implements AlertSink {
  readonly raised: { kind: string; details: Record<string, string | number | null> }[] = [];
  async raise(alert: { kind: string; details: Record<string, string | number | null> }): Promise<void> {
    this.raised.push(alert);
    console.warn(JSON.stringify({ event: 'billing_alert', owner: 'billing_alert_owner', ...alert }));
  }
}
