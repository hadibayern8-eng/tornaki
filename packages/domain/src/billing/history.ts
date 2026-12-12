import type { Interval } from './compensation.js';
import { UNCERTAIN_PAYMENT_POLICY } from './state.js';

/**
 * Historical entitlement: were plan benefits actually available at a past instant, and was this
 * shop covered then? (docs/decisions/0015; billing contract: Historical entitlement.)
 *
 * Current operational entitlement (`effectiveEntitlement`) answers "what may this retailer do
 * now?". Earning for a purchase must instead be judged at the purchase instant, which may be long
 * before the credit is posted (a pending claim, an outage receipt, a lost-response retry). This
 * policy reconstructs that instant from durable facts only, never from the current status:
 *
 * - **Paid coverage that was actually live.** A covered period counts from the later of its start
 *   and the moment its settlement committed (`invoices.paid_at`): a backdated financial period
 *   (an on-time renewal confirmed days later, a bank transfer approved after its value date) is
 *   not evidence that benefits were available before the confirmation. It counts until its end,
 *   or until an upgrade superseded it.
 * - **Confirmation grace.** An automatic renewal attempt that was uncertain kept benefits from the
 *   moment it became uncertain until it was first resolved, never beyond 72 hours from its renewal
 *   date. Earning in that interval stays valid whatever the payment outcome.
 * - **The current freeze.** A subscription frozen now was unavailable from `frozen_at` onwards.
 * - **Shops.** A shop was covered while one of its slots was paid and not yet removed (from
 *   `subscribed_at` to the removal's effective date), and not before the shop was activated.
 *
 * A later renewal never covers an earlier unpaid gap (its period starts later), and the absence of
 * an active slot today says nothing about the past. When a fact needed for the instant is missing,
 * the answer is `unresolved`, never invented coverage.
 */
export interface CoveredPeriodFact {
  startsAt: Date;
  endsAt: Date;
  supersededAt: Date | null;
  /** When the settlement that created the period committed: `invoices.paid_at`. */
  activatedAt: Date | null;
}

export interface GraceFact {
  renewalFor: Date;
  uncertainSince: Date | null;
  resolvedAt: Date | null;
}

export interface SlotFact {
  status: string;
  subscribedAt: Date | null;
  endedAt: Date | null;
  removalEffectiveAt: Date | null;
}

export interface HistoryFacts {
  subscription: {
    status: string;
    frozenAt: Date | null;
    termStartedAt: Date | null;
  } | null;
  coveredPeriods: CoveredPeriodFact[];
  graceAttempts: GraceFact[];
}

export interface ShopHistoryFacts {
  slots: SlotFact[];
  /** When the shop was verified and activated, when recorded. */
  shopActivatedAt: Date | null;
}

export type HistoricalEntitlement =
  | { status: 'eligible'; basis: 'paid_coverage' | 'confirmation_grace' }
  | {
      status: 'ineligible';
      reason:
        | 'no_subscription'
        | 'benefits_unavailable'
        | 'subscription_frozen'
        | 'shop_not_covered'
        | 'shop_not_active';
    }
  | { status: 'unresolved'; reason: 'coverage_evidence_missing' | 'shop_evidence_missing' };

const FAR_FUTURE = 8_640_000_000_000_000; // the largest Date

const contains = (interval: { from: number; until: number }, at: number) =>
  interval.from <= at && at < interval.until;

interface Spans {
  paid: { from: number; until: number }[];
  grace: { from: number; until: number }[];
  missing: { from: number; until: number }[];
}

function spans(facts: HistoryFacts): Spans {
  const paid: Spans['paid'] = [];
  const grace: Spans['grace'] = [];
  const missing: Spans['missing'] = [];
  for (const period of facts.coveredPeriods) {
    const until = Math.min(period.endsAt.getTime(), period.supersededAt?.getTime() ?? FAR_FUTURE);
    if (period.activatedAt === null) {
      missing.push({ from: period.startsAt.getTime(), until });
      continue;
    }
    const from = Math.max(period.startsAt.getTime(), period.activatedAt.getTime());
    if (until > from) paid.push({ from, until });
  }
  for (const attempt of facts.graceAttempts) {
    if (!attempt.uncertainSince) continue;
    const renewal = attempt.renewalFor.getTime();
    const from = Math.max(attempt.uncertainSince.getTime(), renewal);
    const until = Math.min(
      attempt.resolvedAt?.getTime() ?? FAR_FUTURE,
      renewal + UNCERTAIN_PAYMENT_POLICY.graceMs,
    );
    if (until > from) grace.push({ from, until });
  }
  return { paid, grace, missing };
}

/** The intervals in which plan benefits were actually available, merged (for compensation and reports). */
export function availabilityIntervals(facts: HistoryFacts): Interval[] {
  const { paid, grace } = spans(facts);
  const frozenFrom =
    facts.subscription?.status === 'frozen' && facts.subscription.frozenAt
      ? facts.subscription.frozenAt.getTime()
      : FAR_FUTURE;
  const all = [...paid, ...grace]
    .map((span) => ({ from: span.from, until: Math.min(span.until, frozenFrom) }))
    .filter((span) => span.until > span.from)
    .sort((a, b) => a.from - b.from);
  const merged: { from: number; until: number }[] = [];
  for (const span of all) {
    const last = merged[merged.length - 1];
    if (last && span.from <= last.until) last.until = Math.max(last.until, span.until);
    else merged.push({ ...span });
  }
  return merged.map((span) => ({ from: new Date(span.from), until: new Date(span.until) }));
}

/** The parts of `within` during which benefits were not available. */
export function unavailableWithin(within: Interval, available: Interval[]): Interval[] {
  const result: Interval[] = [];
  let cursor = within.from.getTime();
  const end = within.until.getTime();
  for (const span of [...available].sort((a, b) => a.from.getTime() - b.from.getTime())) {
    if (span.until.getTime() <= cursor) continue;
    if (span.from.getTime() >= end) break;
    if (span.from.getTime() > cursor) result.push({ from: new Date(cursor), until: span.from });
    cursor = Math.max(cursor, span.until.getTime());
  }
  if (cursor < end) result.push({ from: new Date(cursor), until: new Date(end) });
  return result;
}

/** Account-level historical entitlement at `at`. */
export function accountEntitlementAt(facts: HistoryFacts, at: Date): HistoricalEntitlement {
  const sub = facts.subscription;
  if (!sub) return { status: 'ineligible', reason: 'no_subscription' };
  const instant = at.getTime();
  if (sub.status === 'frozen' && sub.frozenAt && instant >= sub.frozenAt.getTime()) {
    return { status: 'ineligible', reason: 'subscription_frozen' };
  }
  const { paid, grace, missing } = spans(facts);
  if (paid.some((span) => contains(span, instant))) return { status: 'eligible', basis: 'paid_coverage' };
  if (grace.some((span) => contains(span, instant)))
    return { status: 'eligible', basis: 'confirmation_grace' };
  if (missing.some((span) => contains(span, instant)))
    return { status: 'unresolved', reason: 'coverage_evidence_missing' };
  // A started subscription with no covered period at all predates the covered-period record.
  if (
    facts.coveredPeriods.length === 0 &&
    sub.termStartedAt &&
    instant >= sub.termStartedAt.getTime() &&
    !['awaiting_approval', 'awaiting_initial_payment'].includes(sub.status)
  ) {
    return { status: 'unresolved', reason: 'coverage_evidence_missing' };
  }
  return { status: 'ineligible', reason: 'benefits_unavailable' };
}

/** Whether the shop held a paid, unremoved slot at `at` (and had been activated by then). */
export function shopCoverageAt(facts: ShopHistoryFacts, at: Date): HistoricalEntitlement {
  const instant = at.getTime();
  if (facts.shopActivatedAt && instant < facts.shopActivatedAt.getTime()) {
    return { status: 'ineligible', reason: 'shop_not_active' };
  }
  let unresolved = false;
  for (const slot of facts.slots) {
    if (!['active', 'removal_scheduled', 'removed'].includes(slot.status)) continue;
    if (!slot.subscribedAt) {
      unresolved = true;
      continue;
    }
    let until: number;
    if (slot.status === 'active') until = FAR_FUTURE;
    else if (slot.status === 'removal_scheduled') until = slot.removalEffectiveAt?.getTime() ?? FAR_FUTURE;
    else {
      const ends = [slot.endedAt, slot.removalEffectiveAt].filter((value): value is Date => value !== null);
      if (ends.length === 0) {
        if (instant >= slot.subscribedAt.getTime()) unresolved = true;
        continue;
      }
      until = Math.min(...ends.map((value) => value.getTime()));
    }
    if (contains({ from: slot.subscribedAt.getTime(), until }, instant)) {
      return { status: 'eligible', basis: 'paid_coverage' };
    }
  }
  return unresolved
    ? { status: 'unresolved', reason: 'shop_evidence_missing' }
    : { status: 'ineligible', reason: 'shop_not_covered' };
}

/** Earning eligibility at `at`: the account's benefits and, when a shop is given, the shop. */
export function historicalEntitlementAt(
  facts: HistoryFacts,
  at: Date,
  shop?: ShopHistoryFacts,
): HistoricalEntitlement {
  const account = accountEntitlementAt(facts, at);
  if (account.status !== 'eligible' || !shop) return account;
  const covered = shopCoverageAt(shop, at);
  return covered.status === 'eligible' ? account : covered;
}
