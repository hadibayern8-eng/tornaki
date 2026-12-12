import { sql } from 'kysely';
import {
  CURRENT_CATALOG,
  addMonths,
  addTermMonths,
  addonProration,
  invoiceTotals,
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
  boundaryCalendar,
  bumpVersion,
  conflict,
  hasUncertainAttempt,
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
import { loadEffectiveEntitlement, statusForPurchase } from './effective.js';
import { createInvoice, voidInvoice, type NewLine } from './invoices.js';
import { liveSlots, type Guard } from './subscriptions.js';

/**
 * Server-side quotes for paid changes: additional shops, term extensions and upgrades
 * (docs/product/billing.md, invariant 10, and revision R9 for extensions with a scheduled
 * shop removal). Split from subscriptions.ts in the phase 02 review (finding 6).
 */
export type QuoteKind = 'addon' | 'extension' | 'upgrade';

export interface QuoteRequest {
  actorUserId: string;
  retailerId: string;
  kind: QuoteKind;
  /** Extension: 3 or 12. Upgrade: the fresh term (1, 3 or 12). */
  term?: TermMonths;
  plan?: PlanCode;
  count?: number;
  /**
   * Extension while a shop removal is scheduled (R9): true keeps those shops (committing the
   * quote cancels the removals); false confirms the removals and extends only the other shops.
   * Required when a removal is scheduled; ignored otherwise.
   */
  keepScheduledRemovals?: boolean;
  guard?: Guard;
}

/** What the owner is told about a scheduled removal before extending (R9). */
export interface QuoteRemoval {
  slotId: string;
  shopId: string | null;
  removalEffectiveAt: string;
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
  /** Extension only (R9). */
  extensionStart?: string;
  /** Slot ids the extension pays for (the included shop is the base line). */
  coveredSlotIds?: string[];
  scheduledRemovals?: QuoteRemoval[];
  /** The owner's choice: keep the shops (cancel removals) or confirm the removals. */
  removalChoice?: 'keep' | 'confirm' | null;
}

async function purchaseGuard(trx: Trx, deps: BillingDeps, sub: SubscriptionRow, kind: QuoteKind) {
  // Judge by the effective state, so a stale stored status never allows a purchase (finding 3).
  const view = await loadEffectiveEntitlement(trx, sub.retailer_id, deps.clock.now());
  blocked(
    purchaseBlockedReason(statusForPurchase(view), kind, await hasUncertainAttempt(trx, sub.retailer_id)),
  );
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
    await purchaseGuard(trx, deps, sub, input.kind);
    if (!sub.paid_through) throw conflict('subscription_inactive', 'The subscription is not active yet.');
    const current = await planById(trx, sub.plan_id);
    const lines: QuoteLine[] = [];
    let plan: PlanCode = current.code;
    let term: TermMonths | null = null;
    let count = 1;
    let newPaidThrough = sub.paid_through;
    const slots = await liveSlots(trx, sub.id);
    const extra: Partial<QuotePayload> = {};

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
      if (sub.cancel_at_period_end || sub.scheduled_plan_id) {
        throw conflict(
          'pending_change_must_be_resolved',
          'Keep or confirm the scheduled change before extending the term',
        );
      }
      const removals: QuoteRemoval[] = slots
        .filter((slot) => slot.status === 'removal_scheduled')
        .map((slot) => ({
          slotId: slot.id,
          shopId: slot.shop_id,
          removalEffectiveAt: (slot.removal_effective_at ?? sub.paid_through ?? now).toISOString(),
        }));
      if (removals.length > 0 && input.keepScheduledRemovals === undefined) {
        // R9: never decide for the owner. Show what is scheduled and ask.
        throw new BillingError(
          'removal_choice_required',
          409,
          'A shop is scheduled for removal. Keep it, or confirm the removal and extend the other shops.',
          { scheduledRemovals: removals, extensionStart: sub.paid_through.toISOString() },
        );
      }
      const keep = input.keepScheduledRemovals === true;
      term = input.term;
      // The same boundary arithmetic as the settlement: appended in the boundary's calendar.
      const start = sub.paid_through;
      const end = addTermMonths(start, term, await boundaryCalendar(trx, sub.id, start));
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
      // Confirmed removals are never charged beyond their removal date.
      const covered = slots.filter(
        (candidate) => candidate.kind === 'addon' && (candidate.status === 'active' || keep),
      );
      extra.extensionStart = start.toISOString();
      extra.coveredSlotIds = covered.map((slot) => slot.id);
      extra.scheduledRemovals = removals;
      extra.removalChoice = removals.length === 0 ? null : keep ? 'keep' : 'confirm';
      for (const slot of covered) {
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
      // Only an upgrade starts a new term length; an extension renews on the current term.
      term_months: input.kind === 'upgrade' && term ? term : sub.term_months,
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
      renewalTotalMinor:
        renewal.baseMinor +
        (addonsAfter + (extra.removalChoice === 'keep' ? (extra.scheduledRemovals?.length ?? 0) : 0)) *
          renewal.addonMinor,
      ...extra,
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
    await purchaseGuard(trx, deps, sub, quote.kind);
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

    let baseVersion = sub.version;
    if (payload.removalChoice === 'keep') {
      // R9 "keep": the owner chose to keep these shops, so their removal is cancelled now.
      for (const removal of payload.scheduledRemovals ?? []) {
        const kept = await trx
          .updateTable('subscription_slots')
          .set({ status: 'active', removal_effective_at: null })
          .where('id', '=', removal.slotId)
          .where('subscription_id', '=', sub.id)
          .where('status', '=', 'removal_scheduled')
          // Never after the removal took effect: that would rewrite the shop's coverage history.
          .where((eb) =>
            eb.or([eb('removal_effective_at', 'is', null), eb('removal_effective_at', '>', now)]),
          )
          .executeTakeFirst();
        if (Number(kept.numUpdatedRows) !== 1) {
          throw conflict('quote_stale', 'The scheduled removal changed. Request a new quote.');
        }
        await audit(trx, now, 'billing.shop_removal_reversed', input.retailerId, input.actorUserId, {
          slotId: removal.slotId,
          via: 'extension_quote',
        });
      }
      await bumpVersion(trx, sub.id, now);
      baseVersion += 1;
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
        baseSubscriptionVersion: baseVersion,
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
      removalChoice: payload.removalChoice ?? null,
    });
    return { invoiceId: invoice.id };
  });
}
