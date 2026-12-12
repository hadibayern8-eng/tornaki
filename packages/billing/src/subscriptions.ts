import {
  CURRENT_CATALOG,
  addMonths,
  addTermMonths,
  isDowngrade,
  termPrices,
  type PlanCode,
  type TermMonths,
} from '@tornaki/domain';
import {
  audit,
  boundaryCalendar,
  bumpVersion,
  conflict,
  hasOpenAttempt,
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
 * plan). Nothing is charged yet: the first term starts when the initial payment is confirmed
 * (revision R5). Creates the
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
 * The first shop passed verification: the initial invoice is now due. No term starts yet: the
 * first term begins on the date the payment is confirmed (revision R5), when settlement moves
 * the invoice's service period to the capture time. The dates here are a preview only. Called
 * inside the reviewer's decision transaction, so approval and the invoice commit together.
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
    .set({ status: 'awaiting_initial_payment', updated_at: now })
    .where('id', '=', sub.id)
    .execute();
  const invoice = await createInvoice(trx, now, {
    subscription: { ...sub, status: 'awaiting_initial_payment' },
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
  await audit(trx, now, 'billing.initial_invoice_due', retailerId, null, { invoiceId: invoice.id, term });
  return invoice.id;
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
    // Every scheduled change makes earlier quotes stale (R9: no quote may silently undo it).
    await bumpVersion(trx, sub.id, now);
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
      // A removal that has taken effect is history: keeping the shop then would rewrite when it
      // was covered (historical entitlement reads it). It can only be added again.
      if (
        input.keep &&
        slot.removal_effective_at &&
        slot.removal_effective_at.getTime() <= deps.clock.now().getTime()
      ) {
        throw conflict('removal_already_effective', 'This shop’s removal has already taken effect');
      }
      // The removal date is fixed when it is scheduled: the current renewal date (R9). A later
      // extension never moves it, so a confirmed removal is never charged beyond it.
      const removalAt = input.keep ? null : sub.paid_through;
      await trx
        .updateTable('subscription_slots')
        .set({ status: input.keep ? 'active' : 'removal_scheduled', removal_effective_at: removalAt })
        .where('id', '=', slot.id)
        .execute();
      return { slotId: slot.id, removalEffectiveAt: removalAt?.toISOString() ?? null };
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

export async function liveSlots(trx: Trx, subscriptionId: string) {
  return trx
    .selectFrom('subscription_slots')
    .selectAll()
    .where('subscription_id', '=', subscriptionId)
    .where('status', 'in', ['active', 'removal_scheduled'])
    .orderBy('created_at')
    .execute();
}

/** The next renewal bill across every shop that will still be subscribed then. */
export async function renewalTotal(trx: Trx, sub: SubscriptionRow): Promise<number> {
  const plan = await planById(trx, sub.scheduled_plan_id ?? sub.plan_id);
  const slots = await liveSlots(trx, sub.id);
  const addons = slots.filter((slot) => slot.kind === 'addon' && slot.status === 'active').length;
  const prices = termPrices(plan.code, termOf(sub.term_months));
  return prices.baseMinor + addons * prices.addonMinor;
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
  // An on-time renewal continues from the boundary in its calendar; a late payment re-dates the
  // invoice's service period at settlement.
  const start = sub.paid_through;
  const end = addTermMonths(start, term, await boundaryCalendar(trx, sub.id, start));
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
