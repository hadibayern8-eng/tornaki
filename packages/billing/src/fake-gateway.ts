import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ConfigError, fakesAllowed, type AppEnv, type Clock } from '@tornaki/platform';
import type {
  ChargeOutcome,
  CheckoutOutcome,
  LookupResult,
  PaymentGateway,
  RefundOutcome,
  WebhookEvent,
  WebhookEventType,
} from './gateway.js';

/**
 * Local synthetic payment gateway (local and test only). Deterministic fixtures for every
 * failure mode named in docs/architecture/integrations.md: success, decline, timeout before the
 * provider acts, timeout after it acts, duplicate and out-of-order callbacks, and provider
 * errors on lookup. State lives in a local folder so the API process (hosted checkout), the
 * worker (renewals, lookups, refunds) and tests see the same synthetic charges. No network,
 * no card data: references and method tokens are random synthetic strings.
 */

export type ChargeScenario = 'succeed' | 'decline' | 'timeout_before' | 'timeout_after' | 'throw_after';
/** Hosted-checkout creation scenarios (review finding 5). */
export type CheckoutScenario = 'create' | 'reject' | 'unavailable' | 'timeout_after_create' | 'throw';
export type RefundScenario = 'succeed' | 'fail' | 'timeout';
export type LookupScenario = 'normal' | 'error';

interface StoredCharge {
  reference: string;
  attemptId: string;
  invoiceReference: string;
  amountMinor: number;
  currency: string;
  kind: 'hosted' | 'stored_method';
  status: 'open' | 'captured' | 'declined' | 'expired';
  createdAt: string;
  capturedAt?: string;
  storeMethod: boolean;
  returnUrl?: string;
  methodToken?: string;
  refunds: { refundId: string; reference: string; amountMinor: number; status: 'succeeded' | 'failed' }[];
}

export const FAKE_WEBHOOK_SIGNATURE_HEADER = 'x-fake-gateway-signature';
const SIGNATURE_TOLERANCE_SECONDS = 300;
/** A hosted page left open longer than this has expired: the money never moved. */
const CHECKOUT_TTL_MS = 30 * 60 * 1000;

export class FakePaymentGateway implements PaymentGateway {
  readonly provider = 'fake';
  readonly mode = 'fake' as const;
  readonly supportsStoredMethodRenewal = true;
  readonly #dir: string;
  readonly #charges: string;
  readonly #byAttempt: string;
  readonly #chargeQueue: ChargeScenario[] = [];
  readonly #refundQueue: RefundScenario[] = [];
  readonly #lookupQueue: LookupScenario[] = [];
  readonly #checkoutQueue: CheckoutScenario[] = [];
  /** Counts provider-side actions, so tests can prove no second charge happened. */
  readonly calls = { charge: 0, checkout: 0, lookup: 0, refund: 0 };

  constructor(
    directory: string,
    private readonly clock: Clock,
    appEnv: AppEnv,
    private readonly webhookSecret: string,
    private readonly hostedPageBaseUrl = 'http://127.0.0.1:3000/v1/fake-gateway/checkout',
  ) {
    if (!fakesAllowed(appEnv)) throw new ConfigError(`FakePaymentGateway cannot run when APP_ENV=${appEnv}`);
    this.#dir = resolve(directory);
    this.#charges = join(this.#dir, 'charges');
    this.#byAttempt = join(this.#dir, 'attempts');
    mkdirSync(this.#charges, { recursive: true });
    mkdirSync(this.#byAttempt, { recursive: true });
  }

  /** Script the next merchant-initiated charges (FIFO). Default: succeed. */
  queueCharges(...scenarios: ChargeScenario[]): void {
    this.#chargeQueue.push(...scenarios);
  }

  queueRefunds(...scenarios: RefundScenario[]): void {
    this.#refundQueue.push(...scenarios);
  }

  queueLookups(...scenarios: LookupScenario[]): void {
    this.#lookupQueue.push(...scenarios);
  }

  /** Script the next hosted-checkout creations (FIFO). Default: create. */
  queueCheckouts(...scenarios: CheckoutScenario[]): void {
    this.#checkoutQueue.push(...scenarios);
  }

  async createHostedCheckout(input: {
    attemptId: string;
    invoiceReference: string;
    amountMinor: number;
    currency: string;
    storeMethod: boolean;
    returnUrl: string;
  }): Promise<CheckoutOutcome> {
    // Idempotent per attempt: the same attempt always gets the same session.
    const existing = this.#forAttempt(input.attemptId);
    if (existing) {
      return {
        status: 'created',
        providerReference: existing.reference,
        redirectUrl: this.#pageUrl(existing.reference),
      };
    }
    const scenario = this.#checkoutQueue.shift() ?? 'create';
    if (scenario === 'reject') return { status: 'rejected', code: 'fake_rejected' };
    if (scenario === 'unavailable') return { status: 'unavailable' };
    this.calls.checkout += 1;
    const charge: StoredCharge = {
      reference: `fake_cs_${randomUUID().replaceAll('-', '')}`,
      attemptId: input.attemptId,
      invoiceReference: input.invoiceReference,
      amountMinor: input.amountMinor,
      currency: input.currency,
      kind: 'hosted',
      status: 'open',
      createdAt: this.clock.now().toISOString(),
      storeMethod: input.storeMethod,
      returnUrl: input.returnUrl,
      refunds: [],
    };
    this.#save(charge);
    // The session exists at the provider, but the caller never hears so.
    if (scenario === 'timeout_after_create') return { status: 'uncertain', providerReference: null };
    if (scenario === 'throw') throw new Error('fake gateway: connection reset after send');
    return {
      status: 'created',
      providerReference: charge.reference,
      redirectUrl: this.#pageUrl(charge.reference),
    };
  }

  async chargeStoredMethod(input: {
    attemptId: string;
    invoiceReference: string;
    methodToken: string;
    amountMinor: number;
    currency: string;
  }): Promise<ChargeOutcome> {
    const existing = this.#forAttempt(input.attemptId);
    if (existing) return this.#outcomeOf(existing);
    const scenario = this.#chargeQueue.shift() ?? 'succeed';
    if (scenario === 'timeout_before') return { status: 'uncertain', providerReference: null };
    this.calls.charge += 1;
    const now = this.clock.now().toISOString();
    const charge: StoredCharge = {
      reference: `fake_ch_${randomUUID().replaceAll('-', '')}`,
      attemptId: input.attemptId,
      invoiceReference: input.invoiceReference,
      amountMinor: input.amountMinor,
      currency: input.currency,
      kind: 'stored_method',
      status: scenario === 'decline' ? 'declined' : 'captured',
      createdAt: now,
      capturedAt: scenario === 'decline' ? undefined : now,
      storeMethod: false,
      methodToken: input.methodToken,
      refunds: [],
    };
    this.#save(charge);
    if (scenario === 'timeout_after') return { status: 'uncertain', providerReference: null };
    if (scenario === 'throw_after') throw new Error('fake gateway: socket closed after charge');
    return this.#outcomeOf(charge);
  }

  async lookup(input: { attemptId: string; providerReference: string | null }): Promise<LookupResult> {
    this.calls.lookup += 1;
    if ((this.#lookupQueue.shift() ?? 'normal') === 'error') return { status: 'error' };
    const charge = input.providerReference
      ? this.#load(input.providerReference)
      : this.#forAttempt(input.attemptId);
    if (!charge) return { status: 'not_found' };
    if (
      charge.status === 'open' &&
      this.clock.now().getTime() - Date.parse(charge.createdAt) > CHECKOUT_TTL_MS
    ) {
      charge.status = 'expired';
      this.#save(charge);
    }
    switch (charge.status) {
      case 'captured':
        return {
          status: 'succeeded',
          providerReference: charge.reference,
          capturedAt: new Date(charge.capturedAt ?? charge.createdAt),
          amountMinor: charge.amountMinor,
          currency: charge.currency,
          methodToken: charge.methodToken,
          methodLabel: charge.methodToken ? 'Synthetic card' : undefined,
        };
      case 'declined':
        return { status: 'failed', code: 'card_declined' };
      case 'expired':
        return { status: 'not_settled' };
      default:
        return { status: 'pending' };
    }
  }

  async refund(input: {
    refundId: string;
    providerReference: string;
    amountMinor: number;
    currency: string;
  }): Promise<RefundOutcome> {
    const charge = this.#load(input.providerReference);
    if (!charge || charge.status !== 'captured') return { status: 'failed', code: 'charge_not_captured' };
    const done = charge.refunds.find((refund) => refund.refundId === input.refundId);
    if (done) {
      return done.status === 'succeeded'
        ? { status: 'succeeded', providerRefundReference: done.reference }
        : { status: 'failed', code: 'refund_failed' };
    }
    const scenario = this.#refundQueue.shift() ?? 'succeed';
    if (scenario === 'timeout') return { status: 'uncertain' };
    this.calls.refund += 1;
    const refunded = charge.refunds.reduce(
      (sum, r) => sum + (r.status === 'succeeded' ? r.amountMinor : 0),
      0,
    );
    const ok = scenario === 'succeed' && refunded + input.amountMinor <= charge.amountMinor;
    const entry = {
      refundId: input.refundId,
      reference: `fake_re_${randomUUID().replaceAll('-', '')}`,
      amountMinor: input.amountMinor,
      status: ok ? ('succeeded' as const) : ('failed' as const),
    };
    charge.refunds.push(entry);
    this.#save(charge);
    return ok
      ? { status: 'succeeded', providerRefundReference: entry.reference }
      : { status: 'failed', code: 'refund_failed' };
  }

  verifyWebhook(
    rawBody: Buffer,
    headers: Record<string, string | undefined>,
    now: Date,
  ): WebhookEvent | null {
    const header = headers[FAKE_WEBHOOK_SIGNATURE_HEADER];
    if (!header) return null;
    const parts = new Map(header.split(',').map((part) => part.split('=', 2) as [string, string]));
    const timestamp = Number(parts.get('t'));
    const signature = parts.get('v1') ?? '';
    if (
      !Number.isInteger(timestamp) ||
      Math.abs(now.getTime() / 1000 - timestamp) > SIGNATURE_TOLERANCE_SECONDS
    ) {
      return null;
    }
    const expected = this.#sign(timestamp, rawBody);
    const left = Buffer.from(signature, 'hex');
    const right = Buffer.from(expected, 'hex');
    if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
    let body: unknown;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return null;
    }
    const event = body as Partial<{
      id: string;
      type: WebhookEventType;
      reference: string;
      orderReference: string;
      refundReference: string;
      amountMinor: number;
      currency: string;
      occurredAt: string;
    }>;
    const types: WebhookEventType[] = [
      'payment.succeeded',
      'payment.failed',
      'checkout.expired',
      'refund.succeeded',
      'refund.failed',
    ];
    if (
      typeof event.id !== 'string' ||
      typeof event.reference !== 'string' ||
      !types.includes(event.type as never)
    ) {
      return null;
    }
    return {
      eventId: event.id,
      type: event.type as WebhookEventType,
      providerReference: event.reference,
      orderReference: typeof event.orderReference === 'string' ? event.orderReference : undefined,
      refundReference: typeof event.refundReference === 'string' ? event.refundReference : undefined,
      amountMinor: Number.isSafeInteger(event.amountMinor) ? event.amountMinor : undefined,
      currency: typeof event.currency === 'string' ? event.currency : undefined,
      occurredAt: event.occurredAt ? new Date(event.occurredAt) : undefined,
    };
  }

  // ---- Fake-only controls: the synthetic customer's actions and the provider's callbacks ----

  /** The synthetic customer pays (or declines) on the hosted page. */
  completeCheckout(reference: string, outcome: 'pay' | 'decline'): StoredCharge | null {
    const charge = this.#load(reference);
    if (!charge || charge.kind !== 'hosted' || charge.status !== 'open') return charge;
    const now = this.clock.now().toISOString();
    charge.status = outcome === 'pay' ? 'captured' : 'declined';
    if (outcome === 'pay') {
      charge.capturedAt = now;
      if (charge.storeMethod) charge.methodToken = `fake_pm_${randomUUID().replaceAll('-', '')}`;
    }
    this.#save(charge);
    return charge;
  }

  /** A signed callback body and header for a charge, as the provider would send it. */
  signedEvent(
    reference: string,
    type: WebhookEventType,
    options: { eventId?: string; refundReference?: string; amountMinor?: number } = {},
  ): { body: string; headers: Record<string, string> } {
    const charge = this.#load(reference);
    const body = JSON.stringify({
      id: options.eventId ?? `fake_evt_${randomUUID().replaceAll('-', '')}`,
      type,
      reference,
      orderReference: charge?.attemptId,
      refundReference: options.refundReference,
      amountMinor: options.amountMinor ?? charge?.amountMinor,
      currency: charge?.currency,
      occurredAt: this.clock.now().toISOString(),
    });
    const timestamp = Math.floor(this.clock.now().getTime() / 1000);
    return {
      body,
      headers: {
        [FAKE_WEBHOOK_SIGNATURE_HEADER]: `t=${timestamp},v1=${this.#sign(timestamp, Buffer.from(body))}`,
      },
    };
  }

  /** The provider's record of a charge, for tests and the hosted page. */
  charge(reference: string): StoredCharge | null {
    return this.#load(reference);
  }

  chargeForAttempt(attemptId: string): StoredCharge | null {
    return this.#forAttempt(attemptId);
  }

  /** Captured charges, for the daily reconciliation. */
  capturedSince(since: Date): StoredCharge[] {
    return readdirSync(this.#charges)
      .filter((name) => name.endsWith('.json'))
      .map((name) => JSON.parse(readFileSync(join(this.#charges, name), 'utf8')) as StoredCharge)
      .filter(
        (charge) => charge.status === 'captured' && Date.parse(charge.capturedAt ?? '') >= since.getTime(),
      );
  }

  #outcomeOf(charge: StoredCharge): ChargeOutcome {
    if (charge.status === 'declined') {
      return { status: 'declined', providerReference: charge.reference, code: 'card_declined' };
    }
    if (charge.status === 'captured') {
      return {
        status: 'succeeded',
        providerReference: charge.reference,
        capturedAt: new Date(charge.capturedAt ?? charge.createdAt),
        amountMinor: charge.amountMinor,
        currency: charge.currency,
        methodToken: charge.methodToken,
      };
    }
    return { status: 'uncertain', providerReference: charge.reference };
  }

  #sign(timestamp: number, body: Buffer): string {
    return createHmac('sha256', this.webhookSecret).update(`${timestamp}.`).update(body).digest('hex');
  }

  #pageUrl(reference: string): string {
    return `${this.hostedPageBaseUrl}/${reference}`;
  }

  #save(charge: StoredCharge): void {
    const path = join(this.#charges, `${charge.reference}.json`);
    writeFileSync(`${path}.partial`, JSON.stringify(charge));
    renameSync(`${path}.partial`, path);
    writeFileSync(join(this.#byAttempt, charge.attemptId), charge.reference);
  }

  #load(reference: string): StoredCharge | null {
    if (!/^fake_(cs|ch)_[0-9a-f]{32}$/.test(reference)) return null;
    const path = join(this.#charges, `${reference}.json`);
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as StoredCharge) : null;
  }

  #forAttempt(attemptId: string): StoredCharge | null {
    if (!/^[0-9a-f-]{36}$/.test(attemptId)) return null;
    const path = join(this.#byAttempt, attemptId);
    return existsSync(path) ? this.#load(readFileSync(path, 'utf8').trim()) : null;
  }
}
