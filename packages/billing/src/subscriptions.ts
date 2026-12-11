import { sql } from 'kysely';
import {
  CURRENT_CATALOG,
  addMonths,
  addonProration,
  invoiceTotals,
  isDowngrade,
  isUpgrade,
  purchaseBlockedReason,
  termPrices,
  unusedCredits,
  type PlanCode,
  type TermMonths,
} from '@tornaki/domain';
import {
  BillingError,
  audit,
  bumpVersion,
  conflict,
  hasOpenAttempt,
  hasUncertainAttempt,
  lockSubscription,
  marketFor,
  notFound,
  planByCode,
  planById,
  requireSubscription,
  termOf,
  type BillingDeps,
  type SubscriptionRow,
  type Trx,
} from './context.js';
import { createInvoice, voidInvoice, type NewLine } from './invoices.js';

/** Authorization recheck run first inside the command's own transaction (docs/decisions/0006, point 5). */
export type Guard = (trx: Trx) => Promise<void>;

/**
 * Choose plan, term and renewal mode before the first shop is approved (business flow, Choose a
 * plan). Nothing is charged: the first term starts at the first shop approval. Creates the
 * subscription and its included shop slot on first use.
 */
export async function selectPlan(
  deps: BillingDeps,
  input: {
    actorUserId: string;
    retailerId: string;
    plan: PlanCode;
    term: TermMonths;
    renewalMode: 'automatic' | 'manual';
    guard?: Guard;
  },
): Promise<void> {
  const now = deps.clock.now();
  if (input.renewalMode === 'automatic' && !automaticOffered(deps)) {
    throw conflict('automatic_renewal_unavailable', 'Automatic renewal is not offered for this account yet');
  }
  await deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const market = await marketFor(trx, input.retailerId);
    if (!market?.billing_supported) {
      throw conflict('billing_not_supported', 'Billing is not yet available in this country');
    }
    const plan = await planByCode(trx, input.plan, CURRENT_CATALOG.version);
    const existing = await lockSubscription(trx, input.retailerId);
    if (existing && existing.status !== 'awaiting_approval') {
      throw conflict(
        'plan_change_needs_quote',
        'Change the plan of an active subscription through an upgrade or downgrade',
      );
    }
    if (existing) {
      await trx
        .updateTable('subscriptions')
        .set({ plan_id: plan.id, term_months: input.term, renewal_mode: input.renewalMode, updated_at: now })
        .where('id', '=', existing.id)
        .execute();
      await bumpVersion(trx, existing.id, now);
    } else {
      const sub = await trx
        .insertInto('subscriptions')
        .values({
          retailer_id: input.retailerId,
          plan_id: plan.id,
          term_months: input.term,
          renewal_mode: input.renewalMode,
          status: 'awaiting_approval',
          created_at: now,
          updated_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('subscription_slots')
        .values({
          retailer_id: input.retailerId,
          subscription_id: sub.id,
          kind: 'included',
          status: 'pending_payment',
          created_at: now,
        })
        .execute();
    }
    await audit(trx, now, 'billing.plan_selected', input.retailerId, input.actorUserId, {
      plan: input.plan,
      term: input.term,
      renewalMode: input.renewalMode,
    });
  });
}

export function automaticOffered(deps: BillingDeps): boolean {
  return deps.settings.autoRenewalEnabled && deps.gateway.supportsStoredMethodRenewal;
}

/**
 * The first shop passed verification: the first paid term begins now (business flow: billing
 * begins on the approval date) and its invoice is due. Called inside the reviewer's decision
 * transaction, so approval and billing start commit together.
 */
export async function startFirstTerm(
  trx: Trx,
  deps: BillingDeps,
  retailerId: string,
): Promise<string | null> {
  const now = deps.clock.now();
  const sub = await lockSubscription(trx, retailerId);
  if (!sub || sub.status !== 'awaiting_approval') return null;
  const plan = await planById(trx, sub.plan_id);
  const term = termOf(sub.term_months);
  const end = addMonths(now, term);
  const prices = termPrices(plan.code, term);
  await trx
    .updateTable('subscriptions')
    .set({ status: 'awaiting_initial_payment', term_started_at: now, updated_at: now })
    .where('id', '=', sub.id)
    .execute();
  const invoice = await createInvoice(trx, now, {
    subscription: { ...sub, status: 'awaiting_initial_payment', term_started_at: now },
    kind: 'initial',
    plan,
    termMonths: term,
    lines: [{ kind: 'base', planId: plan.id, start: now, end, amountMinor: prices.baseMinor }],
    serviceStart: now,
    serviceEnd: end,
    dueAt: now,
    applyAccountCredit: true,
  });
  await bumpVersion(trx, sub.id, now);
  await audit(trx, now, 'billing.first_term_started', retailerId, null, { invoiceId: invoice.id, term });
  return invoice.id;
}

export type QuoteKind = 'addon' | 'extension' | 'upgrade';

export interface QuoteRequest {
  actorUserId: string;
  retailerId: string;
  kind: QuoteKind;
  /** Extension: 3 or 12. Upgrade: the fresh term (1, 3 or 12). */
  term?: TermMonths;
  plan?: PlanCode;
  count?: number;
  guard?: Guard;
}

export interface QuoteLine {
  kind: 'base' | 'addon' | 'unused_credit';
  slotId: string | null;
  plan: PlanCode;
  start: string;
  end: string;
  amountMinor: number;
  sourceLineId: string | null;
  /** For new add-on slots: their position in this purchase. */
  newSlot?: number;
}

export interface QuotePayload {
  kind: QuoteKind;
  plan: PlanCode;
  term: TermMonths | null;
  count: number;
  lines: QuoteLine[];
  totals: ReturnType<typeof invoiceTotals>;
  currentPaidThrough: string;
  newPaidThrough: string;
  renewalTotalMinor: number;
}

async function liveSlots(trx: Trx, subscriptionId: string) {
  return trx
    .selectFrom('subscription_slots')
    .selectAll()
    .where('subscription_id', '=', subscriptionId)
    .where('status', 'in', ['active', 'removal_scheduled'])
    .orderBy('created_at')
    .execute();
}

/** Lines still prepaid (base and add-on lines of paid invoices not already credited). */
async function prepaidLines(trx: Trx, subscriptionId: string) {
  const { rows } = await sql<{
    id: string;
    kind: 'base' | 'addon';
    slot_id: string | null;
    service_start: Date;
    service_end: Date;
    amount_minor: number;
  }>`
    SELECT l.id, l.kind, l.slot_id, l.service_start, l.service_end, l.amount_minor
    FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
    WHERE i.subscription_id = ${subscriptionId} AND i.status = 'paid' AND l.active
      AND l.kind IN ('base', 'addon')
      AND NOT EXISTS (SELECT 1 FROM invoice_lines c WHERE c.source_line_id = l.id AND c.active)
      AND (l.slot_id IS NULL OR EXISTS (
        SELECT 1 FROM subscription_slots s WHERE s.id = l.slot_id AND s.status IN ('active', 'removal_scheduled')))
    ORDER BY l.service_start, l.id`.execute(trx);
  return rows;
}

async function livePeriods(trx: Trx, subscriptionId: string) {
  const rows = await trx
    .selectFrom('covered_periods as p')
    .innerJoin('plans as pl', 'pl.id', 'p.plan_id')
    .select(['p.starts_at', 'p.ends_at', 'p.term_months', 'pl.code'])
    .where('p.subscription_id', '=', subscriptionId)
    .where('p.superseded_at', 'is', null)
    .orderBy('p.starts_at')
    .execute();
  return rows.map((row) => ({
    start: row.starts_at,
    end: row.ends_at,
    term: termOf(row.term_months),
    plan: row.code,
  }));
}

/** The next renewal bill across every shop that will still be subscribed then. */
export async function renewalTotal(trx: Trx, sub: SubscriptionRow): Promise<number> {
  const plan = await planById(trx, sub.scheduled_plan_id ?? sub.plan_id);
  const slots = await liveSlots(trx, sub.id);
  const addons = slots.filter((slot) => slot.kind === 'addon' && slot.status === 'active').length;
  const prices = termPrices(plan.code, termOf(sub.term_months));
  return prices.baseMinor + addons * prices.addonMinor;
}

function blocked(reason: string | null): void {
  if (!reason) return;
  const messages: Record<string, string> = {
    payment_confirmation_pending: 'A payment is awaiting confirmation. Purchases wait until it resolves.',
    subscription_frozen: 'Benefits are frozen. Pay the open renewal first.',
    subscription_inactive: 'The subscription is not active yet.',
  };
  throw conflict(reason, messages[reason] ?? 'Not allowed now');
}

/**
 * Build a server-side quote (docs/product/billing.md, invariant 10). The quote binds to the
 * subscription version and expires; prices, credits and dates are never taken from the client.
 */
export async function createQuote(deps: BillingDeps, input: QuoteRequest) {
  const now = deps.clock.now();
  return deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const sub = await requireSubscription(trx, input.retailerId);
    blocked(purchaseBlockedReason(sub.status, input.kind, await hasUncertainAttempt(trx, input.retailerId)));
    if (!sub.paid_through) throw conflict('subscription_inactive', 'The subscription is not active yet.');
    const current = await planById(trx, sub.plan_id);
    const lines: QuoteLine[] = [];
    let plan: PlanCode = current.code;
    let term: TermMonths | null = null;
    let count = 1;
    let newPaidThrough = sub.paid_through;
    const slots = await liveSlots(trx, sub.id);

    if (input.kind === 'addon') {
      count = input.count ?? 1;
      if (!Number.isInteger(count) || count < 1 || count > 50)
        throw new BillingError('invalid_request', 400, 'Add 1 to 50 shops');
      const periods = await livePeriods(trx, sub.id);
      const prorated = addonProration(periods, now);
      for (let index = 0; index < count; index += 1) {
        for (const line of prorated) {
          lines.push({
            kind: 'addon',
            slotId: null,
            plan: current.code,
            start: line.start.toISOString(),
            end: line.end.toISOString(),
            amountMinor: line.amountMinor,
            sourceLineId: null,
            newSlot: index,
          });
        }
      }
    } else if (input.kind === 'extension') {
      if (input.term !== 3 && input.term !== 12)
        throw new BillingError('invalid_request', 400, 'Extend by 3 or 12 months');
      const pendingRemoval = slots.some((slot) => slot.status === 'removal_scheduled');
      if (sub.cancel_at_period_end || sub.scheduled_plan_id || pendingRemoval) {
        throw conflict(
          'pending_change_must_be_resolved',
          'Keep or confirm the scheduled change before extending the term',
        );
      }
      term = input.term;
      const start = sub.paid_through;
      const end = addMonths(start, term);
      const prices = termPrices(current.code, term);
      lines.push({
        kind: 'base',
        slotId: null,
        plan: current.code,
        start: start.toISOString(),
        end: end.toISOString(),
        amountMinor: prices.baseMinor,
        sourceLineId: null,
      });
      for (const slot of slots.filter((candidate) => candidate.kind === 'addon')) {
        lines.push({
          kind: 'addon',
          slotId: slot.id,
          plan: current.code,
          start: start.toISOString(),
          end: end.toISOString(),
          amountMinor: prices.addonMinor,
          sourceLineId: null,
        });
      }
      newPaidThrough = end;
    } else {
      if (!input.plan || !input.term)
        throw new BillingError('invalid_request', 400, 'Choose the higher plan and a term');
      if (!isUpgrade(current.code, input.plan))
        throw conflict('not_an_upgrade', 'Choose a higher plan, or schedule a downgrade');
      plan = input.plan;
      term = input.term;
      const end = addMonths(now, term);
      const prices = termPrices(plan, term);
      lines.push({
        kind: 'base',
        slotId: null,
        plan,
        start: now.toISOString(),
        end: end.toISOString(),
        amountMinor: prices.baseMinor,
        sourceLineId: null,
      });
      for (const slot of slots.filter((candidate) => candidate.kind === 'addon')) {
        lines.push({
          kind: 'addon',
          slotId: slot.id,
          plan,
          start: now.toISOString(),
          end: end.toISOString(),
          amountMinor: prices.addonMinor,
          sourceLineId: null,
        });
      }
      const prepaid = await prepaidLines(trx, sub.id);
      const credits = unusedCredits(
        prepaid.map((line) => ({
          id: line.id,
          start: line.service_start,
          end: line.service_end,
          amountMinor: line.amount_minor,
        })),
        now,
      );
      for (const credit of credits) {
        const source = prepaid.find((line) => line.id === credit.sourceLineId);
        lines.push({
          kind: 'unused_credit',
          slotId: source?.slot_id ?? null,
          plan: current.code,
          start: credit.start.toISOString(),
          end: credit.end.toISOString(),
          amountMinor: credit.amountMinor,
          sourceLineId: credit.sourceLineId,
        });
      }
      newPaidThrough = end;
    }

    const charges = lines
      .filter((line) => line.kind !== 'unused_credit')
      .reduce((sum, line) => sum + line.amountMinor, 0);
    const unused = lines
      .filter((line) => line.kind === 'unused_credit')
      .reduce((sum, line) => sum + line.amountMinor, 0);
    const market = await marketFor(trx, input.retailerId);
    const available = await trx
      .selectFrom('account_credits')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('remaining_minor'), sql<number>`0`).as('total'))
      .where('retailer_id', '=', input.retailerId)
      .executeTakeFirstOrThrow();
    const totals = invoiceTotals({
      chargesMinor: charges,
      unusedCreditMinor: unused,
      accountCreditAvailableMinor: Number(available.total),
      taxRateBps: market?.tax_rate_bps ?? 0,
    });
    const futureSub = {
      ...sub,
      plan_id: (await planByCode(trx, plan, CURRENT_CATALOG.version)).id,
      term_months: term ?? sub.term_months,
    };
    const addonsAfter =
      slots.filter((slot) => slot.kind === 'addon' && slot.status === 'active').length +
      (input.kind === 'addon' ? count : 0);
    const renewal = termPrices(plan, termOf(futureSub.term_months));
    const payload: QuotePayload = {
      kind: input.kind,
      plan,
      term,
      count,
      lines,
      totals,
      currentPaidThrough: sub.paid_through.toISOString(),
      newPaidThrough: newPaidThrough.toISOString(),
      renewalTotalMinor: renewal.baseMinor + addonsAfter * renewal.addonMinor,
    };
    const quote = await trx
      .insertInto('quotes')
      .values({
        retailer_id: input.retailerId,
        subscription_id: sub.id,
        kind: input.kind,
        status: 'open',
        payload: JSON.stringify(payload),
        total_minor: totals.totalMinor,
        currency: current.currency,
        catalog_version: CURRENT_CATALOG.version,
        subscription_version: sub.version,
        created_by: input.actorUserId,
        created_at: now,
        expires_at: new Date(now.getTime() + deps.settings.quoteTtlMs),
      })
      .returning(['id', 'expires_at'])
      .executeTakeFirstOrThrow();
    return { quoteId: quote.id, expiresAt: quote.expires_at, currency: current.currency, ...payload };
  });
}

/**
 * Commit a quote: create its invoice (and pending add-on slots). Payment is then started with
 * payInvoice; the change itself applies only on confirmed settlement. Refused when the quote has
 * expired or the subscription changed since it was computed.
 */
export async function commitQuote(
  deps: BillingDeps,
  input: { actorUserId: string; retailerId: string; quoteId: string; guard?: Guard },
): Promise<{ invoiceId: string }> {
  const now = deps.clock.now();
  return deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const sub = await requireSubscription(trx, input.retailerId);
    const quote = await trx
      .selectFrom('quotes')
      .selectAll()
      .where('id', '=', input.quoteId)
      .where('retailer_id', '=', input.retailerId)
      .forUpdate()
      .executeTakeFirst();
    if (!quote) throw notFound('quote_not_found', 'No such quote');
    if (quote.status === 'committed') {
      const existing = await trx
        .selectFrom('invoices')
        .select('id')
        .where('quote_id', '=', quote.id)
        .executeTakeFirstOrThrow();
      return { invoiceId: existing.id };
    }
    if (quote.status === 'expired' || quote.expires_at.getTime() <= now.getTime()) {
      await trx
        .updateTable('quotes')
        .set({ status: 'expired' })
        .where('id', '=', quote.id)
        .where('status', '=', 'open')
        .execute();
      throw conflict('quote_expired', 'This quote has expired. Request a new one.');
    }
    if (quote.subscription_version !== sub.version) {
      throw conflict('quote_stale', 'The subscription changed since this quote. Request a new one.');
    }
    blocked(purchaseBlockedReason(sub.status, quote.kind, await hasUncertainAttempt(trx, input.retailerId)));
    const payload = quote.payload as QuotePayload;

    // At most one open change invoice: replace an unpaid one that has no payment in flight.
    const openChange = await trx
      .selectFrom('invoices')
      .select('id')
      .where('subscription_id', '=', sub.id)
      .where('status', '=', 'open')
      .where('kind', 'in', ['addon', 'extension', 'upgrade'])
      .executeTakeFirst();
    if (openChange) {
      const inFlight = await trx
        .selectFrom('payment_attempts')
        .select('id')
        .where('invoice_id', '=', openChange.id)
        .where('status', 'in', ['created', 'pending', 'uncertain'])
        .executeTakeFirst();
      if (inFlight)
        throw conflict('payment_confirmation_pending', 'A payment for another change is still in progress.');
      await voidInvoice(trx, now, openChange.id, 'replaced');
    }

    const plan = await planByCode(trx, payload.plan, quote.catalog_version);
    const newSlots: string[] = [];
    for (let index = 0; index < (quote.kind === 'addon' ? payload.count : 0); index += 1) {
      const slot = await trx
        .insertInto('subscription_slots')
        .values({
          retailer_id: input.retailerId,
          subscription_id: sub.id,
          kind: 'addon',
          status: 'pending_payment',
          created_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      newSlots.push(slot.id);
    }
    const lines: NewLine[] = payload.lines.map((line) => ({
      kind: line.kind,
      slotId: line.newSlot !== undefined ? (newSlots[line.newSlot] ?? null) : line.slotId,
      planId: line.kind === 'unused_credit' ? sub.plan_id : plan.id,
      start: new Date(line.start),
      end: new Date(line.end),
      amountMinor: line.amountMinor,
      sourceLineId: line.sourceLineId,
    }));
    let invoice;
    try {
      invoice = await createInvoice(trx, now, {
        subscription: sub,
        kind: quote.kind,
        plan,
        termMonths: payload.term,
        lines,
        quoteId: quote.id,
        baseSubscriptionVersion: sub.version,
        serviceStart: new Date(lines[0]?.start ?? now),
        serviceEnd: new Date(payload.newPaidThrough),
        dueAt: now,
        applyAccountCredit: true,
      });
    } catch (error) {
      if ((error as { code?: string; constraint?: string }).constraint === 'invoice_lines_credit_once_key') {
        throw conflict('quote_stale', 'Credit for these lines was already used. Request a new quote.');
      }
      throw error;
    }
    if (invoice.total_minor !== quote.total_minor)
      throw conflict('quote_stale', 'Prices changed. Request a new quote.');
    await trx
      .updateTable('quotes')
      .set({ status: 'committed', committed_at: now })
      .where('id', '=', quote.id)
      .execute();
    await audit(trx, now, 'billing.quote_committed', input.retailerId, input.actorUserId, {
      quoteId: quote.id,
      invoiceId: invoice.id,
      kind: quote.kind,
    });
    return { invoiceId: invoice.id };
  });
}

async function ownerChange(
  deps: BillingDeps,
  input: { actorUserId: string; retailerId: string; guard?: Guard },
  action: string,
  change: (
    trx: Trx,
    sub: SubscriptionRow,
    now: Date,
  ) => Promise<Record<string, string | number | boolean | null>>,
): Promise<void> {
  const now = deps.clock.now();
  await deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const sub = await requireSubscription(trx, input.retailerId);
    if (!['active', 'frozen', 'renewal_pending_confirmation'].includes(sub.status)) {
      throw conflict('subscription_inactive', 'The subscription is not active.');
    }
    const details = await change(trx, sub, now);
    await refreshOpenRenewalInvoice(trx, deps, sub.retailer_id);
    await audit(trx, now, action, input.retailerId, input.actorUserId, details);
  });
}

/** Schedule a downgrade for the next renewal date; reversible before it (business flow). */
export async function scheduleDowngrade(
  deps: BillingDeps,
  input: { actorUserId: string; retailerId: string; plan: PlanCode; guard?: Guard },
) {
  await ownerChange(deps, input, 'billing.downgrade_scheduled', async (trx, sub) => {
    const current = await planById(trx, sub.plan_id);
    if (!isDowngrade(current.code, input.plan)) throw conflict('not_a_downgrade', 'Choose a lower plan');
    const target = await planByCode(trx, input.plan, CURRENT_CATALOG.version);
    await trx
      .updateTable('subscriptions')
      .set({ scheduled_plan_id: target.id })
      .where('id', '=', sub.id)
      .execute();
    return { plan: input.plan, effectiveAt: sub.paid_through?.toISOString() ?? null };
  });
}

export async function keepPlan(
  deps: BillingDeps,
  input: { actorUserId: string; retailerId: string; guard?: Guard },
) {
  await ownerChange(deps, input, 'billing.downgrade_reversed', async (trx, sub) => {
    await trx
      .updateTable('subscriptions')
      .set({ scheduled_plan_id: null })
      .where('id', '=', sub.id)
      .execute();
    return {};
  });
}

/** Cancel: renewal turns off now; every shop keeps access through the paid term. */
export async function cancelSubscription(
  deps: BillingDeps,
  input: { actorUserId: string; retailerId: string; guard?: Guard },
) {
  await ownerChange(deps, input, 'billing.cancellation_scheduled', async (trx, sub) => {
    if (await hasOpenAttempt(trx, sub.retailer_id)) {
      throw conflict(
        'payment_confirmation_pending',
        'A payment is awaiting confirmation. Try again once it resolves.',
      );
    }
    await trx
      .updateTable('subscriptions')
      .set({ cancel_at_period_end: true })
      .where('id', '=', sub.id)
      .execute();
    return { effectiveAt: sub.paid_through?.toISOString() ?? null };
  });
}

/** "Keep subscription": reverse a cancellation before the paid term ends; no charge that day. */
export async function keepSubscription(
  deps: BillingDeps,
  input: { actorUserId: string; retailerId: string; guard?: Guard },
) {
  await ownerChange(deps, input, 'billing.cancellation_reversed', async (trx, sub) => {
    await trx
      .updateTable('subscriptions')
      .set({ cancel_at_period_end: false })
      .where('id', '=', sub.id)
      .execute();
    return {};
  });
}

/** Remove an additional shop at the next renewal; it stays active through its paid term. */
export async function scheduleSlotRemoval(
  deps: BillingDeps,
  input: { actorUserId: string; retailerId: string; slotId: string; keep: boolean; guard?: Guard },
) {
  await ownerChange(
    deps,
    input,
    input.keep ? 'billing.shop_removal_reversed' : 'billing.shop_removal_scheduled',
    async (trx, sub) => {
      const slot = await trx
        .selectFrom('subscription_slots')
        .selectAll()
        .where('id', '=', input.slotId)
        .where('subscription_id', '=', sub.id)
        .forUpdate()
        .executeTakeFirst();
      if (!slot || slot.kind !== 'addon') throw notFound('slot_not_found', 'No such additional shop');
      const from = input.keep ? 'removal_scheduled' : 'active';
      if (slot.status !== from)
        throw conflict('slot_state_changed', 'This shop is not in a state that allows this change');
      await trx
        .updateTable('subscription_slots')
        .set({ status: input.keep ? 'active' : 'removal_scheduled' })
        .where('id', '=', slot.id)
        .execute();
      return { slotId: slot.id };
    },
  );
}

export async function setRenewalMode(
  deps: BillingDeps,
  input: { actorUserId: string; retailerId: string; mode: 'automatic' | 'manual'; guard?: Guard },
) {
  if (input.mode === 'automatic' && !automaticOffered(deps)) {
    throw conflict('automatic_renewal_unavailable', 'Automatic renewal is not offered for this account yet');
  }
  const now = deps.clock.now();
  await deps.db.transaction().execute(async (trx) => {
    await input.guard?.(trx);
    const sub = await requireSubscription(trx, input.retailerId);
    if (
      input.mode === 'automatic' &&
      sub.payment_method_id === null &&
      sub.status !== 'awaiting_approval' &&
      sub.status !== 'awaiting_initial_payment'
    ) {
      throw conflict(
        'payment_method_required',
        'Pay once by card with "Charge me automatically" to save a card first',
      );
    }
    await trx
      .updateTable('subscriptions')
      .set({ renewal_mode: input.mode, updated_at: now })
      .where('id', '=', sub.id)
      .execute();
    await audit(trx, now, 'billing.renewal_mode_changed', input.retailerId, input.actorUserId, {
      mode: input.mode,
    });
  });
}

/**
 * Keep an open manual renewal invoice in step with scheduled changes: void and reissue it when
 * nothing is being paid against it; a cancellation simply voids it.
 */
export async function refreshOpenRenewalInvoice(
  trx: Trx,
  deps: BillingDeps,
  retailerId: string,
): Promise<void> {
  const now = deps.clock.now();
  const sub = await lockSubscription(trx, retailerId);
  if (!sub) return;
  const open = await trx
    .selectFrom('invoices')
    .selectAll()
    .where('subscription_id', '=', sub.id)
    .where('kind', '=', 'renewal')
    .where('status', '=', 'open')
    .executeTakeFirst();
  if (!open || open.renewal_for === null || sub.paid_through === null) return;
  if (open.renewal_for.getTime() !== sub.paid_through.getTime()) return;
  const inFlight = await trx
    .selectFrom('payment_attempts')
    .select('id')
    .where('invoice_id', '=', open.id)
    .where('status', 'in', ['created', 'pending', 'uncertain'])
    .executeTakeFirst();
  if (inFlight)
    throw conflict(
      'payment_confirmation_pending',
      'A renewal payment is in progress. Try again once it resolves.',
    );
  await voidInvoice(trx, now, open.id, 'schedule_changed');
  if (!sub.cancel_at_period_end) await issueRenewalInvoice(trx, deps, sub);
}

/** Create the renewal invoice for the current paid-through date, using any scheduled plan. */
export async function issueRenewalInvoice(trx: Trx, deps: BillingDeps, sub: SubscriptionRow) {
  const now = deps.clock.now();
  if (!sub.paid_through) throw new Error('No paid term to renew');
  const plan = await planById(trx, sub.scheduled_plan_id ?? sub.plan_id);
  const term = termOf(sub.term_months);
  const start = sub.paid_through;
  const end = addMonths(start, term);
  const prices = termPrices(plan.code, term);
  const slots = await liveSlots(trx, sub.id);
  const lines: NewLine[] = [{ kind: 'base', planId: plan.id, start, end, amountMinor: prices.baseMinor }];
  for (const slot of slots.filter(
    (candidate) => candidate.kind === 'addon' && candidate.status === 'active',
  )) {
    lines.push({
      kind: 'addon',
      slotId: slot.id,
      planId: plan.id,
      start,
      end,
      amountMinor: prices.addonMinor,
    });
  }
  return createInvoice(trx, now, {
    subscription: sub,
    kind: 'renewal',
    plan,
    termMonths: term,
    lines,
    renewalFor: start,
    serviceStart: start,
    serviceEnd: end,
    dueAt: start,
    applyAccountCredit: true,
  });
}
