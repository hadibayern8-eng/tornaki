import { sql } from 'kysely';
import { localDateText } from '@tornaki/db';
import { CURRENT_CATALOG, fullTermQuote, termPrices, type PlanCode } from '@tornaki/domain';
import { termOf, type BillingDeps, type Db } from './context.js';
import { loadEffectiveEntitlement } from './effective.js';
import { automaticOffered } from './subscriptions.js';

const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);

/**
 * Everything the Subscription page shows together (business flow, Manage a subscription;
 * docs/ux/screens.md: today's charge, term credit, next renewal and scheduled changes).
 */
export async function subscriptionView(deps: BillingDeps, retailerId: string) {
  const db = deps.db;
  const sub = await db
    .selectFrom('subscriptions as s')
    .innerJoin('plans as p', 'p.id', 's.plan_id')
    .leftJoin('plans as sp', 'sp.id', 's.scheduled_plan_id')
    .leftJoin('payment_methods as m', 'm.id', 's.payment_method_id')
    .select([
      's.id',
      's.status',
      's.term_months',
      's.renewal_mode',
      's.term_started_at',
      's.paid_through',
      's.cancel_at_period_end',
      's.frozen_at',
      's.freeze_reason',
      's.version',
      'p.code as plan',
      'p.currency',
      'p.status as catalog_status',
      'sp.code as scheduled_plan',
      'm.label as method_label',
    ])
    .where('s.retailer_id', '=', retailerId)
    .executeTakeFirst();
  const market = await db
    .selectFrom('retailers as r')
    .leftJoin('markets as m', 'm.country_code', 'r.country_code')
    .select(['r.country_code', 'm.billing_supported', 'm.bank_transfer_supported', 'm.tax_confirmed'])
    .where('r.id', '=', retailerId)
    .executeTakeFirst();
  if (!sub) {
    return {
      subscription: null,
      catalog: {
        version: CURRENT_CATALOG.version,
        status: CURRENT_CATALOG.status,
        currency: CURRENT_CATALOG.currency,
      },
      automaticRenewalOffered: automaticOffered(deps),
      market: market ?? null,
    };
  }
  const slots = await db
    .selectFrom('subscription_slots as sl')
    .leftJoin('shops as sh', 'sh.id', 'sl.shop_id')
    .select([
      'sl.id',
      'sl.kind',
      'sl.status',
      'sl.subscribed_at',
      'sl.ended_at',
      'sl.removal_effective_at',
      'sh.id as shop_id',
      'sh.name as shop_name',
      'sh.lifecycle_status',
    ])
    .where('sl.subscription_id', '=', sub.id)
    .where('sl.status', 'not in', ['void'])
    .orderBy('sl.created_at')
    .execute();
  const invoices = await db
    .selectFrom('invoices')
    .select([
      'id',
      'reference',
      'kind',
      'status',
      'currency',
      'subtotal_minor',
      'unused_credit_minor',
      'account_credit_minor',
      'tax_minor',
      'tax_confirmed',
      'total_minor',
      'excess_credit_minor',
      'service_start',
      'service_end',
      'due_at',
      'paid_at',
      'created_at',
      'term_months',
    ])
    .where('retailer_id', '=', retailerId)
    .orderBy('created_at', 'desc')
    .limit(50)
    .execute();
  const attempts = await db
    .selectFrom('payment_attempts')
    .select([
      'id',
      'invoice_id',
      'channel',
      'purpose',
      'status',
      'amount_minor',
      'currency',
      'created_at',
      'captured_at',
      'resolved_at',
      'redirect_url',
    ])
    .where('retailer_id', '=', retailerId)
    .orderBy('created_at', 'desc')
    .limit(50)
    .execute();
  const refunds = await db
    .selectFrom('refunds')
    .select([
      'id',
      'reason',
      'destination',
      'amount_minor',
      'currency',
      'status',
      'reconciliation',
      'created_at',
      'resolved_at',
      'slot_id',
    ])
    .where('retailer_id', '=', retailerId)
    .orderBy('created_at', 'desc')
    .execute();
  const credit = await db
    .selectFrom('account_credits')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('remaining_minor'), sql<number>`0`).as('total'))
    .where('retailer_id', '=', retailerId)
    .executeTakeFirstOrThrow();
  const notices = await db
    .selectFrom('retailer_notices')
    .select(['id', 'kind', 'details', 'created_at'])
    .where('retailer_id', '=', retailerId)
    .orderBy('created_at', 'desc')
    .limit(20)
    .execute();
  const retries = await db
    .selectFrom('renewal_retries')
    .select(['retry_number', 'due_at', 'status', 'decision_reason'])
    .where('retailer_id', '=', retailerId)
    .where('status', 'in', ['scheduled', 'skipped', 'exhausted'])
    .orderBy('due_at')
    .execute();
  // Judged against the clock, not the stored status alone (finding 3).
  const effective = await loadEffectiveEntitlement(db, retailerId, deps.clock.now());

  const activeAddons = slots.filter((slot) => slot.kind === 'addon' && slot.status === 'active').length;
  const renewalPlan = (sub.scheduled_plan ?? sub.plan) as PlanCode;
  const renewalPrices = termPrices(renewalPlan, termOf(sub.term_months));
  const pending = attempts.some((attempt) => attempt.status === 'uncertain');
  return {
    subscription: {
      id: sub.id,
      status: sub.status,
      plan: sub.plan,
      catalogStatus: sub.catalog_status,
      term: sub.term_months,
      renewalMode: sub.renewal_mode,
      termStartedAt: iso(sub.term_started_at),
      paidThrough: iso(sub.paid_through),
      cancelAtPeriodEnd: sub.cancel_at_period_end,
      scheduledPlan: sub.scheduled_plan,
      frozenAt: iso(sub.frozen_at),
      freezeReason: sub.freeze_reason,
      currency: sub.currency,
      paymentMethod: sub.method_label,
      version: sub.version,
      effectiveState: effective.state,
      benefitsUntil: iso(effective.benefitsUntil),
      renewal: sub.cancel_at_period_end
        ? null
        : {
            at: iso(sub.paid_through),
            plan: renewalPlan,
            totalMinor: renewalPrices.baseMinor + activeAddons * renewalPrices.addonMinor,
          },
      entitlements: effective.entitlements,
      banners: {
        paymentPendingConfirmation: pending || effective.state === 'grace',
        frozen: effective.state === 'frozen' || effective.state === 'lapsed',
        // R8: no automatic retry is left; only Pay now settles the renewal.
        payNowOnly:
          (effective.state === 'frozen' || effective.state === 'lapsed') &&
          !retries.some((retry) => retry.status === 'scheduled'),
      },
      nextRetries: retries
        .filter((retry) => retry.status === 'scheduled')
        .map((retry) => ({ retry: retry.retry_number, dueAt: iso(retry.due_at) })),
    },
    shops: slots.map((slot) => ({
      slotId: slot.id,
      kind: slot.kind,
      status: slot.status,
      subscribedAt: iso(slot.subscribed_at),
      endedAt: iso(slot.ended_at),
      removalEffectiveAt: iso(slot.removal_effective_at),
      shop: slot.shop_id
        ? { id: slot.shop_id, name: slot.shop_name, lifecycle: slot.lifecycle_status }
        : null,
    })),
    invoices: invoices.map((invoice) => ({
      id: invoice.id,
      reference: invoice.reference,
      kind: invoice.kind,
      status: invoice.status,
      currency: invoice.currency,
      subtotalMinor: invoice.subtotal_minor,
      unusedCreditMinor: invoice.unused_credit_minor,
      accountCreditMinor: invoice.account_credit_minor,
      taxMinor: invoice.tax_minor,
      taxConfirmed: invoice.tax_confirmed,
      totalMinor: invoice.total_minor,
      excessCreditMinor: invoice.excess_credit_minor,
      term: invoice.term_months,
      serviceStart: iso(invoice.service_start),
      serviceEnd: iso(invoice.service_end),
      dueAt: iso(invoice.due_at),
      paidAt: iso(invoice.paid_at),
      createdAt: iso(invoice.created_at),
      bankTransferEligible:
        invoice.status === 'open' &&
        market?.bank_transfer_supported === true &&
        (invoice.term_months === 3 || invoice.term_months === 12),
    })),
    payments: attempts.map((attempt) => ({
      id: attempt.id,
      invoiceId: attempt.invoice_id,
      channel: attempt.channel,
      purpose: attempt.purpose,
      status: attempt.status,
      amountMinor: attempt.amount_minor,
      currency: attempt.currency,
      createdAt: iso(attempt.created_at),
      capturedAt: iso(attempt.captured_at),
      checkoutUrl: attempt.status === 'pending' ? attempt.redirect_url : null,
    })),
    refunds: refunds.map((refund) => ({
      id: refund.id,
      reason: refund.reason,
      destination: refund.destination,
      amountMinor: refund.amount_minor,
      currency: refund.currency,
      status: refund.status,
      reconciliation: refund.reconciliation,
      slotId: refund.slot_id,
      createdAt: iso(refund.created_at),
      resolvedAt: iso(refund.resolved_at),
    })),
    accountCreditMinor: Number(credit.total),
    notices: notices.map((notice) => ({
      id: notice.id,
      kind: notice.kind,
      details: notice.details,
      createdAt: iso(notice.created_at),
    })),
    catalog: {
      version: CURRENT_CATALOG.version,
      status: CURRENT_CATALOG.status,
      currency: CURRENT_CATALOG.currency,
    },
    comparison: (['basic', 'growth', 'platinum'] as const).map((plan) => ({
      plan,
      monthly: fullTermQuote(plan, 1, activeAddons + 1),
      quarterly: fullTermQuote(plan, 3, activeAddons + 1),
      annual: fullTermQuote(plan, 12, activeAddons + 1),
    })),
    automaticRenewalOffered: automaticOffered(deps),
    market: market ?? null,
  };
}

/** Finance console: reconciliation cases with every identifier, amount and lookup (R3, rule 21). */
export async function financeQueue(db: Db) {
  const cases = await db
    .selectFrom('reconciliation_cases as c')
    .leftJoin('payment_attempts as a', 'a.id', 'c.attempt_id')
    .leftJoin('invoices as i', 'i.id', 'c.invoice_id')
    .leftJoin('retailers as r', 'r.id', 'c.retailer_id')
    .leftJoin('payment_events as e', 'e.id', 'c.payment_event_id')
    .select([
      'c.id',
      'c.reason',
      'c.status',
      'c.opened_at',
      'c.due_at',
      'c.proposed_resolution',
      'c.proposed_captured_at',
      'c.evidence_reference',
      'c.proposal_note',
      'c.proposed_by',
      'c.proposed_at',
      'c.approved_by',
      'c.resolved_at',
      'c.attempt_id',
      'c.invoice_id',
      'a.provider',
      'a.provider_reference',
      'a.amount_minor',
      'a.currency',
      'a.status as attempt_status',
      'a.purpose',
      'a.uncertain_since',
      'i.reference as invoice_reference',
      'i.total_minor as invoice_total',
      'r.legal_name as retailer_name',
      'e.event_type',
      'e.provider_reference as event_reference',
    ])
    .orderBy('c.opened_at', 'desc')
    .limit(100)
    .execute();
  const attemptIds = cases.map((row) => row.attempt_id).filter((id): id is string => id !== null);
  const lookups = attemptIds.length
    ? await db
        .selectFrom('payment_lookups')
        .select(['attempt_id', 'looked_up_at', 'outcome'])
        .where('attempt_id', 'in', attemptIds)
        .orderBy('id')
        .execute()
    : [];
  const refunds = await db
    .selectFrom('refunds as f')
    .leftJoin('retailers as r', 'r.id', 'f.retailer_id')
    .select([
      'f.id',
      'f.reason',
      'f.destination',
      'f.amount_minor',
      'f.currency',
      'f.status',
      'f.reconciliation',
      'f.proposed_by',
      'f.proposed_at',
      'f.approval_basis',
      'f.root_kind',
      'f.created_at',
      'r.legal_name as retailer_name',
    ])
    .where('f.status', 'in', ['suggested', 'pending_approval', 'submitted', 'uncertain', 'failed'])
    .orderBy('f.created_at', 'desc')
    .execute();
  const transfers = await db
    .selectFrom('bank_transfers as t')
    .innerJoin('invoices as i', 'i.id', 't.invoice_id')
    .select([
      't.id',
      't.amount_minor',
      't.currency',
      't.bank_reference',
      't.value_date',
      't.status',
      't.proposed_by',
      't.created_at',
      'i.reference as invoice_reference',
    ])
    .where('t.status', '=', 'proposed')
    .execute();
  const compensations = await db
    .selectFrom('entitlement_compensations as k')
    .leftJoin('retailers as r', 'r.id', 'k.retailer_id')
    .select([
      'k.id',
      'k.status',
      'k.unavailable_from',
      'k.unavailable_until',
      'k.suggested_amount_minor',
      'k.amount_minor',
      'k.currency',
      'k.net_charge_minor',
      'k.service_start',
      'k.service_end',
      'k.proposed_by',
      'k.proposed_at',
      'k.note',
      'r.legal_name as retailer_name',
    ])
    .where('k.status', 'in', ['suggested', 'pending_rule_confirmation', 'proposed'])
    .execute();
  return {
    cases: cases.map((row) => ({
      ...row,
      opened_at: iso(row.opened_at),
      due_at: iso(row.due_at),
      proposed_captured_at: iso(row.proposed_captured_at),
      proposed_at: iso(row.proposed_at),
      resolved_at: iso(row.resolved_at),
      uncertain_since: iso(row.uncertain_since),
      lookups: lookups
        .filter((lookup) => lookup.attempt_id === row.attempt_id)
        .map((lookup) => ({ at: iso(lookup.looked_up_at), outcome: lookup.outcome })),
    })),
    refunds: refunds.map((row) => ({
      ...row,
      created_at: iso(row.created_at),
      proposed_at: iso(row.proposed_at),
    })),
    bankTransfers: transfers.map((row) => ({
      ...row,
      // A date-only bank value date, never shifted by the process time zone (R11).
      value_date: localDateText(row.value_date),
      created_at: iso(row.created_at),
    })),
    compensations: compensations.map((row) => ({
      ...row,
      unavailable_from: iso(row.unavailable_from),
      unavailable_until: iso(row.unavailable_until),
      service_start: iso(row.service_start),
      service_end: iso(row.service_end),
      proposed_at: iso(row.proposed_at),
    })),
  };
}
