import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Database } from '@tornaki/db';
import { HOUR_MS, addMonths, compensationFor, compensationForIntervals } from '@tornaki/domain';
import { FakeClock, InMemoryMailbox } from '@tornaki/platform';
import type { Kysely } from 'kysely';
import {
  DEFAULT_SETTINGS,
  FakeAccountingSink,
  FakeBillingNoticeSender,
  FakePaymentGateway,
  LogAlertSink,
  approveCompensation,
  approveRefund,
  approveResolution,
  commitQuote,
  createQuote,
  dispatchOutbox,
  failAttempt,
  issueRenewalInvoice,
  loadEffectiveEntitlement,
  markUncertain,
  payInvoice,
  processDueRenewals,
  processGraceLimits,
  processWebhookEvents,
  proposeCompensation,
  proposeRefund,
  proposeResolution,
  receiveWebhook,
  recordCompensation,
  recoverCreatedAttempts,
  refundRejectedSlot,
  runBillingCycle,
  scheduleSlotRemoval,
  selectPlan,
  settleAttempt,
  startFirstTerm,
  subscriptionView,
  type BillingDeps,
} from '../src/index.js';
import { resetTestDatabase, testPool } from '../../../tests/support/integration.js';

/**
 * Phase 02 independent-review corrections against real PostgreSQL, the fake clock and the local
 * synthetic gateway: owner decisions 8 to 12 (business-flow revisions R5 to R9) and findings 3
 * (effective entitlement), 4 (two-person finance control) and 5 (explicit gateway outcomes and
 * crash recovery). Synthetic retailers only; nothing leaves the machine.
 */
const pool = testPool(8);
const db: Kysely<Database> = createDb(pool);
const SECRET = 'synthetic-test-only-webhook-secret';
const OWNER = '00000000-0000-4000-8000-0000000d0001';
const OPERATOR = '00000000-0000-4000-8000-0000000d000c';
const APPROVER = '00000000-0000-4000-8000-0000000d000d';
const DAY = 24 * HOUR_MS;

let clock: FakeClock;
let gateway: FakePaymentGateway;
let accounting: FakeAccountingSink;
let deps: BillingDeps;

beforeEach(async () => {
  await resetTestDatabase(pool);
  clock = new FakeClock('2027-01-01T10:00:00.000Z');
  gateway = new FakePaymentGateway(await mkdtemp(join(tmpdir(), 'tornaki-gw-')), clock, 'test', SECRET);
  accounting = new FakeAccountingSink(await mkdtemp(join(tmpdir(), 'tornaki-odoo-')), 'test');
  deps = { db, clock, gateway, settings: { ...DEFAULT_SETTINGS, autoRenewalEnabled: true } };
});

afterAll(async () => {
  await db.destroy();
});

const sinks = () => ({
  email: new InMemoryMailbox(clock, 'test'),
  whatsapp: new FakeBillingNoticeSender(join(tmpdir(), 'tornaki-wa-notices'), 'test'),
  accounting,
  alerts: new LogAlertSink(),
});

async function retailer(): Promise<string> {
  const row = await db
    .insertInto('retailers')
    .values({
      legal_name: 'Synthetic Corrections Retailer',
      is_synthetic: true,
      country_code: 'LB',
      billing_email: 'billing@example.invalid',
      created_by: OWNER,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

const sub = (retailerId: string) =>
  db.selectFrom('subscriptions').selectAll().where('retailer_id', '=', retailerId).executeTakeFirstOrThrow();

async function callback(reference: string, type: 'payment.succeeded' | 'refund.succeeded', eventId?: string) {
  const event = gateway.signedEvent(reference, type, { eventId });
  await receiveWebhook(deps, Buffer.from(event.body), event.headers);
  await processWebhookEvents(deps);
}

async function referenceOf(attemptId: string): Promise<string> {
  const row = await db
    .selectFrom('payment_attempts')
    .select('provider_reference')
    .where('id', '=', attemptId)
    .executeTakeFirstOrThrow();
  return row.provider_reference as string;
}

async function payByCard(retailerId: string, invoiceId: string) {
  const start = await payInvoice(deps, { actorUserId: OWNER, retailerId, invoiceId });
  if (start.status === 'succeeded') return start;
  const reference = await referenceOf(start.attemptId);
  gateway.completeCheckout(reference, 'pay');
  await callback(reference, 'payment.succeeded');
  return start;
}

/** Plan chosen and first shop approved now; returns the initial invoice (unpaid). */
async function approvedRetailer(term: 1 | 3 | 12, mode: 'automatic' | 'manual' = 'automatic') {
  const id = await retailer();
  await selectPlan(deps, { actorUserId: OWNER, retailerId: id, plan: 'basic', term, renewalMode: mode });
  const invoiceId = (await db.transaction().execute((trx) => startFirstTerm(trx, deps, id))) as string;
  return { id, invoiceId };
}

async function activeRetailer(term: 1 | 3 | 12 = 12, mode: 'automatic' | 'manual' = 'automatic') {
  const { id, invoiceId } = await approvedRetailer(term, mode);
  await payByCard(id, invoiceId);
  return id;
}

async function buyAddons(retailerId: string, count: number) {
  const quote = await createQuote(deps, { actorUserId: OWNER, retailerId, kind: 'addon', count });
  const { invoiceId } = await commitQuote(deps, { actorUserId: OWNER, retailerId, quoteId: quote.quoteId });
  await payByCard(retailerId, invoiceId);
  return invoiceId;
}

const addonSlots = (retailerId: string) =>
  db
    .selectFrom('subscription_slots')
    .selectAll()
    .where('retailer_id', '=', retailerId)
    .where('kind', '=', 'addon')
    .orderBy('created_at')
    .orderBy('id')
    .execute();

describe('decision 11 (R5): the initial term starts on the successful payment date', () => {
  it('approved January 1 and paid January 21: the term runs January 21 to February 21', async () => {
    const { id, invoiceId } = await approvedRetailer(1, 'manual');
    let current = await sub(id);
    expect(current.status).toBe('awaiting_initial_payment');
    expect(current.term_started_at).toBeNull();
    expect(current.paid_through).toBeNull();
    const before = await loadEffectiveEntitlement(db, id, clock.now());
    expect(before.state).toBe('awaiting_initial_payment');
    expect(before.entitlements.earning).toBe(false);

    clock.set(new Date('2027-01-21T10:00:00.000Z'));
    await payByCard(id, invoiceId);
    current = await sub(id);
    expect(current.status).toBe('active');
    expect(current.term_started_at?.toISOString()).toBe('2027-01-21T10:00:00.000Z');
    expect(current.paid_through?.toISOString()).toBe('2027-02-21T10:00:00.000Z');
    const invoice = await db
      .selectFrom('invoices')
      .selectAll()
      .where('id', '=', invoiceId)
      .executeTakeFirstOrThrow();
    expect(invoice.service_start?.toISOString()).toBe('2027-01-21T10:00:00.000Z');
    expect(invoice.service_end?.toISOString()).toBe('2027-02-21T10:00:00.000Z');
    const lines = await db
      .selectFrom('invoice_lines')
      .selectAll()
      .where('invoice_id', '=', invoiceId)
      .execute();
    expect(lines.every((line) => line.service_start.toISOString() === '2027-01-21T10:00:00.000Z')).toBe(true);
    const periods = await db
      .selectFrom('covered_periods')
      .selectAll()
      .where('retailer_id', '=', id)
      .execute();
    expect(periods.map((p) => [p.starts_at.toISOString(), p.ends_at.toISOString()])).toEqual([
      ['2027-01-21T10:00:00.000Z', '2027-02-21T10:00:00.000Z'],
    ]);
    // Add-on proration and the renewal reminder follow the payment-based term.
    const quote = await createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'addon', count: 1 });
    expect(quote.newPaidThrough).toBe('2027-02-21T10:00:00.000Z');
    expect(quote.totals.totalMinor).toBe(500); // a full month of a $5 Basic add-on
    clock.set(new Date('2027-02-18T10:00:00.000Z'));
    await runBillingCycle(deps);
    const reminder = await db
      .selectFrom('renewal_reminders')
      .select('paid_through')
      .where('subscription_id', '=', current.id)
      .executeTakeFirstOrThrow();
    expect(reminder.paid_through.toISOString()).toBe('2027-02-21T10:00:00.000Z');
  });

  it('a confirmation arriving after the capture, and duplicate callbacks, start an annual term once at the capture time', async () => {
    const { id, invoiceId } = await approvedRetailer(12);
    clock.set(new Date('2027-01-31T08:00:00.000Z'));
    const start = await payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId });
    const reference = await referenceOf(start.attemptId);
    gateway.completeCheckout(reference, 'pay'); // captured at 08:00
    clock.advance(3 * HOUR_MS); // the provider tells us three hours later
    await callback(reference, 'payment.succeeded', 'late-1');
    await callback(reference, 'payment.succeeded', 'late-2');
    const current = await sub(id);
    expect(current.term_started_at?.toISOString()).toBe('2027-01-31T08:00:00.000Z');
    expect(current.paid_through?.toISOString()).toBe('2028-01-31T08:00:00.000Z');
    expect(
      await db.selectFrom('covered_periods').select('id').where('retailer_id', '=', id).execute(),
    ).toHaveLength(1);
  });

  it('a month-end payment ends a monthly term at the end of the next month', async () => {
    const { id, invoiceId } = await approvedRetailer(1);
    clock.set(new Date('2027-01-31T12:00:00.000Z'));
    await payByCard(id, invoiceId);
    expect((await sub(id)).paid_through?.toISOString()).toBe('2027-02-28T12:00:00.000Z');
  });
});

describe('decision 10 (R8): durable retry decisions', () => {
  it('concurrent workers and a restarted worker run each retry exactly once', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('decline', 'decline', 'decline', 'decline');
    const second = (): BillingDeps => ({ ...deps }); // a separate worker, no shared memory
    for (const offset of [0, DAY, 3 * DAY, 4 * DAY]) {
      clock.set(new Date(renewalAt.getTime() + offset));
      await Promise.all([runBillingCycle(deps), runBillingCycle(second()), runBillingCycle(second())]);
    }
    expect(gateway.calls.charge).toBe(3); // original plus two retries
    const retries = await db
      .selectFrom('renewal_retries')
      .select(['retry_number', 'status'])
      .where('retailer_id', '=', id)
      .orderBy('retry_number')
      .execute();
    expect(retries).toEqual([
      { retry_number: 1, status: 'done' },
      { retry_number: 2, status: 'exhausted' },
    ]);
    expect((await subscriptionView(deps, id)).subscription?.banners.payNowOnly).toBe(true);
  });

  it('never retries while a retry is uncertain; a failure resolved after the final threshold skips the rest', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('decline', 'timeout_before');
    const at = async (hours: number) => {
      clock.set(new Date(renewalAt.getTime() + hours * HOUR_MS));
      await runBillingCycle(deps);
    };
    await at(0);
    await at(24); // retry 1: no answer
    for (const hours of [24.25, 25, 30, 48, 72, 73]) await at(hours);
    expect(gateway.calls.charge).toBe(1); // retry 2 waited behind the uncertain retry 1
    const retry1 = await db
      .selectFrom('payment_attempts')
      .selectAll()
      .where('retailer_id', '=', id)
      .where('purpose', '=', 'renewal_retry')
      .executeTakeFirstOrThrow();
    expect(retry1.status).toBe('uncertain');
    const found = await db
      .selectFrom('reconciliation_cases')
      .selectAll()
      .where('attempt_id', '=', retry1.id)
      .executeTakeFirstOrThrow();
    clock.set(new Date(renewalAt.getTime() + 80 * HOUR_MS));
    await proposeResolution(deps, {
      proposerUserId: OPERATOR,
      caseId: found.id,
      resolution: 'not_settled',
      evidenceReference: 'synthetic-statement-r8',
    });
    await approveResolution(deps, { approverUserId: APPROVER, caseId: found.id, approve: true });
    await at(90);
    await at(200);
    expect(gateway.calls.charge).toBe(1);
    const retries = await db
      .selectFrom('renewal_retries')
      .select(['retry_number', 'status', 'decision_reason'])
      .where('retailer_id', '=', id)
      .orderBy('retry_number')
      .execute();
    expect(retries).toEqual([
      { retry_number: 1, status: 'exhausted', decision_reason: 'no_retry_left' },
      {
        retry_number: 2,
        status: 'skipped',
        decision_reason: 'final_threshold_passed_while_retry_unresolved',
      },
    ]);
  });

  it('a manual payment cancels the remaining retries', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('decline');
    clock.set(renewalAt);
    await runBillingCycle(deps);
    clock.set(new Date(renewalAt.getTime() + 2 * HOUR_MS));
    const renewal = await db
      .selectFrom('invoices')
      .select('id')
      .where('retailer_id', '=', id)
      .where('kind', '=', 'renewal')
      .executeTakeFirstOrThrow();
    await payByCard(id, renewal.id);
    for (const offset of [DAY, 3 * DAY]) {
      clock.set(new Date(renewalAt.getTime() + offset));
      await runBillingCycle(deps);
    }
    expect(gateway.calls.charge).toBe(1);
    const statuses = await db
      .selectFrom('renewal_retries')
      .select('status')
      .where('retailer_id', '=', id)
      .execute();
    expect(statuses.every((row) => row.status === 'cancelled')).toBe(true);
    // The late payment starts its own term (BILL-03 rule).
    expect((await sub(id)).paid_through?.toISOString()).toBe(
      addMonths(new Date(renewalAt.getTime() + 2 * HOUR_MS), 1).toISOString(),
    );
  });
});

describe('decision 12 (R9): extension with a scheduled shop removal', () => {
  async function withRemoval() {
    const id = await activeRetailer(12);
    await buyAddons(id, 2);
    const [leaving, staying] = await addonSlots(id);
    await scheduleSlotRemoval(deps, {
      actorUserId: OWNER,
      retailerId: id,
      slotId: leaving?.id as string,
      keep: false,
    });
    return { id, leaving: leaving?.id as string, staying: staying?.id as string };
  }

  it('asks the owner to choose, showing the removal date and extension start', async () => {
    const { id, leaving } = await withRemoval();
    const paidThrough = (await sub(id)).paid_through as Date;
    const slot = await db
      .selectFrom('subscription_slots')
      .selectAll()
      .where('id', '=', leaving)
      .executeTakeFirstOrThrow();
    expect(slot.removal_effective_at?.toISOString()).toBe(paidThrough.toISOString());
    await expect(
      createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'extension', term: 3 }),
    ).rejects.toMatchObject({
      code: 'removal_choice_required',
      status: 409,
      details: {
        extensionStart: paidThrough.toISOString(),
        scheduledRemovals: [
          expect.objectContaining({ slotId: leaving, removalEffectiveAt: paidThrough.toISOString() }),
        ],
      },
    });
  });

  it('keep: the removal is cancelled on commit and the shop is in the extension', async () => {
    const { id, leaving, staying } = await withRemoval();
    const paidThrough = (await sub(id)).paid_through as Date;
    const quote = await createQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      kind: 'extension',
      term: 3,
      keepScheduledRemovals: true,
    });
    expect(quote.removalChoice).toBe('keep');
    expect(new Set(quote.coveredSlotIds)).toEqual(new Set([leaving, staying]));
    expect(quote.totals.totalMinor).toBe(3_000 + 2 * 1_500);
    expect(quote.renewalTotalMinor).toBe(10_000 + 2 * 5_000);
    const { invoiceId } = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      quoteId: quote.quoteId,
    });
    const slot = await db
      .selectFrom('subscription_slots')
      .selectAll()
      .where('id', '=', leaving)
      .executeTakeFirstOrThrow();
    expect(slot.status).toBe('active');
    expect(slot.removal_effective_at).toBeNull();
    await payByCard(id, invoiceId);
    expect((await sub(id)).paid_through?.toISOString()).toBe(addMonths(paidThrough, 3).toISOString());
    const invoice = await db
      .selectFrom('invoices')
      .select('status')
      .where('id', '=', invoiceId)
      .executeTakeFirstOrThrow();
    expect(invoice.status).toBe('paid'); // not voided as stale by its own version change
  });

  it('confirm: only the remaining shops are extended; the leaving shop ends on its date and is never charged beyond it', async () => {
    const { id, leaving, staying } = await withRemoval();
    const oldPaidThrough = (await sub(id)).paid_through as Date;
    const quote = await createQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      kind: 'extension',
      term: 3,
      keepScheduledRemovals: false,
    });
    expect(quote.removalChoice).toBe('confirm');
    expect(quote.coveredSlotIds).toEqual([staying]);
    expect(quote.totals.totalMinor).toBe(3_000 + 1_500);
    const { invoiceId } = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      quoteId: quote.quoteId,
    });
    await payByCard(id, invoiceId);
    const lines = await db
      .selectFrom('invoice_lines')
      .select('slot_id')
      .where('invoice_id', '=', invoiceId)
      .execute();
    expect(lines.some((line) => line.slot_id === leaving)).toBe(false);

    clock.set(new Date(oldPaidThrough.getTime() - 1));
    await runBillingCycle(deps);
    expect(
      (
        await db
          .selectFrom('subscription_slots')
          .select('status')
          .where('id', '=', leaving)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('removal_scheduled');
    clock.set(oldPaidThrough);
    await runBillingCycle(deps);
    const removed = await db
      .selectFrom('subscription_slots')
      .selectAll()
      .where('id', '=', leaving)
      .executeTakeFirstOrThrow();
    expect(removed.status).toBe('removed');
    expect(removed.ended_at?.toISOString()).toBe(oldPaidThrough.toISOString());
    // The next renewal bills the base and the remaining shop only.
    const renewal = await db
      .transaction()
      .execute(async (trx) => issueRenewalInvoice(trx, deps, await sub(id)));
    expect(renewal.total_minor).toBe(10_000 + 5_000);
  });

  it('a quote goes stale when a removal is scheduled or reversed after it was made', async () => {
    const id = await activeRetailer(12);
    await buyAddons(id, 1);
    const [slot] = await addonSlots(id);
    const before = await createQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      kind: 'extension',
      term: 3,
    });
    await scheduleSlotRemoval(deps, {
      actorUserId: OWNER,
      retailerId: id,
      slotId: slot?.id as string,
      keep: false,
    });
    await expect(
      commitQuote(deps, { actorUserId: OWNER, retailerId: id, quoteId: before.quoteId }),
    ).rejects.toMatchObject({ code: 'quote_stale' });
    const confirm = await createQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      kind: 'extension',
      term: 3,
      keepScheduledRemovals: false,
    });
    await scheduleSlotRemoval(deps, {
      actorUserId: OWNER,
      retailerId: id,
      slotId: slot?.id as string,
      keep: true,
    });
    await expect(
      commitQuote(deps, { actorUserId: OWNER, retailerId: id, quoteId: confirm.quoteId }),
    ).rejects.toMatchObject({ code: 'quote_stale' });
    // Concurrent commits of one valid quote create one invoice.
    const fresh = await createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'extension', term: 3 });
    const both = await Promise.all([
      commitQuote(deps, { actorUserId: OWNER, retailerId: id, quoteId: fresh.quoteId }),
      commitQuote(deps, { actorUserId: OWNER, retailerId: id, quoteId: fresh.quoteId }),
    ]);
    expect(both[0].invoiceId).toBe(both[1].invoiceId);
  });
});

describe('finding 3: time-aware effective entitlement', () => {
  it('a stale active status grants nothing once paid coverage ends, even if the worker never ran', async () => {
    const id = await activeRetailer(1, 'manual');
    const paidThrough = (await sub(id)).paid_through as Date;
    clock.set(new Date(paidThrough.getTime() + HOUR_MS)); // no billing cycle runs
    expect((await sub(id)).status).toBe('active');
    const view = await loadEffectiveEntitlement(db, id, clock.now());
    expect(view.state).toBe('lapsed');
    expect(view.stale).toBe(true);
    expect(view.entitlements.earning).toBe(false);
    expect(view.entitlements.operationalStatus).toBe('frozen');
    await expect(
      createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'addon', count: 1 }),
    ).rejects.toMatchObject({ code: 'subscription_frozen' });
    expect((await subscriptionView(deps, id)).subscription?.banners.frozen).toBe(true);
  });

  it('grace lasts 72 hours from the renewal date with a qualifying uncertain attempt, then lapses without the worker', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('timeout_after');
    clock.set(renewalAt);
    await processDueRenewals(deps, 10);
    expect((await sub(id)).status).toBe('renewal_pending_confirmation');
    clock.set(new Date(renewalAt.getTime() + 72 * HOUR_MS - 1));
    expect((await loadEffectiveEntitlement(db, id, clock.now())).state).toBe('grace');
    clock.set(new Date(renewalAt.getTime() + 72 * HOUR_MS));
    const over = await loadEffectiveEntitlement(db, id, clock.now());
    expect(over.state).toBe('lapsed');
    expect(over.entitlements.publishing).toBe(false);
  });
});

describe('finding 5: explicit gateway outcomes and crash recovery', () => {
  it('a definitive rejection or a not-initiated checkout closes the attempt; a new payment may start', async () => {
    const { id, invoiceId } = await approvedRetailer(1);
    gateway.queueCheckouts('reject', 'unavailable');
    await expect(payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId })).rejects.toMatchObject({
      code: 'payment_unavailable',
    });
    await expect(payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId })).rejects.toMatchObject({
      code: 'payment_unavailable',
    });
    const closed = await db
      .selectFrom('payment_attempts')
      .select(['status', 'failure_code'])
      .where('invoice_id', '=', invoiceId)
      .orderBy('created_at')
      .execute();
    expect(closed).toEqual([
      { status: 'not_settled', failure_code: 'fake_rejected' },
      { status: 'not_settled', failure_code: 'gateway_unavailable_not_initiated' },
    ]);
    await payByCard(id, invoiceId);
    expect((await sub(id)).status).toBe('active');
  });

  it('a timeout or an exception after the request leaves the attempt uncertain: no second checkout', async () => {
    for (const scenario of ['timeout_after_create', 'throw'] as const) {
      const { id, invoiceId } = await approvedRetailer(1);
      gateway.queueCheckouts(scenario);
      await expect(payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId })).rejects.toMatchObject(
        {
          code: 'payment_confirmation_pending',
        },
      );
      const attempt = await db
        .selectFrom('payment_attempts')
        .selectAll()
        .where('invoice_id', '=', invoiceId)
        .executeTakeFirstOrThrow();
      expect(attempt.status).toBe('uncertain');
      await expect(payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId })).rejects.toMatchObject(
        {
          code: 'payment_confirmation_pending',
        },
      );
      // The session existed: the customer had paid it after all; the lookup applies it once.
      gateway.completeCheckout(gateway.chargeForAttempt(attempt.id)?.reference as string, 'pay');
      clock.advance(15 * 60 * 1000);
      await runBillingCycle(deps);
      expect((await sub(id)).status).toBe('active');
    }
    expect(gateway.calls.checkout).toBe(2);
  });

  it('an exception after a stored-card charge is never a failure: one charge, settled by lookup', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('throw_after');
    clock.set(renewalAt);
    await runBillingCycle(deps);
    expect((await sub(id)).status).toBe('renewal_pending_confirmation');
    clock.set(new Date(renewalAt.getTime() + 15 * 60 * 1000));
    await runBillingCycle(deps);
    const current = await sub(id);
    expect(current.status).toBe('active');
    expect(current.paid_through?.toISOString()).toBe(addMonths(renewalAt, 1).toISOString());
    expect(gateway.calls.charge).toBe(1);
  });

  it('recovers an attempt left by a crash only after its lease lapses, once across workers', async () => {
    const id = await activeRetailer(1);
    const current = await sub(id);
    const renewalAt = current.paid_through as Date;
    clock.set(renewalAt);
    const invoice = await db.transaction().execute((trx) => issueRenewalInvoice(trx, deps, current));
    // The worker committed the attempt and crashed before calling the provider.
    const attempt = await db
      .insertInto('payment_attempts')
      .values({
        retailer_id: id,
        invoice_id: invoice.id,
        channel: 'stored_method',
        purpose: 'renewal',
        status: 'created',
        amount_minor: invoice.total_minor,
        currency: invoice.currency,
        provider: gateway.provider,
        grace_applies: true,
        created_at: renewalAt,
        lease_until: new Date(renewalAt.getTime() + 2 * 60 * 1000),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    clock.set(new Date(renewalAt.getTime() + 60 * 1000));
    await Promise.all([recoverCreatedAttempts(deps, 10), recoverCreatedAttempts(deps, 10)]);
    expect(gateway.calls.charge).toBe(0); // the lease is still live
    clock.set(new Date(renewalAt.getTime() + 3 * 60 * 1000));
    await Promise.all([
      recoverCreatedAttempts(deps, 10),
      recoverCreatedAttempts({ ...deps }, 10),
      recoverCreatedAttempts({ ...deps }, 10),
    ]);
    expect(gateway.calls.charge).toBe(1);
    const row = await db
      .selectFrom('payment_attempts')
      .select('status')
      .where('id', '=', attempt.id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('succeeded');
    // Owner decision 15 (R12): the recovered charge was captured three minutes after the
    // deadline, so it is a late payment and a full term starts at that capture.
    const recovered = new Date(renewalAt.getTime() + 3 * 60 * 1000);
    expect((await sub(id)).term_started_at?.toISOString()).toBe(recovered.toISOString());
    expect((await sub(id)).paid_through?.toISOString()).toBe(addMonths(recovered, 1).toISOString());
  });

  it('closes a crashed hosted checkout the provider never saw', async () => {
    const { id, invoiceId } = await approvedRetailer(1);
    const attempt = await db
      .insertInto('payment_attempts')
      .values({
        retailer_id: id,
        invoice_id: invoiceId,
        channel: 'hosted_checkout',
        purpose: 'initial',
        status: 'created',
        amount_minor: 1_000,
        currency: 'USD',
        provider: gateway.provider,
        created_at: clock.now(),
        lease_until: new Date(clock.now().getTime() + 2 * 60 * 1000),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    clock.advance(5 * 60 * 1000);
    await recoverCreatedAttempts(deps, 10);
    const row = await db
      .selectFrom('payment_attempts')
      .select('status')
      .where('id', '=', attempt.id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('not_settled');
    await payByCard(id, invoiceId);
    expect((await sub(id)).status).toBe('active');
  });
});

describe('decision 9 (R7): rejected-shop refunds by original funding source', () => {
  it('one payment for several shops: each rejected shop gets its own share back, concurrently, once', async () => {
    const id = await activeRetailer(12);
    const invoiceId = await buyAddons(id, 3);
    const payment = await db
      .selectFrom('payment_attempts')
      .selectAll()
      .where('invoice_id', '=', invoiceId)
      .where('status', '=', 'succeeded')
      .executeTakeFirstOrThrow();
    const [a, b] = await addonSlots(id);
    // As if settled before migration 0005: the funding rows are computed lazily, under a race.
    await db.deleteFrom('invoice_line_funding').where('retailer_id', '=', id).execute();
    const results = await Promise.all(
      [a?.id, b?.id, a?.id].map((slotId) =>
        db.transaction().execute((trx) => refundRejectedSlot(trx, deps, slotId as string, null)),
      ),
    );
    expect(results.map((r) => r.netMinor).sort()).toEqual([0, 5_000, 5_000]);
    const refunds = await db.selectFrom('refunds').selectAll().where('retailer_id', '=', id).execute();
    expect(refunds).toHaveLength(2);
    for (const refund of refunds) {
      expect(refund.attempt_id).toBe(payment.id);
      expect(refund.status).toBe('approved'); // all cash, no upgrade: automatic rule
      expect(refund.approval_basis).toBe('automatic_rule');
    }
    expect(refunds.reduce((sum, r) => sum + r.amount_minor, 0)).toBeLessThanOrEqual(payment.amount_minor);
    // One refund fails at the provider, the other times out and is retried by the outbox.
    gateway.queueRefunds('fail', 'timeout', 'succeed');
    await dispatchOutbox(deps, sinks());
    const after = await db
      .selectFrom('refunds')
      .select(['id', 'status'])
      .where('retailer_id', '=', id)
      .execute();
    expect(after.map((r) => r.status).sort()).toEqual(['failed', 'uncertain']);
    clock.advance(HOUR_MS);
    await dispatchOutbox(deps, sinks());
    clock.advance(HOUR_MS);
    await dispatchOutbox(deps, sinks());
    const final = await db.selectFrom('refunds').select('status').where('retailer_id', '=', id).execute();
    expect(final.map((r) => r.status).sort()).toEqual(['failed', 'succeeded']);
    expect(gateway.calls.refund).toBe(2);
    // A duplicate refund callback changes nothing.
    await callback(payment.provider_reference as string, 'refund.succeeded', 'refund-dup');
    expect(
      (await db.selectFrom('refunds').select('status').where('retailer_id', '=', id).execute())
        .map((r) => r.status)
        .sort(),
    ).toEqual(['failed', 'succeeded']);
  });

  it('a shop paid with account credit gets the credit restored, only after a named proposer and a different approver', async () => {
    const id = await activeRetailer(12);
    const credit = await db
      .insertInto('account_credits')
      .values({
        retailer_id: id,
        amount_minor: 5_000,
        remaining_minor: 5_000,
        currency: 'USD',
        source_kind: 'compensation',
        source_ref: '00000000-0000-4000-8000-0000000e00ff',
        created_at: clock.now(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await buyAddons(id, 1); // $50, fully covered by the credit
    const [slot] = await addonSlots(id);
    const result = await db
      .transaction()
      .execute((trx) => refundRejectedSlot(trx, deps, slot?.id as string, null));
    expect(result).toMatchObject({ netMinor: 5_000, needsApproval: true });
    const refund = await db
      .selectFrom('refunds')
      .selectAll()
      .where('slot_id', '=', slot?.id as string)
      .executeTakeFirstOrThrow();
    expect(refund).toMatchObject({
      root_kind: 'account_credit',
      credit_id: credit.id,
      destination: 'account_credit',
      status: 'suggested',
    });
    await expect(
      approveRefund(deps, { approverUserId: APPROVER, refundId: refund.id, approve: true }),
    ).rejects.toMatchObject({ code: 'proposal_required' });
    await proposeRefund(deps, { proposerUserId: OPERATOR, refundId: refund.id });
    await expect(
      approveRefund(deps, { approverUserId: OPERATOR, refundId: refund.id, approve: true }),
    ).rejects.toMatchObject({ code: 'self_approval_forbidden' });
    await approveRefund(deps, { approverUserId: APPROVER, refundId: refund.id, approve: true });
    const restored = await db
      .selectFrom('account_credits')
      .selectAll()
      .where('retailer_id', '=', id)
      .where('source_kind', '=', 'refund_to_credit')
      .executeTakeFirstOrThrow();
    expect(restored.amount_minor).toBe(5_000);
    expect(gateway.calls.refund).toBe(0); // nothing went to a card
  });

  it('mixed credit and cash: each part returns to its own source under dual control, conserving every unit', async () => {
    const id = await activeRetailer(12);
    await db
      .insertInto('account_credits')
      .values({
        retailer_id: id,
        amount_minor: 1_001,
        remaining_minor: 1_001,
        currency: 'USD',
        source_kind: 'compensation',
        source_ref: '00000000-0000-4000-8000-0000000e00fe',
        created_at: clock.now(),
      })
      .execute();
    await buyAddons(id, 2); // $100: $10.01 credit, $89.99 card
    const [a, b] = await addonSlots(id);
    const first = await db
      .transaction()
      .execute((trx) => refundRejectedSlot(trx, deps, a?.id as string, null));
    const second = await db
      .transaction()
      .execute((trx) => refundRejectedSlot(trx, deps, b?.id as string, null));
    expect(first.needsApproval && second.needsApproval).toBe(true);
    expect(first.netMinor + second.netMinor).toBe(10_000);
    const refunds = await db.selectFrom('refunds').selectAll().where('retailer_id', '=', id).execute();
    const byKind = (kind: string) =>
      refunds.filter((r) => r.root_kind === kind).reduce((sum, r) => sum + r.amount_minor, 0);
    expect(byKind('account_credit')).toBe(1_001);
    expect(byKind('cash')).toBe(8_999);
  });
});

describe('finding 4: genuine two-person finance control', () => {
  it('rechecks authority inside the transaction: a revoked approver changes nothing', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('timeout_after');
    gateway.queueLookups('error', 'error', 'error', 'error');
    clock.set(renewalAt);
    await runBillingCycle(deps);
    for (const hours of [0.25, 1, 6, 24, 72]) {
      clock.set(new Date(renewalAt.getTime() + hours * HOUR_MS));
      await runBillingCycle(deps);
    }
    clock.set(new Date(renewalAt.getTime() + 80 * HOUR_MS));
    const attempt = await db
      .selectFrom('payment_attempts')
      .select('id')
      .where('retailer_id', '=', id)
      .where('purpose', '=', 'renewal')
      .executeTakeFirstOrThrow();
    await callback(gateway.chargeForAttempt(attempt.id)?.reference as string, 'payment.succeeded');
    const compensation = await db
      .selectFrom('entitlement_compensations')
      .selectAll()
      .where('retailer_id', '=', id)
      .executeTakeFirstOrThrow();
    const revoked = async () => {
      throw Object.assign(new Error('role revoked'), { code: 'forbidden' });
    };
    await expect(
      proposeCompensation(deps, {
        guard: revoked,
        proposerUserId: OPERATOR,
        compensationId: compensation.id,
        note: 'x',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await proposeCompensation(deps, {
      proposerUserId: OPERATOR,
      compensationId: compensation.id,
      note: 'Synthetic',
    });
    await expect(
      approveCompensation(deps, {
        guard: revoked,
        approverUserId: APPROVER,
        compensationId: compensation.id,
        approve: true,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(
      (
        await db
          .selectFrom('entitlement_compensations')
          .select('status')
          .where('id', '=', compensation.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('proposed');
    // Concurrent approvals: one grant, one credit.
    await Promise.allSettled([
      approveCompensation(deps, { approverUserId: APPROVER, compensationId: compensation.id, approve: true }),
      approveCompensation(deps, { approverUserId: APPROVER, compensationId: compensation.id, approve: true }),
    ]);
    expect(
      await db.selectFrom('account_credits').select('id').where('retailer_id', '=', id).execute(),
    ).toHaveLength(1);
  });

  it('the database refuses a dual-control record without two different named people', async () => {
    const id = await activeRetailer(12);
    await buyAddons(id, 1);
    const [slot] = await addonSlots(id);
    const attempt = await db
      .selectFrom('payment_attempts')
      .select(['id', 'invoice_id'])
      .where('retailer_id', '=', id)
      .where('purpose', '=', 'addon')
      .executeTakeFirstOrThrow();
    const base = {
      retailer_id: id,
      invoice_id: attempt.invoice_id,
      attempt_id: attempt.id,
      slot_id: slot?.id as string,
      reason: 'shop_rejected' as const,
      destination: 'original_method' as const,
      amount_minor: 100,
      currency: 'USD',
      root_kind: 'cash' as const,
      approval_basis: 'dual_control' as const,
      created_at: clock.now(),
    };
    await expect(
      db
        .insertInto('refunds')
        .values({ ...base, status: 'approved', approved_by: APPROVER, source_key: 'synthetic:no-proposer' })
        .execute(),
    ).rejects.toMatchObject({ constraint: 'refunds_named_dual_control_check' });
    await expect(
      db
        .insertInto('refunds')
        .values({
          ...base,
          status: 'approved',
          proposed_by: APPROVER,
          approved_by: APPROVER,
          source_key: 'synthetic:self',
        })
        .execute(),
    ).rejects.toMatchObject({ constraint: expect.stringMatching(/^refunds_(named_)?dual_control_check$/) });
    await expect(
      db
        .insertInto('refunds')
        .values({ ...base, status: 'pending_approval', source_key: 'synthetic:pending-anon' })
        .execute(),
    ).rejects.toMatchObject({ constraint: 'refunds_named_dual_control_check' });
  });
});

/**
 * Phase 02 closure: the renewal capture date (docs/product/billing.md, "Renewal timing"). A
 * capture on time keeps the original renewal date, even with a late confirmation or a late
 * worker; a genuinely late payment starts a new term at its capture; only time without benefits
 * is compensated; duplicates change nothing.
 */
describe('Phase 02 closure: renewal capture date and unavailable time', () => {
  const at = (base: Date, hours: number) => new Date(base.getTime() + hours * HOUR_MS);
  const renewalAttempt = (retailerId: string) =>
    db
      .selectFrom('payment_attempts')
      .selectAll()
      .where('retailer_id', '=', retailerId)
      .where('purpose', '=', 'renewal')
      .executeTakeFirstOrThrow();
  const compensations = (retailerId: string) =>
    db.selectFrom('entitlement_compensations').selectAll().where('retailer_id', '=', retailerId).execute();

  it('an on-time capture confirmed late, within the grace, keeps the renewal date and compensates nothing', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('timeout_after');
    clock.set(renewalAt);
    await runBillingCycle(deps); // no lookup is due yet
    expect((await sub(id)).status).toBe('renewal_pending_confirmation');
    clock.set(at(renewalAt, 30));
    const attempt = await renewalAttempt(id);
    await callback(gateway.chargeForAttempt(attempt.id)?.reference as string, 'payment.succeeded');
    const current = await sub(id);
    expect(current.status).toBe('active');
    expect(current.term_started_at?.toISOString()).toBe(renewalAt.toISOString());
    expect(current.paid_through?.toISOString()).toBe(addMonths(renewalAt, 1).toISOString());
    expect(await compensations(id)).toHaveLength(0);
  });

  it('decision 15: a worker five days late captures late, so a full term starts at the capture and nothing is compensated', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    // The worker is stopped: no attempt exists, so benefits lapse on time, without the worker.
    clock.set(at(renewalAt, 48));
    expect((await loadEffectiveEntitlement(db, id, clock.now())).state).toBe('lapsed');
    clock.set(at(renewalAt, 120));
    await runBillingCycle(deps); // charges and captures now, five days late
    const current = await sub(id);
    expect(current.status).toBe('active');
    expect(current.term_started_at?.toISOString()).toBe(at(renewalAt, 120).toISOString());
    expect(current.paid_through?.toISOString()).toBe(addMonths(at(renewalAt, 120), 1).toISOString());
    // The unpaid gap before a genuinely late capture is not compensable.
    expect(await compensations(id)).toHaveLength(0);
    // A duplicate confirmation of the same capture changes nothing.
    const attempt = await renewalAttempt(id);
    await callback(
      gateway.chargeForAttempt(attempt.id)?.reference as string,
      'payment.succeeded',
      'dup-worker',
    );
    expect((await sub(id)).paid_through?.toISOString()).toBe(addMonths(at(renewalAt, 120), 1).toISOString());
    expect(await compensations(id)).toHaveLength(0);
  });

  /** An original attempt made at R that the gateway leaves without an answer: it becomes uncertain later. */
  async function attemptAtDeadline(id: string, renewalAt: Date) {
    const current = await sub(id);
    const invoice = await db.transaction().execute((trx) => issueRenewalInvoice(trx, deps, current));
    const attempt = await db
      .insertInto('payment_attempts')
      .values({
        retailer_id: id,
        invoice_id: invoice.id,
        channel: 'stored_method',
        purpose: 'renewal',
        status: 'pending',
        amount_minor: invoice.total_minor,
        currency: invoice.currency,
        provider: gateway.provider,
        grace_applies: true,
        created_at: renewalAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return attempt.id;
  }

  it('finding 4: compensation counts from R until uncertainty actually began, and after the grace, never the grace itself', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    clock.set(renewalAt);
    const attemptId = await attemptAtDeadline(id, renewalAt);
    clock.set(at(renewalAt, 2)); // the attempt becomes uncertain two hours after it was made
    expect(await db.transaction().execute((trx) => markUncertain(trx, deps, attemptId, 'test'))).toBe(true);
    clock.set(at(renewalAt, 80));
    await processGraceLimits(deps, 10); // frozen at the grace limit (R + 72 h)
    expect((await sub(id)).status).toBe('frozen');
    // The provider confirms it had captured at R.
    clock.set(at(renewalAt, 90));
    expect(
      await db
        .transaction()
        .execute((trx) => settleAttempt(trx, deps, attemptId, { capturedAt: renewalAt }, 'lookup')),
    ).toBe('applied');
    const current = await sub(id);
    expect(current.term_started_at?.toISOString()).toBe(renewalAt.toISOString());
    expect(current.paid_through?.toISOString()).toBe(addMonths(renewalAt, 1).toISOString());
    const [compensation, ...others] = await compensations(id);
    expect(others).toHaveLength(0);
    const counted = [
      { from: renewalAt, until: at(renewalAt, 2) },
      { from: at(renewalAt, 72), until: at(renewalAt, 90) },
    ];
    const expected = compensationForIntervals({
      netChargeMinor: 1_000,
      serviceStart: renewalAt,
      serviceEnd: addMonths(renewalAt, 1),
      unavailable: counted,
    });
    expect(expected.overlapMs).toBe(20 * HOUR_MS);
    expect(compensation?.suggested_amount_minor).toBe(expected.amountMinor);
    expect(compensation?.unavailable_intervals).toEqual(
      counted.map((interval) => ({ from: interval.from.toISOString(), until: interval.until.toISOString() })),
    );
    expect(compensation?.service_start?.toISOString()).toBe(renewalAt.toISOString());
    expect(compensation?.service_end?.toISOString()).toBe(addMonths(renewalAt, 1).toISOString());
    const recorded = await db
      .selectFrom('audit_events')
      .select('details')
      .where('action', '=', 'billing.compensation_recorded')
      .where('retailer_id', '=', id)
      .executeTakeFirstOrThrow();
    expect((recorded.details as { unavailableMs: number }).unavailableMs).toBe(20 * HOUR_MS);

    // Overlap is judged on the counted intervals: a disjoint suggestion inside the uncompensated
    // grace is accepted; one that overlaps a counted interval is refused.
    const invoice = await db
      .selectFrom('invoices')
      .selectAll()
      .where('retailer_id', '=', id)
      .where('kind', '=', 'renewal')
      .executeTakeFirstOrThrow();
    const otherAttempt = async () =>
      db
        .insertInto('payment_attempts')
        .values({
          retailer_id: id,
          invoice_id: invoice.id,
          channel: 'stored_method',
          purpose: 'pay_now',
          status: 'failed',
          failure_code: 'card_declined',
          resolved_at: clock.now(),
          amount_minor: invoice.total_minor,
          currency: invoice.currency,
          provider: gateway.provider,
          created_at: clock.now(),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
    const service = { from: renewalAt, until: addMonths(renewalAt, 1) };
    await db
      .transaction()
      .execute(async (trx) =>
        recordCompensation(
          trx,
          deps,
          await sub(id),
          invoice,
          await otherAttempt(),
          [{ from: at(renewalAt, 10), until: at(renewalAt, 20) }],
          service,
        ),
      );
    expect(await compensations(id)).toHaveLength(2);
    await db
      .transaction()
      .execute(async (trx) =>
        recordCompensation(
          trx,
          deps,
          await sub(id),
          invoice,
          await otherAttempt(),
          [{ from: at(renewalAt, 1), until: at(renewalAt, 3) }],
          service,
        ),
      );
    expect(await compensations(id)).toHaveLength(2);
    // A duplicate confirmation of the settled attempt adds nothing.
    expect(
      await db
        .transaction()
        .execute((trx) => settleAttempt(trx, deps, attemptId, { capturedAt: renewalAt }, 'duplicate')),
    ).toBe('already_applied');
    expect(await compensations(id)).toHaveLength(2);
  });

  it('a definitive failure ends the grace; a capture at R later found counts only the frozen time', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    clock.set(renewalAt);
    const attemptId = await attemptAtDeadline(id, renewalAt);
    expect(await db.transaction().execute((trx) => markUncertain(trx, deps, attemptId, 'test'))).toBe(true);
    clock.set(at(renewalAt, 20));
    await db.transaction().execute((trx) => failAttempt(trx, deps, attemptId, 'card_declined', 'lookup'));
    expect((await sub(id)).status).toBe('frozen');
    clock.set(at(renewalAt, 50));
    await db
      .transaction()
      .execute((trx) => settleAttempt(trx, deps, attemptId, { capturedAt: renewalAt }, 'finance'));
    expect((await sub(id)).term_started_at?.toISOString()).toBe(renewalAt.toISOString());
    const [compensation] = await compensations(id);
    expect(compensation?.unavailable_intervals).toEqual([
      { from: at(renewalAt, 20).toISOString(), until: at(renewalAt, 50).toISOString() },
    ]);
  });

  it('counts the time after the grace for the original attempt confirmed late (BILL-04), and ignores duplicates', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('timeout_after');
    const lookupsBefore = gateway.calls.lookup;
    gateway.queueLookups(...Array.from({ length: 30 }, () => 'error' as const));
    for (const hours of [0, 1, 34, 72]) {
      clock.set(at(renewalAt, hours)); // the worker charges at the deadline itself
      await runBillingCycle(deps);
    }
    expect((await sub(id)).status).toBe('frozen');
    // Drain the unused synthetic lookup errors: the confirmation below is checked by lookup.
    while (gateway.calls.lookup < lookupsBefore + 30)
      await gateway.lookup({ attemptId: 'drain', providerReference: null });
    // The provider confirms the capture made at R.
    clock.set(at(renewalAt, 90));
    const attempt = await renewalAttempt(id);
    const reference = gateway.chargeForAttempt(attempt.id)?.reference as string;
    await callback(reference, 'payment.succeeded');
    const current = await sub(id);
    expect(current.status).toBe('active');
    expect(current.term_started_at?.toISOString()).toBe(renewalAt.toISOString());
    expect(current.paid_through?.toISOString()).toBe(addMonths(renewalAt, 1).toISOString());
    const [compensation] = await compensations(id);
    const expected = compensationFor({
      netChargeMinor: 1_000,
      serviceStart: renewalAt,
      serviceEnd: addMonths(renewalAt, 1),
      unavailableFrom: at(renewalAt, 72),
      unavailableUntil: at(renewalAt, 90),
    });
    expect(compensation?.suggested_amount_minor).toBe(expected.amountMinor);
    expect(compensation?.unavailable_from.toISOString()).toBe(at(renewalAt, 72).toISOString());
    expect(compensation?.unavailable_until.toISOString()).toBe(at(renewalAt, 90).toISOString());
    // Duplicates under new event IDs, and a later lookup, change nothing.
    await callback(reference, 'payment.succeeded', 'dup-1');
    await callback(reference, 'payment.succeeded', 'dup-2');
    clock.set(at(renewalAt, 96));
    await runBillingCycle(deps);
    expect((await sub(id)).paid_through?.toISOString()).toBe(addMonths(renewalAt, 1).toISOString());
    expect(await compensations(id)).toHaveLength(1);
  });

  it('an automatic retry after a decline is a late payment: the term starts at its capture, without compensation', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('decline', 'succeed');
    clock.set(renewalAt);
    await runBillingCycle(deps);
    expect((await sub(id)).status).toBe('frozen');
    clock.set(at(renewalAt, 24));
    await runBillingCycle(deps);
    const current = await sub(id);
    expect(current.status).toBe('active');
    expect(current.term_started_at?.toISOString()).toBe(at(renewalAt, 24).toISOString());
    expect(current.paid_through?.toISOString()).toBe(addMonths(at(renewalAt, 24), 1).toISOString());
    expect(await compensations(id)).toHaveLength(0);
  });

  it('a late automatic capture confirmed after the grace compensates only paid time after the capture', async () => {
    const id = await activeRetailer(1);
    const renewalAt = (await sub(id)).paid_through as Date;
    gateway.queueCharges('timeout_after');
    const lookupsBefore = gateway.calls.lookup;
    gateway.queueLookups(...Array.from({ length: 30 }, () => 'error' as const));
    for (const hours of [10, 11, 34, 80]) {
      clock.set(at(renewalAt, hours)); // the worker first charges ten hours late; captured then
      await runBillingCycle(deps);
    }
    expect((await sub(id)).status).toBe('frozen'); // grace from R ended at R + 72 h
    while (gateway.calls.lookup < lookupsBefore + 30)
      await gateway.lookup({ attemptId: 'drain', providerReference: null });
    clock.set(at(renewalAt, 90));
    const attempt = await renewalAttempt(id);
    const reference = gateway.chargeForAttempt(attempt.id)?.reference as string;
    await callback(reference, 'payment.succeeded');
    const current = await sub(id);
    // Late (R12): a full term from the capture at R + 10 h.
    expect(current.term_started_at?.toISOString()).toBe(at(renewalAt, 10).toISOString());
    expect(current.paid_through?.toISOString()).toBe(addMonths(at(renewalAt, 10), 1).toISOString());
    // The gap before the capture and the grace after it are not counted: only R + 72 h to R + 90 h.
    const [compensation, ...others] = await compensations(id);
    expect(others).toHaveLength(0);
    expect(compensation?.unavailable_intervals).toEqual([
      { from: at(renewalAt, 72).toISOString(), until: at(renewalAt, 90).toISOString() },
    ]);
    expect(compensation?.service_start?.toISOString()).toBe(at(renewalAt, 10).toISOString());
    expect(compensation?.suggested_amount_minor).toBe(
      compensationFor({
        netChargeMinor: 1_000,
        serviceStart: at(renewalAt, 10),
        serviceEnd: addMonths(at(renewalAt, 10), 1),
        unavailableFrom: at(renewalAt, 72),
        unavailableUntil: at(renewalAt, 90),
      }).amountMinor,
    );
    expect(compensation?.status).toBe('suggested'); // finance dual control still decides it
    // A duplicate confirmation adds nothing.
    await callback(reference, 'payment.succeeded', 'dup-late');
    expect(await compensations(id)).toHaveLength(1);
  });

  it('a late manual payment captured, then confirmed while still frozen, compensates the paid time after the capture', async () => {
    const id = await activeRetailer(1, 'manual');
    const renewalAt = (await sub(id)).paid_through as Date;
    clock.set(renewalAt);
    await runBillingCycle(deps);
    expect((await sub(id)).status).toBe('frozen');
    const invoice = await db
      .selectFrom('invoices')
      .select('id')
      .where('retailer_id', '=', id)
      .where('kind', '=', 'renewal')
      .executeTakeFirstOrThrow();
    clock.set(at(renewalAt, 96));
    const start = await payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId: invoice.id });
    const reference = await referenceOf(start.attemptId);
    gateway.completeCheckout(reference, 'pay'); // captured at R + 96 h
    clock.set(at(renewalAt, 100)); // confirmed four hours later; benefits stayed frozen meanwhile
    await callback(reference, 'payment.succeeded');
    const current = await sub(id);
    expect(current.term_started_at?.toISOString()).toBe(at(renewalAt, 96).toISOString());
    const [compensation, ...others] = await compensations(id);
    expect(others).toHaveLength(0);
    // Never the 96 unpaid hours before the capture.
    expect(compensation?.unavailable_intervals).toEqual([
      { from: at(renewalAt, 96).toISOString(), until: at(renewalAt, 100).toISOString() },
    ]);
    await callback(reference, 'payment.succeeded', 'dup-manual');
    expect(await compensations(id)).toHaveLength(1);
  });
  it('a manual renewal paid four days late starts its term on the payment date, without compensation', async () => {
    const id = await activeRetailer(1, 'manual');
    const renewalAt = (await sub(id)).paid_through as Date;
    clock.set(renewalAt);
    await runBillingCycle(deps);
    expect((await sub(id)).status).toBe('frozen');
    const invoice = await db
      .selectFrom('invoices')
      .select('id')
      .where('retailer_id', '=', id)
      .where('kind', '=', 'renewal')
      .executeTakeFirstOrThrow();
    clock.set(at(renewalAt, 96));
    await payByCard(id, invoice.id);
    const current = await sub(id);
    expect(current.status).toBe('active');
    expect(current.term_started_at?.toISOString()).toBe(at(renewalAt, 96).toISOString());
    expect(current.paid_through?.toISOString()).toBe(addMonths(at(renewalAt, 96), 1).toISOString());
    expect(await compensations(id)).toHaveLength(0);
  });
});
