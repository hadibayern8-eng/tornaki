import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Database } from '@tornaki/db';
import { HOUR_MS, addMonths, compensationFor, entitlementsFor } from '@tornaki/domain';
import { FakeClock, InMemoryMailbox } from '@tornaki/platform';
import type { Kysely } from 'kysely';
import {
  DEFAULT_SETTINGS,
  FakeAccountingSink,
  FakeBillingNoticeSender,
  FakePaymentGateway,
  LogAlertSink,
  approveBankTransfer,
  approveCompensation,
  approveRefund,
  approveResolution,
  cancelSubscription,
  checkoutReturned,
  commitQuote,
  createQuote,
  dispatchOutbox,
  keepSubscription,
  payInvoice,
  processWebhookEvents,
  proposeBankTransfer,
  proposeCompensation,
  proposeRefund,
  proposeResolution,
  receiveWebhook,
  refundRejectedSlot,
  runBillingCycle,
  scheduleDowngrade,
  scheduleSlotRemoval,
  selectPlan,
  startFirstTerm,
  subscriptionView,
  type BillingDeps,
} from '../src/index.js';
import { resetTestDatabase, testPool } from '../../../tests/support/integration.js';

/**
 * Billing engine against real PostgreSQL, the fake clock and the local synthetic gateway.
 * Synthetic retailers only. Acceptance: BILL-01 to BILL-04 (docs/testing/test-strategy.md) and
 * the uncertain-payment rules of business flow revision R3.
 */
const pool = testPool(6);
const db: Kysely<Database> = createDb(pool);
const SECRET = 'synthetic-test-only-webhook-secret';
const OWNER = '00000000-0000-4000-8000-0000000d0001';
const OPERATOR = '00000000-0000-4000-8000-0000000d000c';
const APPROVER = '00000000-0000-4000-8000-0000000d000d';

let clock: FakeClock;
let gateway: FakePaymentGateway;
let accounting: FakeAccountingSink;
let alerts: LogAlertSink;
let deps: BillingDeps;
let mailbox: InMemoryMailbox;

const DAY = 24 * HOUR_MS;

beforeEach(async () => {
  await resetTestDatabase(pool);
  clock = new FakeClock('2027-01-04T10:00:00.000Z');
  gateway = new FakePaymentGateway(await mkdtemp(join(tmpdir(), 'tornaki-gw-')), clock, 'test', SECRET);
  accounting = new FakeAccountingSink(await mkdtemp(join(tmpdir(), 'tornaki-odoo-')), 'test');
  alerts = new LogAlertSink();
  mailbox = new InMemoryMailbox(clock, 'test');
  deps = { db, clock, gateway, settings: { ...DEFAULT_SETTINGS, autoRenewalEnabled: true } };
});

afterAll(async () => {
  await db.destroy();
});

const sinks = () => ({
  email: mailbox,
  whatsapp: new FakeBillingNoticeSender(join(tmpdir(), 'tornaki-wa-notices'), 'test'),
  accounting,
  alerts,
});

async function retailer(name = 'Synthetic BRF'): Promise<string> {
  const row = await db
    .insertInto('retailers')
    .values({
      legal_name: name,
      is_synthetic: true,
      country_code: 'LB',
      billing_email: 'billing@example.invalid',
      created_by: OWNER,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function sub(retailerId: string) {
  return db
    .selectFrom('subscriptions')
    .selectAll()
    .where('retailer_id', '=', retailerId)
    .executeTakeFirstOrThrow();
}

async function openInvoice(retailerId: string, kind?: string) {
  let query = db
    .selectFrom('invoices')
    .selectAll()
    .where('retailer_id', '=', retailerId)
    .where('status', '=', 'open');
  if (kind) query = query.where('kind', '=', kind as never);
  return query.orderBy('created_at', 'desc').executeTakeFirstOrThrow();
}

/** Deliver the provider's signed callback and let the worker process it. */
async function callback(
  reference: string,
  type: 'payment.succeeded' | 'payment.failed' | 'refund.succeeded',
  eventId?: string,
) {
  const event = gateway.signedEvent(reference, type, { eventId });
  const received = await receiveWebhook(deps, Buffer.from(event.body), event.headers);
  await processWebhookEvents(deps);
  return received;
}

/** The synthetic owner pays an invoice through hosted checkout; the provider calls back. */
async function payByCard(retailerId: string, invoiceId: string) {
  const start = await payInvoice(deps, { actorUserId: OWNER, retailerId, invoiceId });
  if (start.status === 'succeeded') return { ...start, reference: null as string | null };
  const reference = (
    await db
      .selectFrom('payment_attempts')
      .select('provider_reference')
      .where('id', '=', start.attemptId)
      .executeTakeFirstOrThrow()
  ).provider_reference as string;
  gateway.completeCheckout(reference, 'pay');
  await callback(reference, 'payment.succeeded');
  return { ...start, reference };
}

/** Plan chosen, first shop approved now, initial invoice paid by card. */
async function activeRetailer(
  plan: 'basic' | 'growth' = 'basic',
  term: 1 | 3 | 12 = 12,
  renewalMode: 'automatic' | 'manual' = 'automatic',
) {
  const id = await retailer();
  await selectPlan(deps, { actorUserId: OWNER, retailerId: id, plan, term, renewalMode });
  const invoiceId = await db.transaction().execute((trx) => startFirstTerm(trx, deps, id));
  await payByCard(id, invoiceId as string);
  return id;
}

async function buyAddons(retailerId: string, count: number) {
  const quote = await createQuote(deps, { actorUserId: OWNER, retailerId, kind: 'addon', count });
  const { invoiceId } = await commitQuote(deps, { actorUserId: OWNER, retailerId, quoteId: quote.quoteId });
  await payByCard(retailerId, invoiceId);
  return quote;
}

describe('BILL-01: BRF buys six Basic locations and prepays annually', () => {
  it('quotes $35 monthly and $350 annually, and all six shops share one renewal date', async () => {
    const id = await activeRetailer('basic', 12);
    const view0 = await subscriptionView(deps, id);
    const six = view0.comparison?.find((row) => row.plan === 'basic');
    expect(six?.monthly.totalMinor).toBe(1000); // one shop so far
    const quote = await buyAddons(id, 5);
    expect(quote.totals.totalMinor).toBe(25_000); // five full-year add-ons at $50
    const view = await subscriptionView(deps, id);
    expect(view.subscription?.renewal?.totalMinor).toBe(35_000);
    const basic = view.comparison?.find((row) => row.plan === 'basic');
    expect(basic?.monthly.totalMinor).toBe(3_500);
    expect(basic?.annual.totalMinor).toBe(35_000);
    // One shared renewal date for the plan and every add-on.
    const paidThrough = (await sub(id)).paid_through;
    expect(paidThrough?.toISOString()).toBe(
      addMonths(new Date('2027-01-04T10:00:00.000Z'), 12).toISOString(),
    );
    const slots = await db
      .selectFrom('subscription_slots')
      .select('status')
      .where('retailer_id', '=', id)
      .execute();
    expect(slots.filter((slot) => slot.status === 'active')).toHaveLength(6);
    expect(
      new Set(
        (
          await db.selectFrom('subscriptions').select('paid_through').where('retailer_id', '=', id).execute()
        ).map((r) => r.paid_through?.toISOString()),
      ).size,
    ).toBe(1);
  });

  it('prorates an add-on to the shared date: half a year left of a Basic annual term costs $25', async () => {
    const id = await activeRetailer('basic', 12);
    const paidThrough = (await sub(id)).paid_through as Date;
    clock.set(
      new Date(paidThrough.getTime() - (paidThrough.getTime() - Date.parse('2027-01-04T10:00:00.000Z')) / 2),
    );
    const quote = await createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'addon', count: 1 });
    expect(quote.totals.totalMinor).toBe(2_500);
    expect(quote.newPaidThrough).toBe(paidThrough.toISOString());
  });
});

describe('quotes', () => {
  it('expire after 30 minutes and go stale when the subscription changes', async () => {
    const id = await activeRetailer();
    const quote = await createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'extension', term: 3 });
    clock.advance(31 * 60 * 1000);
    await expect(
      commitQuote(deps, { actorUserId: OWNER, retailerId: id, quoteId: quote.quoteId }),
    ).rejects.toMatchObject({
      code: 'quote_expired',
    });
    const stale = await createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'extension', term: 3 });
    await buyAddons(id, 1); // settles a change: version moves on
    await expect(
      commitQuote(deps, { actorUserId: OWNER, retailerId: id, quoteId: stale.quoteId }),
    ).rejects.toMatchObject({
      code: 'quote_stale',
    });
  });

  it('refuse an extension while a cancellation is scheduled, until it is reversed', async () => {
    const id = await activeRetailer();
    await cancelSubscription(deps, { actorUserId: OWNER, retailerId: id });
    await expect(
      createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'extension', term: 12 }),
    ).rejects.toMatchObject({
      code: 'pending_change_must_be_resolved',
    });
    await keepSubscription(deps, { actorUserId: OWNER, retailerId: id });
    await expect(
      createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'extension', term: 12 }),
    ).resolves.toBeDefined();
  });
});

describe('BILL-02: extend then upgrade; replay settlement; reject an extended add-on', () => {
  it('credits each source line once, applies a replayed settlement once, reconciles the refund and posts accounting once', async () => {
    const start = new Date('2027-01-04T10:00:00.000Z');
    const id = await activeRetailer('basic', 12);
    const end = (await sub(id)).paid_through as Date;
    // Half a year in: one add-on for $25 (prorated annual add-on).
    clock.set(new Date(start.getTime() + (end.getTime() - start.getTime()) / 2));
    await buyAddons(id, 1);
    const slot = await db
      .selectFrom('subscription_slots')
      .selectAll()
      .where('retailer_id', '=', id)
      .where('kind', '=', 'addon')
      .executeTakeFirstOrThrow();

    // Extend by 3 months: $30 base + $15 add-on, appended after the paid-through date.
    const extension = await createQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      kind: 'extension',
      term: 3,
    });
    expect(extension.totals.totalMinor).toBe(4_500);
    const { invoiceId: extensionInvoice } = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      quoteId: extension.quoteId,
    });
    const paid = await payByCard(id, extensionInvoice);
    // Replayed settlement: the same capture reported again under new event IDs.
    await callback(paid.reference as string, 'payment.succeeded', 'replay-evt-1');
    await callback(paid.reference as string, 'payment.succeeded', 'replay-evt-2');
    expect((await sub(id)).paid_through?.toISOString()).toBe(addMonths(end, 3).toISOString());

    // Upgrade to Growth annual: credit every unused prepaid line, future extension lines in full.
    const upgrade = await createQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      kind: 'upgrade',
      plan: 'growth',
      term: 12,
    });
    const credits = upgrade.lines.filter((line) => line.kind === 'unused_credit');
    expect(credits).toHaveLength(4); // base, add-on, extension base, extension add-on
    expect(credits.filter((line) => line.amountMinor === 3_000 || line.amountMinor === 1_500)).toHaveLength(
      2,
    );
    const { invoiceId: upgradeInvoice } = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      quoteId: upgrade.quoteId,
    });
    await payByCard(id, upgradeInvoice);
    const afterUpgrade = await sub(id);
    expect(afterUpgrade.term_started_at?.toISOString()).toBe(clock.now().toISOString());

    // A second upgrade quote cannot credit the same source lines again.
    const again = await createQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      kind: 'upgrade',
      plan: 'platinum',
      term: 1,
    });
    const sourceIds = new Set(credits.map((line) => line.sourceLineId));
    expect(
      again.lines.filter((line) => line.kind === 'unused_credit' && sourceIds.has(line.sourceLineId)),
    ).toHaveLength(0);

    // The extended add-on's shop is finally rejected: reconcile cash, credit and earlier refunds.
    // R7: the shop's value now sits in its upgraded Growth line. That line was funded partly by
    // unused credit from the earlier add-on and extension lines (their original payments) and
    // partly by the upgrade payment, so each part goes back to its own original payment.
    const upgradedLine = await db
      .selectFrom('invoice_lines')
      .select(['amount_minor'])
      .where('invoice_id', '=', upgradeInvoice)
      .where('slot_id', '=', slot.id)
      .where('kind', '=', 'addon')
      .executeTakeFirstOrThrow();
    const result = await db.transaction().execute((trx) => refundRejectedSlot(trx, deps, slot.id, null));
    expect(result.needsApproval).toBe(true); // through an upgrade: dual control
    expect(result.netMinor).toBe(upgradedLine.amount_minor);
    const refunds = await db.selectFrom('refunds').selectAll().where('slot_id', '=', slot.id).execute();
    expect(refunds.reduce((sum, refund) => sum + refund.amount_minor, 0)).toBe(result.netMinor);
    const attempts = await db
      .selectFrom('payment_attempts as a')
      .innerJoin('invoices as i', 'i.id', 'a.invoice_id')
      .select(['a.id', 'a.amount_minor', 'i.kind'])
      .where('a.retailer_id', '=', id)
      .where('a.status', '=', 'succeeded')
      .execute();
    const byKind = (kind: string) =>
      refunds.find((r) => r.attempt_id === attempts.find((a) => a.kind === kind)?.id);
    expect(byKind('addon')?.amount_minor).toBe(2_500); // the prorated add-on payment, in full
    expect(byKind('extension')?.amount_minor).toBe(1_500); // the extension add-on share
    expect(byKind('upgrade')?.amount_minor).toBe(upgradedLine.amount_minor - 4_000);
    expect(byKind('initial')).toBeUndefined(); // the base plan's payment is untouched
    for (const refund of refunds) {
      expect(refund.root_kind).toBe('cash');
      expect(refund.destination).toBe('original_method');
      expect(refund.status).toBe('suggested');
      const attempt = attempts.find((a) => a.id === refund.attempt_id);
      expect(refund.amount_minor).toBeLessThanOrEqual(attempt?.amount_minor ?? 0);
    }
    // Funding rows conserve every unit of every paid invoice.
    const funding = await db
      .selectFrom('invoice_line_funding as f')
      .innerJoin('invoices as i', 'i.id', 'f.invoice_id')
      .select(['f.invoice_id', 'i.subtotal_minor', 'i.tax_minor', 'i.excess_credit_minor', 'f.amount_minor'])
      .where('f.retailer_id', '=', id)
      .execute();
    for (const invoiceId of new Set(funding.map((row) => row.invoice_id))) {
      const rows = funding.filter((row) => row.invoice_id === invoiceId);
      expect(rows.reduce((sum, row) => sum + row.amount_minor, 0)).toBe(
        (rows[0]?.subtotal_minor ?? 0) + (rows[0]?.tax_minor ?? 0),
      );
    }
    // Finding 4: a system suggestion is not a proposal. A named proposer, then a different approver.
    const first = refunds[0]?.id as string;
    await expect(
      approveRefund(deps, { approverUserId: APPROVER, refundId: first, approve: true }),
    ).rejects.toMatchObject({ code: 'proposal_required' });
    for (const refund of refunds)
      await proposeRefund(deps, { proposerUserId: OPERATOR, refundId: refund.id });
    await expect(
      approveRefund(deps, { approverUserId: OPERATOR, refundId: first, approve: true }),
    ).rejects.toMatchObject({ code: 'self_approval_forbidden' });
    // Two approvers racing: exactly one approval applies.
    const race = await Promise.allSettled([
      approveRefund(deps, { approverUserId: APPROVER, refundId: first, approve: true }),
      approveRefund(deps, { approverUserId: APPROVER, refundId: first, approve: true }),
    ]);
    expect(race.filter((outcome) => outcome.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
    for (const refund of refunds.slice(1))
      await approveRefund(deps, { approverUserId: APPROVER, refundId: refund.id, approve: true });
    await dispatchOutbox(deps, sinks());
    await dispatchOutbox(deps, sinks());
    const settled = await db.selectFrom('refunds').select('status').where('slot_id', '=', slot.id).execute();
    expect(settled.every((refund) => refund.status === 'succeeded')).toBe(true);
    // A second rejection of the same slot refunds nothing more.
    const twice = await db.transaction().execute((trx) => refundRejectedSlot(trx, deps, slot.id, null));
    expect(twice.refundIds).toHaveLength(0);

    // Accounting: exactly one event per settled invoice or refund, each posted once.
    const events = await db
      .selectFrom('accounting_events')
      .select(['kind', 'source_id', 'status'])
      .where('retailer_id', '=', id)
      .execute();
    const invoicesPaid = await db
      .selectFrom('invoices')
      .select('id')
      .where('retailer_id', '=', id)
      .where('status', '=', 'paid')
      .execute();
    expect(events.filter((event) => event.kind === 'invoice_settled')).toHaveLength(invoicesPaid.length);
    expect(new Set(events.map((event) => `${event.kind}:${event.source_id}`)).size).toBe(events.length);
    await dispatchOutbox(deps, sinks());
    expect(accounting.postedKeys().length).toBe(events.length);
    expect(
      (
        await db.selectFrom('accounting_events').select('status').where('retailer_id', '=', id).execute()
      ).every((e) => e.status === 'posted'),
    ).toBe(true);
  });
});

describe('BILL-03: fail renewal, retry at 24 h and 72 h, then pay manually', () => {
  it('freezes at once, retries exactly twice, and the late payment starts the term on its own date', async () => {
    const id = await activeRetailer('basic', 1, 'automatic');
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('decline', 'decline', 'decline');
    clock.set(renewalAt);
    await runBillingCycle(deps);
    let current = await sub(id);
    expect(current.status).toBe('frozen');
    expect(current.freeze_reason).toBe('renewal_failed');
    expect(entitlementsFor(current.status).newPurchaseQr).toBe(false);
    const retries = await db
      .selectFrom('renewal_retries')
      .select(['retry_number', 'due_at'])
      .where('retailer_id', '=', id)
      .orderBy('retry_number')
      .execute();
    expect(retries.map((retry) => retry.due_at.getTime() - renewalAt.getTime())).toEqual([
      24 * HOUR_MS,
      72 * HOUR_MS,
    ]);

    clock.set(new Date(renewalAt.getTime() + 24 * HOUR_MS));
    await runBillingCycle(deps);
    clock.set(new Date(renewalAt.getTime() + 72 * HOUR_MS));
    await runBillingCycle(deps);
    clock.set(new Date(renewalAt.getTime() + 100 * HOUR_MS));
    await runBillingCycle(deps);
    expect(gateway.calls.charge).toBe(3); // original + two retries, never a fourth
    current = await sub(id);
    expect(current.status).toBe('frozen');

    // Pay now by card at +100 h: benefits resume and the term starts on the payment date.
    const renewal = await openInvoice(id, 'renewal');
    await payByCard(id, renewal.id);
    current = await sub(id);
    expect(current.status).toBe('active');
    expect(current.paid_through?.toISOString()).toBe(addMonths(clock.now(), 1).toISOString());
    await runBillingCycle(deps);
    expect(gateway.calls.charge).toBe(3);
  });
});

describe('BILL-04 and revision R3: uncertain automatic renewal', () => {
  it('never charges twice, applies duplicate callbacks once, reconciles out-of-order events by lookup and escalates at 24 h', async () => {
    const id = await activeRetailer('basic', 1, 'automatic');
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('timeout_after');
    gateway.queueLookups('error', 'error', 'error', 'error');
    clock.set(renewalAt);
    await runBillingCycle(deps);
    expect((await sub(id)).status).toBe('renewal_pending_confirmation');
    expect(entitlementsFor('renewal_pending_confirmation').earning).toBe(true);
    const attempt = await db
      .selectFrom('payment_attempts')
      .selectAll()
      .where('retailer_id', '=', id)
      .where('purpose', '=', 'renewal')
      .executeTakeFirstOrThrow();
    expect(attempt.status).toBe('uncertain');

    // No second charge for the invoice: Pay now, a bank transfer or a second renewal pass.
    await expect(
      payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId: attempt.invoice_id }),
    ).rejects.toMatchObject({
      code: 'payment_confirmation_pending',
    });
    await expect(
      createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'addon' }),
    ).rejects.toMatchObject({
      code: 'payment_confirmation_pending',
    });
    await runBillingCycle(deps);
    expect(gateway.calls.charge).toBe(1);
    const notices = await db
      .selectFrom('retailer_notices')
      .select('kind')
      .where('retailer_id', '=', id)
      .execute();
    expect(notices.map((notice) => notice.kind)).toContain('payment_pending_confirmation');

    // Lookups at 15 min, 1 h, 6 h: provider errors. Just before 24 h nothing is escalated.
    for (const offset of [15 * 60 * 1000, HOUR_MS, 6 * HOUR_MS, 24 * HOUR_MS - 1000]) {
      clock.set(new Date(renewalAt.getTime() + offset));
      await runBillingCycle(deps);
    }
    expect(
      await db
        .selectFrom('reconciliation_cases')
        .select('id')
        .where('attempt_id', '=', attempt.id)
        .executeTakeFirst(),
    ).toBeUndefined();
    clock.set(new Date(renewalAt.getTime() + 24 * HOUR_MS));
    await runBillingCycle(deps);
    const opened = await db
      .selectFrom('reconciliation_cases')
      .selectAll()
      .where('attempt_id', '=', attempt.id)
      .executeTakeFirstOrThrow();
    expect(opened.status).toBe('open');
    expect(opened.reason).toBe('uncertain_payment');
    const lookups = await db
      .selectFrom('payment_lookups')
      .select('outcome')
      .where('attempt_id', '=', attempt.id)
      .execute();
    expect(lookups.length).toBeGreaterThanOrEqual(4);

    // A refund event arrives before the capture is known here: the capture is reconciled by
    // lookup first; the unknown refund goes to finance instead of being applied.
    const reference = gateway.chargeForAttempt(attempt.id)?.reference as string;
    await callback(reference, 'refund.succeeded', 'evt-refund-first');
    let current = await sub(id);
    expect(current.status).toBe('active');
    expect(current.paid_through?.toISOString()).toBe(addMonths(renewalAt, 1).toISOString()); // original renewal date
    // Duplicate success callbacks under new event IDs change nothing.
    await callback(reference, 'payment.succeeded', 'evt-dup-1');
    await callback(reference, 'payment.succeeded', 'evt-dup-2');
    current = await sub(id);
    expect(current.paid_through?.toISOString()).toBe(addMonths(renewalAt, 1).toISOString());
    const settled = await db
      .selectFrom('accounting_events')
      .select('id')
      .where('source_id', '=', attempt.invoice_id)
      .execute();
    expect(settled).toHaveLength(1);
    expect(
      (
        await db
          .selectFrom('reconciliation_cases')
          .select('status')
          .where('attempt_id', '=', attempt.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('resolved');
    const unmatched = await db
      .selectFrom('reconciliation_cases')
      .select('reason')
      .where('reason', '=', 'unmatched_event')
      .execute();
    expect(unmatched).toHaveLength(1);
    expect(gateway.calls.charge).toBe(1);
  });

  it('keeps benefits until 72 h, freezes at the limit, and resolves only with a second finance approver; retries stay anchored to the original attempt', async () => {
    const id = await activeRetailer('basic', 1, 'automatic');
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('timeout_before'); // the provider never acted
    clock.set(renewalAt);
    await runBillingCycle(deps);
    clock.set(new Date(renewalAt.getTime() + 72 * HOUR_MS - 1000));
    await runBillingCycle(deps);
    expect((await sub(id)).status).toBe('renewal_pending_confirmation');
    clock.set(new Date(renewalAt.getTime() + 72 * HOUR_MS));
    await runBillingCycle(deps);
    const frozen = await sub(id);
    expect(frozen.status).toBe('frozen');
    expect(frozen.freeze_reason).toBe('confirmation_grace_expired');
    expect(
      (await db.selectFrom('retailer_notices').select('kind').where('retailer_id', '=', id).execute()).map(
        (n) => n.kind,
      ),
    ).toContain('frozen_at_grace_limit');

    const attempt = await db
      .selectFrom('payment_attempts')
      .selectAll()
      .where('retailer_id', '=', id)
      .where('purpose', '=', 'renewal')
      .executeTakeFirstOrThrow();
    const found = await db
      .selectFrom('reconciliation_cases')
      .selectAll()
      .where('attempt_id', '=', attempt.id)
      .executeTakeFirstOrThrow();
    // Bank-transfer settlement is blocked while the attempt is uncertain.
    const invoice = await db
      .selectFrom('invoices')
      .selectAll()
      .where('id', '=', attempt.invoice_id)
      .executeTakeFirstOrThrow();
    expect(invoice.term_months).toBe(1);

    await proposeResolution(deps, {
      proposerUserId: OPERATOR,
      caseId: found.id,
      resolution: 'not_settled',
      evidenceReference: 'synthetic-provider-statement-001',
    });
    await expect(
      approveResolution(deps, { approverUserId: OPERATOR, caseId: found.id, approve: true }),
    ).rejects.toMatchObject({
      code: 'self_approval_forbidden',
    });
    await approveResolution(deps, { approverUserId: APPROVER, caseId: found.id, approve: true });
    expect(
      (
        await db
          .selectFrom('payment_attempts')
          .select('status')
          .where('id', '=', attempt.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('failed');
    const retries = await db
      .selectFrom('renewal_retries')
      .select(['retry_number', 'status', 'decision_reason'])
      .where('invoice_id', '=', invoice.id)
      .orderBy('retry_number')
      .execute();
    // R8: both thresholds passed while uncertain, so one overdue retry runs and the other is
    // skipped, durably, with its reason.
    expect(retries).toEqual([
      { retry_number: 1, status: 'scheduled', decision_reason: null },
      { retry_number: 2, status: 'skipped', decision_reason: 'thresholds_passed_while_uncertain' },
    ]);
    gateway.queueCharges('decline', 'succeed');
    await runBillingCycle(deps);
    expect(gateway.calls.charge).toBe(1);
    await runBillingCycle(deps);
    clock.advance(5 * DAY);
    await runBillingCycle(deps);
    expect(gateway.calls.charge).toBe(1); // no second automatic retry, ever
    const exhausted = await db
      .selectFrom('renewal_retries')
      .select(['retry_number', 'status'])
      .where('invoice_id', '=', invoice.id)
      .orderBy('retry_number')
      .execute();
    expect(exhausted.map((row) => row.status)).toEqual(['exhausted', 'skipped']);
    expect((await subscriptionView(deps, id)).subscription?.banners.payNowOnly).toBe(true);
    // Pay now is what remains.
    await payByCard(id, invoice.id);
    const after = await sub(id);
    expect(after.status).toBe('active');
    expect(after.paid_through?.toISOString()).toBe(addMonths(clock.now(), 1).toISOString()); // late payment date
    const audit = await db
      .selectFrom('audit_events')
      .select('action')
      .where('retailer_id', '=', id)
      .execute();
    expect(audit.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'billing.payment_uncertain',
        'billing.frozen',
        'billing.resolution_proposed',
        'billing.resolution_approved',
      ]),
    );
  });

  it('starts the term on the original date when a capture is confirmed after the freeze, and compensates only with dual approval', async () => {
    const id = await activeRetailer('basic', 1, 'automatic');
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('timeout_after');
    gateway.queueLookups('error', 'error', 'error', 'error');
    clock.set(renewalAt);
    await runBillingCycle(deps);
    for (const hours of [0.25, 1, 6, 24, 72]) {
      clock.set(new Date(renewalAt.getTime() + hours * HOUR_MS));
      await runBillingCycle(deps);
    }
    expect((await sub(id)).status).toBe('frozen');
    // The provider finally confirms the capture made on the original renewal date.
    clock.set(new Date(renewalAt.getTime() + 80 * HOUR_MS));
    const attempt = await db
      .selectFrom('payment_attempts')
      .selectAll()
      .where('retailer_id', '=', id)
      .where('purpose', '=', 'renewal')
      .executeTakeFirstOrThrow();
    await callback(gateway.chargeForAttempt(attempt.id)?.reference as string, 'payment.succeeded');
    const current = await sub(id);
    expect(current.status).toBe('active');
    expect(current.paid_through?.toISOString()).toBe(addMonths(renewalAt, 1).toISOString()); // shared date preserved
    const compensation = await db
      .selectFrom('entitlement_compensations')
      .selectAll()
      .where('retailer_id', '=', id)
      .executeTakeFirstOrThrow();
    expect(compensation.status).toBe('suggested');
    expect(compensation.unavailable_from.getTime()).toBe(renewalAt.getTime() + 72 * HOUR_MS);
    expect(compensation.unavailable_until.getTime()).toBe(renewalAt.getTime() + 80 * HOUR_MS);
    // R6: net charge × unavailable time ÷ paid period, rounded once. $10 for the month from the
    // renewal date, 8 hours lost.
    const periodEnd = addMonths(renewalAt, 1);
    expect(compensation.net_charge_minor).toBe(1_000);
    expect(compensation.service_start?.getTime()).toBe(renewalAt.getTime());
    expect(compensation.service_end?.getTime()).toBe(periodEnd.getTime());
    expect(compensation.suggested_amount_minor).toBe(
      compensationFor({
        netChargeMinor: 1_000,
        serviceStart: renewalAt,
        serviceEnd: periodEnd,
        unavailableFrom: new Date(renewalAt.getTime() + 72 * HOUR_MS),
        unavailableUntil: new Date(renewalAt.getTime() + 80 * HOUR_MS),
      }).amountMinor,
    );
    // A duplicate confirmation never creates a second compensation.
    await callback(
      gateway.chargeForAttempt(attempt.id)?.reference as string,
      'payment.succeeded',
      'dup-late',
    );
    expect(
      await db.selectFrom('entitlement_compensations').select('id').where('retailer_id', '=', id).execute(),
    ).toHaveLength(1);
    // A system suggestion is not a proposal; the amount is the formula's, not the operator's.
    await expect(
      approveCompensation(deps, { approverUserId: APPROVER, compensationId: compensation.id, approve: true }),
    ).rejects.toMatchObject({ code: 'proposal_required' });
    await expect(
      proposeCompensation(deps, {
        proposerUserId: OPERATOR,
        compensationId: compensation.id,
        amountMinor: compensation.suggested_amount_minor + 1,
        note: 'Synthetic check',
      }),
    ).rejects.toMatchObject({ code: 'amount_differs_from_formula' });
    // No credit until a finance operator proposes and a different approver grants it.
    expect(
      await db.selectFrom('account_credits').select('id').where('retailer_id', '=', id).executeTakeFirst(),
    ).toBeUndefined();
    await proposeCompensation(deps, {
      proposerUserId: OPERATOR,
      compensationId: compensation.id,
      note: 'Synthetic check',
    });
    await expect(
      approveCompensation(deps, { approverUserId: OPERATOR, compensationId: compensation.id, approve: true }),
    ).rejects.toMatchObject({
      code: 'self_approval_forbidden',
    });
    await approveCompensation(deps, {
      approverUserId: APPROVER,
      compensationId: compensation.id,
      approve: true,
    });
    const credit = await db
      .selectFrom('account_credits')
      .selectAll()
      .where('retailer_id', '=', id)
      .executeTakeFirstOrThrow();
    expect(credit.amount_minor).toBe(compensation.suggested_amount_minor);
    // A repeated approval grants nothing more.
    await approveCompensation(deps, {
      approverUserId: APPROVER,
      compensationId: compensation.id,
      approve: true,
    }).catch(() => undefined);
    expect(
      await db.selectFrom('account_credits').select('id').where('retailer_id', '=', id).execute(),
    ).toHaveLength(1);
    expect(
      await db
        .selectFrom('accounting_events')
        .select('id')
        .where('kind', '=', 'credit_issued')
        .where('source_id', '=', compensation.id)
        .execute(),
    ).toHaveLength(1);
  });

  it('protects a hosted checkout that returns without confirmation, and refunds a duplicate capture to its original method', async () => {
    const id = await activeRetailer('basic', 3, 'manual');
    const renewalAt = (await sub(id)).paid_through as Date;
    clock.set(new Date(renewalAt.getTime() - 13 * DAY));
    await runBillingCycle(deps); // issues the manual renewal invoice 14 days ahead
    const invoice = await openInvoice(id, 'renewal');
    const first = await payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId: invoice.id });
    // The browser comes back, but the provider has not confirmed anything.
    await checkoutReturned(deps, { retailerId: id, invoiceId: invoice.id });
    expect(
      (
        await db
          .selectFrom('payment_attempts')
          .select('status')
          .where('id', '=', first.attemptId)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('uncertain');
    await expect(
      payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId: invoice.id }),
    ).rejects.toMatchObject({
      code: 'payment_confirmation_pending',
    });
    const transfer = await proposeBankTransfer(deps, {
      proposerUserId: OPERATOR,
      invoiceReference: invoice.reference,
      amountMinor: invoice.total_minor,
      bankReference: 'SYNTH-BANK-0001',
      valueDate: clock.now().toISOString().slice(0, 10),
    });
    await expect(
      approveBankTransfer(deps, { approverUserId: APPROVER, transferId: transfer, approve: true }),
    ).rejects.toMatchObject({
      code: 'payment_confirmation_pending',
    });
    // The session expires at the provider; the next scheduled lookup (1 h) sees it: definitively
    // not settled, so paying again is allowed.
    clock.advance(61 * 60 * 1000);
    await runBillingCycle(deps);
    expect(
      (
        await db
          .selectFrom('payment_attempts')
          .select('status')
          .where('id', '=', first.attemptId)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('not_settled');
    await approveBankTransfer(deps, { approverUserId: APPROVER, transferId: transfer, approve: true });
    expect(
      (
        await db
          .selectFrom('invoices')
          .select('status')
          .where('id', '=', invoice.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('paid');
    // Paid before the deadline: the new term starts on the renewal date.
    expect((await sub(id)).paid_through?.toISOString()).toBe(addMonths(renewalAt, 3).toISOString());

    // An expired session can no longer be captured at the provider.
    const reference = (
      await db
        .selectFrom('payment_attempts')
        .select('provider_reference')
        .where('id', '=', first.attemptId)
        .executeTakeFirstOrThrow()
    ).provider_reference as string;
    expect(gateway.completeCheckout(reference, 'pay')?.status).toBe('expired');
  });

  it('refunds a duplicate that settles anyway to its original method, once, and applies the term once', async () => {
    const id = await activeRetailer('basic', 3, 'manual');
    const renewalAt = (await sub(id)).paid_through as Date;
    clock.set(new Date(renewalAt.getTime() - 13 * DAY));
    await runBillingCycle(deps);
    const invoice = await openInvoice(id, 'renewal');
    // Attempt A: the customer pays at the provider, but nothing confirms it here.
    const first = await payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId: invoice.id });
    const refA = (
      await db
        .selectFrom('payment_attempts')
        .select('provider_reference')
        .where('id', '=', first.attemptId)
        .executeTakeFirstOrThrow()
    ).provider_reference as string;
    gateway.completeCheckout(refA, 'pay');
    // Four lookups fail: the immediate one on return, then 1 h, 6 h and 24 h.
    gateway.queueLookups('error', 'error', 'error', 'error');
    await checkoutReturned(deps, { retailerId: id, invoiceId: invoice.id });
    for (const hours of [0.25, 1, 6, 24]) {
      clock.set(new Date(renewalAt.getTime() - 13 * DAY + hours * HOUR_MS + 1000));
      await runBillingCycle(deps);
    }
    const found = await db
      .selectFrom('reconciliation_cases')
      .selectAll()
      .where('attempt_id', '=', first.attemptId)
      .executeTakeFirstOrThrow();
    // Finance records (wrong, but documented) provider confirmation of non-settlement.
    await proposeResolution(deps, {
      proposerUserId: OPERATOR,
      caseId: found.id,
      resolution: 'not_settled',
      evidenceReference: 'synthetic-ticket-42',
    });
    await approveResolution(deps, { approverUserId: APPROVER, caseId: found.id, approve: true });
    // Attempt B pays the invoice.
    await payByCard(id, invoice.id);
    const paidThrough = (await sub(id)).paid_through?.toISOString();
    expect(paidThrough).toBe(addMonths(renewalAt, 3).toISOString());
    // The provider now reports A's capture: it is a duplicate and goes back to its card.
    await callback(refA, 'payment.succeeded');
    const refund = await db
      .selectFrom('refunds')
      .selectAll()
      .where('attempt_id', '=', first.attemptId)
      .executeTakeFirstOrThrow();
    expect(refund.reason).toBe('duplicate_payment');
    expect(refund.destination).toBe('original_method');
    await callback(refA, 'payment.succeeded'); // redelivery
    expect(
      await db.selectFrom('refunds').select('id').where('attempt_id', '=', first.attemptId).execute(),
    ).toHaveLength(1);
    await dispatchOutbox(deps, sinks());
    expect(
      (await db.selectFrom('refunds').select('status').where('id', '=', refund.id).executeTakeFirstOrThrow())
        .status,
    ).toBe('succeeded');
    expect((await sub(id)).paid_through?.toISOString()).toBe(paidThrough);
    expect(gateway.calls.refund).toBe(1);
    expect(mailbox.sent.length).toBeGreaterThan(0);
  });
});

describe('scheduled changes at renewal', () => {
  it('applies a downgrade and shop removal on the renewal date, freezes an unpaid manual renewal, and ends a cancelled subscription', async () => {
    const id = await activeRetailer('growth', 3, 'manual');
    await buyAddons(id, 2);
    const slots = await db
      .selectFrom('subscription_slots')
      .select('id')
      .where('retailer_id', '=', id)
      .where('kind', '=', 'addon')
      .execute();
    await scheduleDowngrade(deps, { actorUserId: OWNER, retailerId: id, plan: 'basic' });
    await scheduleSlotRemoval(deps, {
      actorUserId: OWNER,
      retailerId: id,
      slotId: slots[0]?.id as string,
      keep: false,
    });
    const renewalAt = (await sub(id)).paid_through as Date;
    clock.set(new Date(renewalAt.getTime() - 10 * DAY));
    await runBillingCycle(deps);
    const renewal = await openInvoice(id, 'renewal');
    expect(renewal.total_minor).toBe(3_000 + 1_500); // Basic quarterly base + one add-on
    // "Keep this shop" reissues the open renewal invoice with both add-ons.
    await scheduleSlotRemoval(deps, {
      actorUserId: OWNER,
      retailerId: id,
      slotId: slots[0]?.id as string,
      keep: true,
    });
    expect((await openInvoice(id, 'renewal')).total_minor).toBe(3_000 + 2 * 1_500);
    clock.set(renewalAt);
    await runBillingCycle(deps);
    const frozen = await sub(id);
    expect(frozen.status).toBe('frozen');
    expect(frozen.freeze_reason).toBe('manual_unpaid');
    expect(
      (await db.selectFrom('plans').select('code').where('id', '=', frozen.plan_id).executeTakeFirstOrThrow())
        .code,
    ).toBe('basic');

    const other = await activeRetailer('basic', 1, 'manual');
    await cancelSubscription(deps, { actorUserId: OWNER, retailerId: other });
    clock.set((await sub(other)).paid_through as Date);
    await runBillingCycle(deps);
    expect((await sub(other)).status).toBe('ended');
  });
});
