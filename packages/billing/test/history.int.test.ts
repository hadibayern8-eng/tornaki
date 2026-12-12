import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, SYNTHETIC_TENANTS, type Database } from '@tornaki/db';
import { HOUR_MS } from '@tornaki/domain';
import { FakeClock } from '@tornaki/platform';
import type { Kysely } from 'kysely';
import {
  DEFAULT_SETTINGS,
  FakePaymentGateway,
  cancelSubscription,
  commitQuote,
  createQuote,
  loadEffectiveEntitlement,
  loadHistoricalEntitlement,
  payInvoice,
  processDueRenewals,
  failAttempt,
  lookupAndApply,
  processWebhookEvents,
  receiveWebhook,
  runBillingCycle,
  scheduleSlotRemoval,
  selectPlan,
  startFirstTerm,
  type BillingDeps,
} from '../src/index.js';
import { resetTestDatabase, testPool } from '../../../tests/support/integration.js';

/**
 * Historical entitlement (docs/decisions/0015): earning eligibility at a past purchase instant,
 * rebuilt from durable billing facts, distinct from what the retailer may do now. Real
 * PostgreSQL and the fake clock; synthetic retailer A and its seeded shops.
 */
const pool = testPool(6);
const db: Kysely<Database> = createDb(pool);
const OWNER = '00000000-0000-4000-8000-0000000d0001';
const A = SYNTHETIC_TENANTS.retailerA;
const SHOP1 = A.brands.cedarCup.shops.one.id;
const SHOP2 = A.brands.cedarCup.shops.two.id;
const SECRET = 'synthetic-test-only-webhook-secret-history';

let clock: FakeClock;
let deps: BillingDeps;
let gateway: FakePaymentGateway;

beforeEach(async () => {
  await resetTestDatabase(pool);
  clock = new FakeClock('2027-01-04T10:00:00.000Z');
  gateway = new FakePaymentGateway(await mkdtemp(join(tmpdir(), 'tornaki-hist-gw-')), clock, 'test', SECRET);
  deps = { db, clock, gateway, settings: { ...DEFAULT_SETTINGS, autoRenewalEnabled: true } };
});

afterAll(async () => {
  await db.destroy();
});

const at = (base: Date, hours: number) => new Date(base.getTime() + hours * HOUR_MS);
const history = (instant: Date, shopId?: string) => loadHistoricalEntitlement(db, A.id, instant, shopId);
const sub = () =>
  db.selectFrom('subscriptions').selectAll().where('retailer_id', '=', A.id).executeTakeFirstOrThrow();

async function payByCard(invoiceId: string) {
  const start = await payInvoice(deps, { actorUserId: OWNER, retailerId: A.id, invoiceId });
  if (start.status === 'succeeded') return;
  const { provider_reference: reference } = await db
    .selectFrom('payment_attempts')
    .select('provider_reference')
    .where('id', '=', start.attemptId)
    .executeTakeFirstOrThrow();
  gateway.completeCheckout(reference as string, 'pay');
  const event = gateway.signedEvent(reference as string, 'payment.succeeded');
  await receiveWebhook(deps, Buffer.from(event.body), event.headers);
  await processWebhookEvents(deps);
}

/** Retailer A pays its first term now; Cedar Cup shop 1 holds the included slot. */
async function activate(term: 1 | 3 | 12 = 1, mode: 'automatic' | 'manual' = 'manual') {
  await db
    .updateTable('retailers')
    .set({ country_code: 'LB', billing_email: 'a@example.invalid' })
    .where('id', '=', A.id)
    .execute();
  await selectPlan(deps, { actorUserId: OWNER, retailerId: A.id, plan: 'basic', term, renewalMode: mode });
  const invoiceId = (await db.transaction().execute((trx) => startFirstTerm(trx, deps, A.id))) as string;
  await payByCard(invoiceId);
  await db
    .updateTable('subscription_slots')
    .set({ shop_id: SHOP1 })
    .where('retailer_id', '=', A.id)
    .execute();
  await verifyShop(SHOP1);
  return (await sub()).paid_through as Date;
}

/** The seeded shops predate shops.activated_at: record their verification now, as review does. */
async function verifyShop(shopId: string, when = clock.now()) {
  await db
    .updateTable('shops')
    .set({ lifecycle_status: 'active', activated_at: when })
    .where('id', '=', shopId)
    .execute();
}

async function addShop2() {
  const quote = await createQuote(deps, { actorUserId: OWNER, retailerId: A.id, kind: 'addon', count: 1 });
  const { invoiceId } = await commitQuote(deps, {
    actorUserId: OWNER,
    retailerId: A.id,
    quoteId: quote.quoteId,
  });
  await payByCard(invoiceId);
  const slot = await db
    .selectFrom('subscription_slots')
    .select('id')
    .where('retailer_id', '=', A.id)
    .where('kind', '=', 'addon')
    .executeTakeFirstOrThrow();
  await db.updateTable('subscription_slots').set({ shop_id: SHOP2 }).where('id', '=', slot.id).execute();
  await verifyShop(SHOP2);
  return slot.id;
}

/** Pay on the hosted page now; the provider's confirmation is processed hours later. */
async function payConfirmedLater(invoiceId: string, hours: number) {
  const start = await payInvoice(deps, { actorUserId: OWNER, retailerId: A.id, invoiceId });
  const { provider_reference: reference } = await db
    .selectFrom('payment_attempts')
    .select('provider_reference')
    .where('id', '=', start.attemptId)
    .executeTakeFirstOrThrow();
  gateway.completeCheckout(reference as string, 'pay'); // captured now
  const capturedAt = clock.now();
  clock.set(at(capturedAt, hours));
  const event = gateway.signedEvent(reference as string, 'payment.succeeded');
  await receiveWebhook(deps, Buffer.from(event.body), event.headers);
  await processWebhookEvents(deps);
  return capturedAt;
}

describe('historical entitlement: paid coverage, activation, gaps and expiry', () => {
  it('a purchase during paid coverage stays eligible after the subscription expired; one before activation never was', async () => {
    const before = at(clock.now(), -1);
    const paidThrough = await activate(1);
    const during = at(clock.now(), 24);
    clock.set(at(paidThrough, 30 * 24)); // a month after expiry, worker never ran
    expect((await loadEffectiveEntitlement(db, A.id, clock.now())).state).toBe('lapsed');
    expect(await history(during, SHOP1)).toEqual({ status: 'eligible', basis: 'paid_coverage' });
    expect(await history(before, SHOP1)).toEqual({ status: 'ineligible', reason: 'benefits_unavailable' });
    expect(await history(at(paidThrough, 1), SHOP1)).toEqual({
      status: 'ineligible',
      reason: 'benefits_unavailable',
    });
  });

  it('a later renewal never covers the unpaid gap before it', async () => {
    const paidThrough = await activate(1, 'manual');
    clock.set(paidThrough);
    await runBillingCycle(deps); // manual renewal unpaid: frozen
    const gap = at(paidThrough, 24);
    expect(await history(gap)).toEqual({ status: 'ineligible', reason: 'subscription_frozen' });
    clock.set(at(paidThrough, 72));
    const renewal = await db
      .selectFrom('invoices')
      .select('id')
      .where('retailer_id', '=', A.id)
      .where('kind', '=', 'renewal')
      .executeTakeFirstOrThrow();
    await payByCard(renewal.id); // late: the new term starts now
    expect((await sub()).status).toBe('active');
    expect(await history(gap)).toEqual({ status: 'ineligible', reason: 'benefits_unavailable' });
    expect(await history(at(paidThrough, 73))).toMatchObject({ status: 'eligible' });
  });

  it('stacked prepaid periods and cancellation: covered through the last paid day, never after', async () => {
    const paidThrough = await activate(3, 'manual');
    const extension = await createQuote(deps, {
      actorUserId: OWNER,
      retailerId: A.id,
      kind: 'extension',
      term: 3,
    });
    const committed = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: A.id,
      quoteId: extension.quoteId,
    });
    await payByCard(committed.invoiceId);
    const extendedThrough = (await sub()).paid_through as Date;
    await cancelSubscription(deps, { actorUserId: OWNER, retailerId: A.id });
    expect(await history(at(paidThrough, 24))).toMatchObject({ status: 'eligible' }); // second, stacked period
    clock.set(at(extendedThrough, 24));
    await runBillingCycle(deps); // ended
    expect((await sub()).status).toBe('ended');
    expect(await history(at(extendedThrough, -1))).toMatchObject({ status: 'eligible' });
    expect(await history(at(extendedThrough, 1))).toEqual({
      status: 'ineligible',
      reason: 'benefits_unavailable',
    });
  });
});

describe('historical entitlement: shops', () => {
  it('a shop is covered from its paid slot until its removal took effect, judged at the purchase time', async () => {
    const paidThrough = await activate(3);
    const beforeSlot = at(clock.now(), 1);
    clock.set(at(clock.now(), 2));
    const slotId = await addShop2();
    await verifyShop(SHOP2, at(beforeSlot, -2)); // verified before its slot was paid
    expect(await history(beforeSlot, SHOP2)).toEqual({ status: 'ineligible', reason: 'shop_not_covered' });
    const covered = at(clock.now(), 24);
    await scheduleSlotRemoval(deps, { actorUserId: OWNER, retailerId: A.id, slotId, keep: false });
    // Before the removal date the shop was covered; after it, not.
    clock.set(at(paidThrough, 48));
    await runBillingCycle(deps);
    const slot = await db
      .selectFrom('subscription_slots')
      .selectAll()
      .where('id', '=', slotId)
      .executeTakeFirstOrThrow();
    expect(slot.status).toBe('removed');
    expect(await history(covered, SHOP2)).toEqual({ status: 'eligible', basis: 'paid_coverage' });
    expect(await history(at(paidThrough, 1), SHOP2)).toMatchObject({ status: 'ineligible' });
    // The shop that has no active slot today was still covered then.
    expect(await history(at(paidThrough, -1), SHOP2)).toMatchObject({ status: 'eligible' });
  });

  it('a shop is not covered before it was activated, and a removal that took effect cannot be undone', async () => {
    await activate(3);
    const slotId = await addShop2();
    const activatedAt = at(clock.now(), 5);
    await db.updateTable('shops').set({ activated_at: activatedAt }).where('id', '=', SHOP2).execute();
    expect(await history(at(clock.now(), 1), SHOP2)).toEqual({
      status: 'ineligible',
      reason: 'shop_not_active',
    });
    expect(await history(at(activatedAt, 1), SHOP2)).toMatchObject({ status: 'eligible' });
    await scheduleSlotRemoval(deps, { actorUserId: OWNER, retailerId: A.id, slotId, keep: false });
    const removalAt = (
      await db
        .selectFrom('subscription_slots')
        .select('removal_effective_at')
        .where('id', '=', slotId)
        .executeTakeFirstOrThrow()
    ).removal_effective_at as Date;
    clock.set(at(removalAt, 1)); // the worker has not run yet
    await expect(
      scheduleSlotRemoval(deps, { actorUserId: OWNER, retailerId: A.id, slotId, keep: true }),
    ).rejects.toMatchObject({ code: 'removal_already_effective' });
  });
});

describe('historical entitlement: renewal grace and confirmation', () => {
  /** An automatic monthly renewal whose charge times out at the renewal date. */
  async function uncertainRenewal(scenario: 'timeout_after' | 'timeout_before' = 'timeout_after') {
    const paidThrough = await activate(1, 'automatic');
    gateway.queueCharges(scenario);
    clock.set(paidThrough);
    await processDueRenewals(deps, 10);
    expect((await sub()).status).toBe('renewal_pending_confirmation');
    return paidThrough;
  }

  it('earning during the confirmation grace stays valid; after the 72 hours it was not', async () => {
    const renewal = await uncertainRenewal();
    clock.set(at(renewal, 100)); // still unresolved, worker stopped
    expect(await history(at(renewal, 10), SHOP1)).toEqual({
      status: 'eligible',
      basis: 'confirmation_grace',
    });
    expect(await history(at(renewal, 72), SHOP1)).toEqual({
      status: 'ineligible',
      reason: 'benefits_unavailable',
    });
  });

  it('a definitive failure during grace ends it; earning before the failure stays valid', async () => {
    const renewal = await uncertainRenewal('timeout_before'); // the provider never charged
    clock.set(at(renewal, 20));
    const attempt = await db
      .selectFrom('payment_attempts')
      .select('id')
      .where('retailer_id', '=', A.id)
      .where('status', '=', 'uncertain')
      .executeTakeFirstOrThrow();
    // The provider definitively reports the charge declined (as a callback or lookup would).
    expect(
      await db.transaction().execute((trx) => failAttempt(trx, deps, attempt.id, 'card_declined', 'lookup')),
    ).toBe('applied');
    expect((await sub()).status).toBe('frozen');
    expect(await history(at(renewal, 10), SHOP1)).toEqual({
      status: 'eligible',
      basis: 'confirmation_grace',
    });
    expect(await history(at(renewal, 30), SHOP1)).toEqual({
      status: 'ineligible',
      reason: 'subscription_frozen',
    });
  });

  it('a renewal confirmed after the grace changes the current term, not what was available meanwhile', async () => {
    const renewal = await uncertainRenewal();
    clock.set(at(renewal, 90)); // frozen at the grace limit by then
    const attempt = await db
      .selectFrom('payment_attempts')
      .select('id')
      .where('retailer_id', '=', A.id)
      .where('status', '=', 'uncertain')
      .executeTakeFirstOrThrow();
    // The provider had captured at the renewal date; the lookup confirms it now.
    expect(await lookupAndApply(deps, attempt.id)).toBe('succeeded');
    const after = await sub();
    expect(after.status).toBe('active');
    expect(after.term_started_at?.toISOString()).toBe(renewal.toISOString()); // on time: R
    expect(await history(at(renewal, 10), SHOP1)).toMatchObject({ basis: 'confirmation_grace' });
    expect(await history(at(renewal, 80), SHOP1)).toEqual({
      status: 'ineligible',
      reason: 'benefits_unavailable',
    });
    expect(await history(at(renewal, 91), SHOP1)).toEqual({ status: 'eligible', basis: 'paid_coverage' });
  });
});

describe('historical entitlement: upgrades and missing evidence', () => {
  it('an upgrade supersedes coverage from its settlement; the old plan still covered the time before', async () => {
    await activate(12);
    const before = at(clock.now(), 24);
    clock.set(at(clock.now(), 30 * 24));
    const quote = await createQuote(deps, {
      actorUserId: OWNER,
      retailerId: A.id,
      kind: 'upgrade',
      plan: 'growth',
      term: 12,
    });
    const { invoiceId } = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: A.id,
      quoteId: quote.quoteId,
    });
    await payByCard(invoiceId);
    const periods = await db
      .selectFrom('covered_periods')
      .selectAll()
      .where('retailer_id', '=', A.id)
      .execute();
    expect(periods.filter((period) => period.superseded_at !== null)).toHaveLength(1);
    expect(await history(before, SHOP1)).toEqual({ status: 'eligible', basis: 'paid_coverage' });
    expect(await history(at(clock.now(), 1), SHOP1)).toEqual({ status: 'eligible', basis: 'paid_coverage' });
    // Covered periods are history: they cannot be moved.
    await expect(
      db
        .updateTable('covered_periods')
        .set({ starts_at: new Date(0) })
        .where('retailer_id', '=', A.id)
        .execute(),
    ).rejects.toMatchObject({ constraint: 'covered_periods_history_immutable' });
  });

  it('returns unresolved, never invented coverage, when a needed fact is missing', async () => {
    await activate(12);
    const during = at(clock.now(), 24);
    // A period whose settlement is not recorded, and a removed slot without any end date.
    const subscription = await sub();
    const invoice = await db
      .insertInto('invoices')
      .values({
        retailer_id: A.id,
        subscription_id: subscription.id,
        reference: 'TK-2027-999999',
        kind: 'extension',
        status: 'open',
        currency: 'USD',
        plan_id: subscription.plan_id,
        term_months: 3,
        subtotal_minor: 3000,
        total_minor: 3000,
        due_at: clock.now(),
        created_at: clock.now(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const paidThrough = subscription.paid_through as Date;
    await db
      .insertInto('covered_periods')
      .values({
        retailer_id: A.id,
        subscription_id: subscription.id,
        plan_id: subscription.plan_id,
        term_months: 3,
        starts_at: paidThrough,
        ends_at: at(paidThrough, 90 * 24),
        source: 'extension',
        invoice_id: invoice.id,
      })
      .execute();
    expect(await history(at(paidThrough, 24))).toEqual({
      status: 'unresolved',
      reason: 'coverage_evidence_missing',
    });
    await db
      .updateTable('subscription_slots')
      .set({ status: 'removed' })
      .where('retailer_id', '=', A.id)
      .where('shop_id', '=', SHOP1)
      .execute();
    expect(await history(during, SHOP1)).toEqual({ status: 'unresolved', reason: 'shop_evidence_missing' });
  });
});

describe('historical entitlement: actual benefit activation (finding 3)', () => {
  it('a first payment captured before its confirmation covers nothing until the settlement', async () => {
    await db
      .updateTable('retailers')
      .set({ country_code: 'LB', billing_email: 'a@example.invalid' })
      .where('id', '=', A.id)
      .execute();
    await selectPlan(deps, {
      actorUserId: OWNER,
      retailerId: A.id,
      plan: 'basic',
      term: 1,
      renewalMode: 'manual',
    });
    const invoiceId = (await db.transaction().execute((trx) => startFirstTerm(trx, deps, A.id))) as string;
    await db
      .updateTable('subscription_slots')
      .set({ shop_id: SHOP1 })
      .where('retailer_id', '=', A.id)
      .execute();
    await verifyShop(SHOP1);
    const captured = await payConfirmedLater(invoiceId, 10);
    expect((await sub()).term_started_at?.toISOString()).toBe(captured.toISOString()); // R5: the capture
    expect(await history(at(captured, 5), SHOP1)).toEqual({
      status: 'ineligible',
      reason: 'benefits_unavailable',
    });
    expect(await history(at(captured, 10), SHOP1)).toEqual({ status: 'eligible', basis: 'paid_coverage' });
  });

  it('an add-on captured before its confirmation is not covered until its settlement activated it', async () => {
    await activate(3);
    await verifyShop(SHOP2, at(clock.now(), -1));
    const quote = await createQuote(deps, { actorUserId: OWNER, retailerId: A.id, kind: 'addon', count: 1 });
    const { invoiceId } = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: A.id,
      quoteId: quote.quoteId,
    });
    const slot = await db
      .selectFrom('subscription_slots')
      .select('id')
      .where('retailer_id', '=', A.id)
      .where('kind', '=', 'addon')
      .executeTakeFirstOrThrow();
    await db.updateTable('subscription_slots').set({ shop_id: SHOP2 }).where('id', '=', slot.id).execute();
    const captured = await payConfirmedLater(invoiceId, 10);
    const row = await db
      .selectFrom('subscription_slots')
      .selectAll()
      .where('id', '=', slot.id)
      .executeTakeFirstOrThrow();
    expect(row.subscribed_at?.toISOString()).toBe(captured.toISOString()); // the financial start
    expect(row.activated_at?.toISOString()).toBe(at(captured, 10).toISOString()); // benefits live
    expect(await history(at(captured, 5), SHOP2)).toEqual({
      status: 'ineligible',
      reason: 'shop_not_covered',
    });
    expect(await history(at(captured, 10), SHOP2)).toEqual({ status: 'eligible', basis: 'paid_coverage' });
    // The activation is a written-once fact.
    await expect(
      db
        .updateTable('subscription_slots')
        .set({ activated_at: captured })
        .where('id', '=', slot.id)
        .execute(),
    ).rejects.toMatchObject({ constraint: 'subscription_slots_history_immutable' });
  });

  it('a removed shop subscribed again is covered by each slot separately, never across the gap', async () => {
    const paidThrough = await activate(3, 'automatic');
    const first = await addShop2();
    await verifyShop(SHOP2, at(clock.now(), -1));
    await scheduleSlotRemoval(deps, { actorUserId: OWNER, retailerId: A.id, slotId: first, keep: false });
    clock.set(paidThrough);
    await runBillingCycle(deps); // renewed on time for the remaining shop; shop 2 removed at R
    expect((await sub()).status).toBe('active');
    const removed = await db
      .selectFrom('subscription_slots')
      .selectAll()
      .where('id', '=', first)
      .executeTakeFirstOrThrow();
    expect(removed.status).toBe('removed');
    clock.set(at(paidThrough, 10 * 24));
    // A new add-on slot later bound to the same shop (as a future re-subscription would).
    const quote = await createQuote(deps, { actorUserId: OWNER, retailerId: A.id, kind: 'addon', count: 1 });
    const { invoiceId } = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: A.id,
      quoteId: quote.quoteId,
    });
    const second = await db
      .selectFrom('subscription_slots')
      .select('id')
      .where('retailer_id', '=', A.id)
      .where('kind', '=', 'addon')
      .where('status', '=', 'pending_payment')
      .executeTakeFirstOrThrow();
    await db.updateTable('subscription_slots').set({ shop_id: SHOP2 }).where('id', '=', second.id).execute();
    const captured = await payConfirmedLater(invoiceId, 6);
    expect(await history(at(paidThrough, -1), SHOP2)).toMatchObject({ status: 'eligible' });
    expect(await history(paidThrough, SHOP2)).toEqual({ status: 'ineligible', reason: 'shop_not_covered' });
    expect(await history(at(paidThrough, 5 * 24), SHOP2)).toEqual({
      status: 'ineligible',
      reason: 'shop_not_covered',
    });
    expect(await history(at(captured, 1), SHOP2)).toEqual({
      status: 'ineligible',
      reason: 'shop_not_covered',
    });
    expect(await history(at(captured, 6), SHOP2)).toEqual({ status: 'eligible', basis: 'paid_coverage' });
  });

  it('a slot that went live without a recorded activation, or a shop without one, is unresolved', async () => {
    await activate(3);
    const subscription = await sub();
    // A slot written by an older release directly as live, without its activation time.
    await db
      .insertInto('subscription_slots')
      .values({
        retailer_id: A.id,
        subscription_id: subscription.id,
        kind: 'addon',
        shop_id: SHOP2,
        status: 'active',
        subscribed_at: clock.now(),
        created_at: clock.now(),
      })
      .execute();
    await verifyShop(SHOP2, at(clock.now(), -1));
    expect(await history(at(clock.now(), 1), SHOP2)).toEqual({
      status: 'unresolved',
      reason: 'shop_evidence_missing',
    });
    // Going live through an update always records an activation (the settling transaction's time
    // for a writer that does not set it), and never without the payment time.
    const pending = await db
      .insertInto('subscription_slots')
      .values({
        retailer_id: A.id,
        subscription_id: subscription.id,
        kind: 'addon',
        status: 'pending_payment',
        created_at: clock.now(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await expect(
      db.updateTable('subscription_slots').set({ status: 'active' }).where('id', '=', pending.id).execute(),
    ).rejects.toMatchObject({ constraint: 'subscription_slots_activation_recorded' });
    await db
      .updateTable('subscription_slots')
      .set({ status: 'active', subscribed_at: clock.now() })
      .where('id', '=', pending.id)
      .execute();
    const defaulted = await db
      .selectFrom('subscription_slots')
      .select('activated_at')
      .where('id', '=', pending.id)
      .executeTakeFirstOrThrow();
    expect(defaulted.activated_at).toBeInstanceOf(Date);
    // An active shop with no activation record cannot be judged; a never-activated one is not eligible.
    await db.updateTable('shops').set({ activated_at: null }).where('id', '=', SHOP1).execute();
    expect(await history(at(clock.now(), 1), SHOP1)).toEqual({
      status: 'unresolved',
      reason: 'shop_evidence_missing',
    });
    await db
      .updateTable('shops')
      .set({ lifecycle_status: 'pending_verification' })
      .where('id', '=', SHOP1)
      .execute();
    expect(await history(at(clock.now(), 1), SHOP1)).toEqual({
      status: 'ineligible',
      reason: 'shop_not_active',
    });
  });

  it('current and historical entitlement agree at the same committed state', async () => {
    const renewal = await activate(1, 'automatic');
    const agree = async () => {
      const now = clock.now();
      const current = await loadEffectiveEntitlement(db, A.id, now, SHOP1);
      const past = await history(now, SHOP1);
      expect(past.status === 'eligible').toBe(current.entitlements.earning && current.shopCovered === true);
    };
    await agree(); // active
    gateway.queueCharges('timeout_after');
    clock.set(renewal);
    await processDueRenewals(deps, 10);
    clock.set(at(renewal, 10));
    await agree(); // confirmation grace
    clock.set(at(renewal, 80));
    await agree(); // past the grace, worker not run yet
    await runBillingCycle(deps);
    await agree(); // frozen at the grace limit
  });
});

describe('historical entitlement: one consistent snapshot under concurrency (finding 3)', () => {
  it('concurrent settlement, upgrade and removal never expose a mixed state to a lookup', async () => {
    await activate(3);
    await verifyShop(SHOP2, at(clock.now(), -1));
    // Settlement of an add-on while lookups run.
    const quote = await createQuote(deps, { actorUserId: OWNER, retailerId: A.id, kind: 'addon', count: 1 });
    const { invoiceId } = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: A.id,
      quoteId: quote.quoteId,
    });
    const slot = await db
      .selectFrom('subscription_slots')
      .select('id')
      .where('retailer_id', '=', A.id)
      .where('kind', '=', 'addon')
      .executeTakeFirstOrThrow();
    await db.updateTable('subscription_slots').set({ shop_id: SHOP2 }).where('id', '=', slot.id).execute();
    const instant = clock.now();
    const lookups = () => Promise.all(Array.from({ length: 12 }, () => history(instant, SHOP2)));
    const [during] = await Promise.all([lookups(), payByCard(invoiceId)]);
    for (const result of during) {
      expect([
        JSON.stringify({ status: 'ineligible', reason: 'shop_not_covered' }),
        JSON.stringify({ status: 'eligible', basis: 'paid_coverage' }),
      ]).toContain(JSON.stringify(result));
    }
    expect(await history(instant, SHOP2)).toEqual({ status: 'eligible', basis: 'paid_coverage' });

    // An upgrade supersedes the periods and adds the new one in one transaction.
    clock.set(at(clock.now(), 24));
    const before = at(clock.now(), -1);
    const upgrade = await createQuote(deps, {
      actorUserId: OWNER,
      retailerId: A.id,
      kind: 'upgrade',
      plan: 'growth',
      term: 3,
    });
    const committed = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: A.id,
      quoteId: upgrade.quoteId,
    });
    const [afterUpgrade] = await Promise.all([
      Promise.all(Array.from({ length: 12 }, () => history(before, SHOP1))),
      payByCard(committed.invoiceId),
    ]);
    for (const result of afterUpgrade) expect(result).toEqual({ status: 'eligible', basis: 'paid_coverage' });

    // A removal taking effect while lookups for a later instant run.
    await scheduleSlotRemoval(deps, { actorUserId: OWNER, retailerId: A.id, slotId: slot.id, keep: false });
    const removal = (
      await db
        .selectFrom('subscription_slots')
        .select('removal_effective_at')
        .where('id', '=', slot.id)
        .executeTakeFirstOrThrow()
    ).removal_effective_at as Date;
    clock.set(at(removal, 1));
    const [whileRemoving] = await Promise.all([
      Promise.all(Array.from({ length: 12 }, () => history(at(removal, -1), SHOP2))),
      runBillingCycle(deps),
    ]);
    for (const result of whileRemoving)
      expect(result).toEqual({ status: 'eligible', basis: 'paid_coverage' });
    expect(await history(removal, SHOP2)).toMatchObject({ status: 'ineligible' });
  });
});
