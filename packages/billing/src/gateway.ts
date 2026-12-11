/**
 * Payment gateway port (docs/architecture/integrations.md; docs/decisions/0010). Shaped after a
 * hosted-checkout acquirer such as the NetCommerce candidate: hosted card pages, stored-method
 * merchant-initiated charges, lookup by order reference, refunds and signed callbacks. The
 * platform's attempt ID is sent as the provider's order reference and idempotency key, so a
 * retried call never charges twice. Card data never reaches the platform.
 *
 * Every outcome is explicit. "uncertain" means no answer in time: the provider may or may not
 * have acted, and only a lookup or a callback can say.
 */

export type ChargeOutcome =
  | {
      status: 'succeeded';
      providerReference: string;
      capturedAt: Date;
      /** What the provider says it captured; checked against the attempt before settling. */
      amountMinor: number;
      currency: string;
      methodToken?: string;
      methodLabel?: string;
    }
  | { status: 'declined'; providerReference: string | null; code: string }
  | { status: 'uncertain'; providerReference: string | null };

/**
 * Hosted-checkout creation (review finding 5). Only `rejected` and `unavailable` are definitive:
 * - created: the provider made the session.
 * - rejected: the provider refused this request; no session exists.
 * - unavailable: nothing was sent (no provider configured, circuit open, connection refused
 *   before the request left). No provider operation can have started.
 * - uncertain: no answer, an unexpected answer or an error after sending; the session may exist.
 *   A thrown error is treated the same way by callers.
 */
export type CheckoutOutcome =
  | { status: 'created'; providerReference: string; redirectUrl: string }
  | { status: 'rejected'; code: string }
  | { status: 'unavailable' }
  | { status: 'uncertain'; providerReference: string | null };

export type LookupResult =
  | {
      status: 'succeeded';
      providerReference: string;
      capturedAt: Date;
      amountMinor: number;
      currency: string;
      methodToken?: string;
      methodLabel?: string;
    }
  | { status: 'failed'; code: string }
  /** Definitive: the provider confirms no money moved (expired or abandoned checkout). */
  | { status: 'not_settled' }
  | { status: 'pending' }
  | { status: 'not_found' }
  | { status: 'error' };

export type RefundOutcome =
  | { status: 'succeeded'; providerRefundReference: string }
  | { status: 'failed'; code: string }
  | { status: 'uncertain' };

export type WebhookEventType =
  'payment.succeeded' | 'payment.failed' | 'checkout.expired' | 'refund.succeeded' | 'refund.failed';

export interface WebhookEvent {
  eventId: string;
  type: WebhookEventType;
  providerReference: string;
  /** The merchant order reference echoed back: the platform's attempt ID. */
  orderReference?: string;
  refundReference?: string;
  amountMinor?: number;
  currency?: string;
  occurredAt?: Date;
}

export interface PaymentGateway {
  readonly provider: string;
  readonly mode: 'fake' | 'disabled';
  /** Stored-card merchant-initiated renewals (business flow: offered only where supported). */
  readonly supportsStoredMethodRenewal: boolean;
  createHostedCheckout(input: {
    attemptId: string;
    invoiceReference: string;
    amountMinor: number;
    currency: string;
    storeMethod: boolean;
    returnUrl: string;
  }): Promise<CheckoutOutcome>;
  chargeStoredMethod(input: {
    attemptId: string;
    invoiceReference: string;
    methodToken: string;
    amountMinor: number;
    currency: string;
  }): Promise<ChargeOutcome>;
  lookup(input: { attemptId: string; providerReference: string | null }): Promise<LookupResult>;
  refund(input: {
    refundId: string;
    providerReference: string;
    amountMinor: number;
    currency: string;
  }): Promise<RefundOutcome>;
  /** Verify a callback's signature over the raw body. Null when it is not authentic. */
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | undefined>, now: Date): WebhookEvent | null;
}

/** No gateway configured: nothing can be charged, and no fake stands in. */
export class DisabledPaymentGateway implements PaymentGateway {
  readonly provider = 'disabled';
  readonly mode = 'disabled' as const;
  readonly supportsStoredMethodRenewal = false;
  /** Nothing is ever sent: definitively not initiated. */
  async createHostedCheckout(): Promise<{ status: 'unavailable' }> {
    return { status: 'unavailable' };
  }
  async chargeStoredMethod(): Promise<ChargeOutcome> {
    return { status: 'declined', providerReference: null, code: 'gateway_disabled' };
  }
  async lookup(): Promise<LookupResult> {
    return { status: 'error' };
  }
  async refund(): Promise<RefundOutcome> {
    return { status: 'failed', code: 'gateway_disabled' };
  }
  verifyWebhook(): null {
    return null;
  }
}
