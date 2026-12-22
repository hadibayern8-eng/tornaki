import { effectiveEntitlement } from '../billing/effective.js';
import type { SubscriptionStatus } from '../billing/state.js';
import { addLocalDays, localDateOf, localTimeOf, zonedToUtc } from '../programs/zoned-time.js';
import { REWARD_LIMITS } from './collection.js';

/**
 * Reward complaint rules (business flow: Refused reward and support; owner decision 51, D9 and D10;
 * interpretations I3 to I5; docs/decisions/0021, section 6). Pure: the caller loads the facts.
 */

/** The manager's first response is due 24 elapsed hours after filing (weekends and holidays included). */
export function firstResponseDue(filedAt: Date): Date {
  return new Date(filedAt.getTime() + REWARD_LIMITS.firstResponseMs);
}

/** The same local wall-clock time `days` calendar days later in `zone`; seconds are carried. */
export function calendarDaysLater(instant: Date, days: number, zone: string): Date {
  const date = addLocalDays(localDateOf(instant, zone), days);
  const minute = zonedToUtc(date, localTimeOf(instant, zone), zone);
  return new Date(minute.getTime() + (instant.getTime() % 60_000));
}

export interface ComplaintCoverageFacts {
  status: SubscriptionStatus | 'none';
  paidThrough: Date | null;
  cancelAtPeriodEnd: boolean;
  now: Date;
}

/**
 * When the retailer's subscription actually expired (I3), or null while it has not. Expiry is the end
 * of paid coverage without renewal: a cancellation or a manual non-renewal taking effect. It is read
 * from the clock and the paid-through date, so a worker that has not caught up (a stale `active`)
 * changes nothing. A freeze (a failed or unpaid renewal) or an uncertain renewal in its grace is not
 * expiry: the manager keeps the case.
 */
export function coverageEndedAt(facts: ComplaintCoverageFacts): Date | null {
  const view = effectiveEntitlement({ ...facts, uncertainRenewalFor: null });
  const ended =
    view.state === 'ended' ||
    // A cancellation scheduled on a frozen account ends with its paid term, however late the worker is.
    (facts.status === 'frozen' &&
      facts.cancelAtPeriodEnd &&
      facts.paidThrough !== null &&
      facts.now.getTime() >= facts.paidThrough.getTime());
  if (!ended) return null;
  return facts.paidThrough && facts.paidThrough.getTime() <= facts.now.getTime()
    ? facts.paidThrough
    : facts.now;
}

export type ComplaintCause = 'first_response_missed' | 'customer' | 'subscription_expired';

/**
 * Who handles an open complaint now. Support, once escalated by anyone; once the first-response
 * deadline has passed without a response; or once the retailer's coverage ended. The earliest of
 * these rules names the cause and the instant it took effect (recorded beside the actual time).
 */
export function complaintOwner(input: {
  escalatedAt: Date | null;
  escalationCause: ComplaintCause | null;
  escalationDueAt: Date | null;
  firstRespondedAt: Date | null;
  firstResponseDueAt: Date;
  coverageEndedAt: Date | null;
  now: Date;
}): { owner: 'retailer' } | { owner: 'support'; cause: ComplaintCause; dueAt: Date; recorded: boolean } {
  if (input.escalatedAt && input.escalationCause && input.escalationDueAt) {
    return { owner: 'support', cause: input.escalationCause, dueAt: input.escalationDueAt, recorded: true };
  }
  const now = input.now.getTime();
  const candidates: { cause: ComplaintCause; at: Date }[] = [];
  if (!input.firstRespondedAt && now >= input.firstResponseDueAt.getTime())
    candidates.push({ cause: 'first_response_missed', at: input.firstResponseDueAt });
  if (input.coverageEndedAt && now >= input.coverageEndedAt.getTime())
    candidates.push({ cause: 'subscription_expired', at: input.coverageEndedAt });
  candidates.sort((a, b) => a.at.getTime() - b.at.getTime());
  const first = candidates[0];
  return first
    ? { owner: 'support', cause: first.cause, dueAt: first.at, recorded: false }
    : { owner: 'retailer' };
}

/**
 * The individual collection deadline after an upheld complaint (D9): the later of the reward's
 * existing individual deadline and seven calendar days from the confirmed pickup notice in the
 * program's zone. The effective deadline also keeps the program's end (`rewardDeadline`), so an
 * existing entitlement is never shortened.
 */
export function upheldPickupDeadline(input: { noticeAt: Date; zone: string; individual: Date | null }): Date {
  const window = calendarDaysLater(input.noticeAt, REWARD_LIMITS.pickupDays, input.zone);
  return input.individual && input.individual.getTime() > window.getTime() ? input.individual : window;
}

/**
 * After a manager's rejection the customer may escalate until the later of seven calendar days from
 * the rejection notice and the reward's collection deadline (D10).
 */
export function rejectionEscalationUntil(input: {
  noticeAt: Date;
  zone: string;
  rewardDeadline: Date;
}): Date {
  const window = calendarDaysLater(input.noticeAt, REWARD_LIMITS.rejectionEscalationDays, input.zone);
  return window.getTime() > input.rewardDeadline.getTime() ? window : input.rewardDeadline;
}
