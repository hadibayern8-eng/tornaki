import { DAY_MS, HOUR_MS } from './dates.js';

/**
 * Subscription entitlement states and transitions (docs/product/billing.md, "Subscription
 * states and transitions"; business flow Subscription experience, revision R3).
 */
export const SUBSCRIPTION_STATUSES = [
  'awaiting_approval',
  'awaiting_initial_payment',
  'active',
  'renewal_pending_confirmation',
  'frozen',
  'ended',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export type FreezeReason = 'renewal_failed' | 'manual_unpaid' | 'confirmation_grace_expired';

export type SubscriptionEvent =
  | 'first_shop_approved'
  | 'initial_payment_settled'
  | 'renewal_settled'
  | 'renewal_declined'
  | 'renewal_uncertain'
  | 'manual_renewal_unpaid'
  | 'renewal_confirmed_captured'
  | 'renewal_confirmed_failed'
  | 'confirmation_grace_expired'
  | 'late_payment_settled'
  | 'upgrade_settled'
  | 'change_settled'
  | 'cancelled_term_ended';

const TRANSITIONS: Readonly<Record<SubscriptionEvent, readonly [SubscriptionStatus[], SubscriptionStatus]>> =
  {
    first_shop_approved: [['awaiting_approval'], 'awaiting_initial_payment'],
    initial_payment_settled: [['awaiting_initial_payment'], 'active'],
    renewal_settled: [['active'], 'active'],
    renewal_declined: [['active'], 'frozen'],
    renewal_uncertain: [['active'], 'renewal_pending_confirmation'],
    manual_renewal_unpaid: [['active'], 'frozen'],
    renewal_confirmed_captured: [['renewal_pending_confirmation', 'frozen', 'active'], 'active'],
    renewal_confirmed_failed: [['renewal_pending_confirmation', 'active'], 'frozen'],
    confirmation_grace_expired: [['renewal_pending_confirmation'], 'frozen'],
    late_payment_settled: [['frozen', 'active'], 'active'],
    upgrade_settled: [['active', 'frozen'], 'active'],
    change_settled: [['active'], 'active'],
    cancelled_term_ended: [['active', 'frozen'], 'ended'],
  };

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: SubscriptionStatus,
    readonly event: SubscriptionEvent,
  ) {
    super(`Subscription event ${event} is not allowed from ${from}`);
    this.name = 'InvalidTransitionError';
  }
}

/** The state after an event, or an error for a transition the rules do not allow. */
export function transition(from: SubscriptionStatus, event: SubscriptionEvent): SubscriptionStatus {
  const [allowed, to] = TRANSITIONS[event];
  if (!allowed.includes(from)) throw new InvalidTransitionError(from, event);
  return to;
}

export function canTransition(from: SubscriptionStatus, event: SubscriptionEvent): boolean {
  return TRANSITIONS[event][0].includes(from);
}

/** Uncertain-payment timings approved in revision R3. */
export const UNCERTAIN_PAYMENT_POLICY = {
  /** Automatic provider lookups after the attempt became uncertain. */
  lookupOffsetsMs: [15 * 60 * 1000, HOUR_MS, 6 * HOUR_MS, 24 * HOUR_MS] as const,
  /** Unresolved at this age: escalate to finance. */
  escalateAfterMs: 24 * HOUR_MS,
  /** Benefits stay active at most this long, then freeze. */
  graceMs: 72 * HOUR_MS,
  /** Finance resolution target from escalation. */
  financeTargetBusinessDays: 2,
} as const;

/** Failed automatic renewal retries, 24 h and 72 h after the original failed charge. */
export const RENEWAL_RETRY_OFFSETS_MS = [24 * HOUR_MS, 72 * HOUR_MS] as const;

export type RetryDecision =
  | { kind: 'schedule'; retryNumber: 1 | 2; dueAt: Date; thresholdAt: Date }
  | {
      kind: 'skip';
      retryNumber: 2;
      thresholdAt: Date;
      reason: 'thresholds_passed_while_uncertain' | 'final_threshold_passed_while_retry_unresolved';
    }
  | { kind: 'exhausted'; reason: 'last_retry_failed' };

/**
 * Retry decisions after a definitive failure (business-flow revision R8; docs/product/billing.md,
 * "Retry decisions"). Thresholds stay at 24 h and 72 h after the original attempt; an overdue
 * retry may run once; two overdue retries never run back to back; at most two retries.
 */
export function retryDecisionsAfterFailure(input: {
  originalAttemptAt: Date;
  failedAt: Date;
  /** 0 for the original renewal attempt, 1 or 2 for a retry. */
  failedRetryNumber: 0 | 1 | 2;
}): RetryDecision[] {
  const t0 = input.originalAttemptAt.getTime();
  const failed = input.failedAt.getTime();
  const first = new Date(t0 + (RENEWAL_RETRY_OFFSETS_MS[0] ?? 0));
  const final = new Date(t0 + (RENEWAL_RETRY_OFFSETS_MS[1] ?? 0));
  if (input.failedRetryNumber === 0) {
    const retry1: RetryDecision = {
      kind: 'schedule',
      retryNumber: 1,
      dueAt: new Date(Math.max(first.getTime(), failed)),
      thresholdAt: first,
    };
    if (failed >= final.getTime()) {
      return [
        retry1,
        { kind: 'skip', retryNumber: 2, thresholdAt: final, reason: 'thresholds_passed_while_uncertain' },
      ];
    }
    return [retry1, { kind: 'schedule', retryNumber: 2, dueAt: final, thresholdAt: final }];
  }
  if (input.failedRetryNumber === 1 && failed >= final.getTime()) {
    return [
      {
        kind: 'skip',
        retryNumber: 2,
        thresholdAt: final,
        reason: 'final_threshold_passed_while_retry_unresolved',
      },
    ];
  }
  if (input.failedRetryNumber === 2) return [{ kind: 'exhausted', reason: 'last_retry_failed' }];
  return [];
}

/** Renewal reminder lead time by term: 3, 7 and 14 days before renewal. */
export function reminderLeadMs(term: 1 | 3 | 12): number {
  return (term === 1 ? 3 : term === 3 ? 7 : 14) * DAY_MS;
}

/**
 * When a manual renewal invoice is issued. Transfer invoices are sent 14 days ahead for
 * three-month and annual terms (business flow, prior answer 6); monthly terms at the reminder.
 */
export function manualInvoiceLeadMs(term: 1 | 3 | 12): number {
  return (term === 1 ? 3 : 14) * DAY_MS;
}

/**
 * The next provider lookup after `lookupsDone` lookups, measured from when the attempt became
 * uncertain. Null once the four approved lookups are done: finance owns it from there.
 */
export function nextLookupAt(uncertainSince: Date, lookupsDone: number): Date | null {
  const offset = UNCERTAIN_PAYMENT_POLICY.lookupOffsetsMs[lookupsDone];
  return offset === undefined ? null : new Date(uncertainSince.getTime() + offset);
}
