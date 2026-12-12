import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, localDateText, type Database } from '@tornaki/db';
import {
  HOUR_MS,
  addMonths,
  addTermMonths,
  compensationFor,
  localDateOf,
  localTimeOf,
  zonedToUtc,
} from '@tornaki/domain';
import { FakeClock } from '@tornaki/platform';
import type { Kysely } from 'kysely';
import {
  DEFAULT_SETTINGS,
  FakePaymentGateway,
  approveBankTransfer,
  approveCompensation,
  commitQuote,
  createQuote,
  loadEffectiveEntitlement,
  loadHistoricalEntitlement,
  payInvoice,
  processWebhookEvents,
  proposeBankTransfer,
  proposeCompensation,
  receiveWebhook,
  runBillingCycle,
  selectPlan,
  startFirstTerm,
  type BillingDeps,
} from '../src/index.js';
import { resetTestDatabase, testPool } from '../../../tests/support/integration.js';

/**
 * Owner decision 14 (business-flow revision R11): a bank transfer dates the paid term at the
 * verified cleared-funds value date, read as a calendar day in the market's time zone; benefits
 * start only at the dual-control finance approval; invalid and future value dates are refused;
 * the initial term never starts before payment eligibility; one settlement per invoice; the paid
 * time without benefits becomes an R6 compensation suggestion. Real PostgreSQL, fake clock,
 * synthetic retailers only.
 */
const pool = testPool(8);
const db: Kysely<Database> = createDb(pool);
const OWNER = '00000000-0000-4000-8000-0000000d0001';
const OPERATOR = '00000000-0000-4000-8000-0000000d000c';
const APPROVER = '00000000-0000-4000-8000-0000000d000d';
const SECRET = 'synthetic-test-only-webhook-secret-bank';
const BEIRUT = 'Asia/Beirut';
const DAY = 24 * HOUR_MS;

let clock: FakeClock;
let deps: BillingDeps;
let gateway: FakePaymentGateway;
const originalTz = process.env.TZ;

beforeEach(async () => {
  await resetTestDatabase(pool);
  clock = new FakeClock('2026-12-30T08:00:00.000Z');
  gateway = new FakePaymentGateway(await mkdtemp(join(tmpdir(), 'tornaki-bank-gw-')), clock, 'test', SECRET);
  deps = { db, clock, gateway, settings: { ...DEFAULT_SETTINGS, autoRenewalEnabled: true } };
});

afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

afterAll(async () => {
  await db.destroy();
});

async function retailer(): Promise<string> {
  const row = await db
    .insertInto('retailers')
    .values({
      legal_name: 'Synthetic Bank Payer',
      is_synthetic: true,
      country_code: 'LB',
      billing_email: 'billing@example.invalid',
      created_by: OWNER,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** Plan chosen and the first shop approved now: the initial invoice is open. */
async function awaitingPayment(term: 1 | 3 | 12 = 3) {
  const id = await retailer();
  await selectPlan(deps, { actorUserId: OWNER, retailerId: id, plan: 'basic', term, renewalMode: 'manual' });
  const invoiceId = (await db.transaction().execute((trx) => startFirstTerm(trx, deps, id))) as string;
  const invoice = await db
    .selectFrom('invoices')
    .selectAll()
    .where('id', '=', invoiceId)
    .executeTakeFirstOrThrow();
  return { id, invoice };
}

const sub = (retailerId: string) =>
  db.selectFrom('subscriptions').selectAll().where('retailer_id', '=', retailerId).executeTakeFirstOrThrow();

const propose = (
  invoiceReference: string,
  amountMinor: number,
  valueDate: string,
  bankReference = 'SYNTH-BANK-1',
) =>
  proposeBankTransfer(deps, {
    proposerUserId: OPERATOR,
    invoiceReference,
    amountMinor,
    bankReference,
    valueDate,
  });

const approve = (transferId: string, approve = true) =>
  approveBankTransfer(deps, { approverUserId: APPROVER, transferId, approve });

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as { code: string }).code;
  }
  throw new Error('expected a refusal');
}

async function payByCard(retailerId: string, invoiceId: string) {
  const start = await payInvoice(deps, { actorUserId: OWNER, retailerId, invoiceId });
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

describe('owner decision 14: the bank value date dates the term; benefits start at approval', () => {
  it('cleared January 1, approved January 3: the term runs from January 1 to April 1 (Beirut) and benefits start at approval', async () => {
    const { id, invoice } = await awaitingPayment(3);
    clock.set('2027-01-03T10:00:00.000Z'); // January 3, 12:00 in Beirut
    const transfer = await propose(invoice.reference, invoice.total_minor, '2027-01-01');
    // Before the approval nothing is active, and January 2 is not covered.
    expect((await loadEffectiveEntitlement(db, id, clock.now())).state).toBe('awaiting_initial_payment');
    await approve(transfer);

    const valueInstant = zonedToUtc('2027-01-01', '00:00', BEIRUT); // 2026-12-31T22:00Z
    const attempt = await db
      .selectFrom('payment_attempts')
      .selectAll()
      .where('invoice_id', '=', invoice.id)
      .executeTakeFirstOrThrow();
    expect(attempt.captured_at?.toISOString()).toBe(valueInstant.toISOString());
    const subscription = await sub(id);
    expect(subscription.term_started_at?.toISOString()).toBe(valueInstant.toISOString());
    // Counted in the market calendar (finding 1): April 1, 00:00 Beirut, after the March clock change.
    expect(subscription.paid_through?.toISOString()).toBe('2027-03-31T21:00:00.000Z');
    expect(subscription.paid_through?.toISOString()).toBe(
      addTermMonths(valueInstant, 3, BEIRUT).toISOString(),
    );
    expect(localDateOf(subscription.paid_through as Date, BEIRUT)).toBe('2027-04-01');
    expect(localTimeOf(subscription.paid_through as Date, BEIRUT)).toBe('00:00');
    // The value date and the approval are kept apart.
    const row = await db
      .selectFrom('bank_transfers')
      .selectAll()
      .where('id', '=', transfer)
      .executeTakeFirstOrThrow();
    expect(localDateText(row.value_date)).toBe('2027-01-01');
    expect(row.decided_at?.toISOString()).toBe('2027-01-03T10:00:00.000Z');
    const paid = await db
      .selectFrom('invoices')
      .selectAll()
      .where('id', '=', invoice.id)
      .executeTakeFirstOrThrow();
    expect(paid.paid_at?.toISOString()).toBe('2027-01-03T10:00:00.000Z');
    // Historically, benefits were live only from the approval: not on January 2.
    expect(await loadHistoricalEntitlement(db, id, new Date('2027-01-02T10:00:00.000Z'))).toEqual({
      status: 'ineligible',
      reason: 'benefits_unavailable',
    });
    expect(await loadHistoricalEntitlement(db, id, new Date('2027-01-03T10:00:00.000Z'))).toMatchObject({
      status: 'eligible',
    });
    const audit = await db
      .selectFrom('audit_events')
      .select('details')
      .where('action', '=', 'billing.bank_transfer_approved')
      .executeTakeFirstOrThrow();
    expect(audit.details).toMatchObject({
      valueDate: '2027-01-01',
      capturedAt: valueInstant.toISOString(),
      captureBasis: 'value_date',
      timeZone: BEIRUT,
    });

    // The paid time without benefits (January 1, 00:00 to the approval) is an R6 suggestion.
    const compensation = await db
      .selectFrom('entitlement_compensations')
      .selectAll()
      .where('retailer_id', '=', id)
      .executeTakeFirstOrThrow();
    const expected = compensationFor({
      netChargeMinor: invoice.subtotal_minor,
      serviceStart: valueInstant,
      serviceEnd: addTermMonths(valueInstant, 3, BEIRUT),
      unavailableFrom: valueInstant,
      unavailableUntil: new Date('2027-01-03T10:00:00.000Z'),
    });
    expect(compensation).toMatchObject({
      status: 'suggested',
      suggested_amount_minor: expected.amountMinor,
      attempt_id: attempt.id,
    });
    expect(compensation.unavailable_from.toISOString()).toBe(valueInstant.toISOString());
    expect(compensation.unavailable_until.toISOString()).toBe('2027-01-03T10:00:00.000Z');
    // Noncash credit only after a named proposer and a different approver; granted once.
    expect(
      await code(
        approveCompensation(deps, {
          approverUserId: APPROVER,
          compensationId: compensation.id,
          approve: true,
        }),
      ),
    ).toBe('proposal_required');
    await proposeCompensation(deps, {
      proposerUserId: OPERATOR,
      compensationId: compensation.id,
      note: 'Finance delay',
    });
    expect(
      await code(
        approveCompensation(deps, {
          approverUserId: OPERATOR,
          compensationId: compensation.id,
          approve: true,
        }),
      ),
    ).toBe('self_approval_forbidden');
    await approveCompensation(deps, {
      approverUserId: APPROVER,
      compensationId: compensation.id,
      approve: true,
    });
    expect(
      await code(
        approveCompensation(deps, {
          approverUserId: APPROVER,
          compensationId: compensation.id,
          approve: true,
        }),
      ),
    ).toBe('compensation_not_proposed');
    const credits = await db
      .selectFrom('account_credits')
      .selectAll()
      .where('retailer_id', '=', id)
      .execute();
    expect(credits).toHaveLength(1);
    expect(credits[0]?.amount_minor).toBe(expected.amountMinor);
    // One settlement, one accounting event for the invoice.
    const events = await db
      .selectFrom('accounting_events')
      .select(['kind', 'source_id'])
      .where('retailer_id', '=', id)
      .execute();
    expect(events.filter((event) => event.kind === 'invoice_settled')).toHaveLength(1);
  });

  it('reads the date-only value date identically whatever the process time zone, from a Date or a string', async () => {
    const { id, invoice } = await awaitingPayment(3);
    clock.set('2027-01-03T10:00:00.000Z');
    const transfer = await propose(invoice.reference, invoice.total_minor, '2027-01-01');
    for (const zone of ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Beirut']) {
      process.env.TZ = zone;
      const row = await db
        .selectFrom('bank_transfers')
        .select('value_date')
        .where('id', '=', transfer)
        .executeTakeFirstOrThrow();
      expect(row.value_date).toBeInstanceOf(Date); // what pg actually returns for a date column
      expect(localDateText(row.value_date)).toBe('2027-01-01');
    }
    expect(localDateText('2027-01-01')).toBe('2027-01-01');
    // Approve with the process 14 hours ahead of UTC: the same instant is applied.
    process.env.TZ = 'Pacific/Kiritimati';
    await approve(transfer);
    expect((await sub(id)).term_started_at?.toISOString()).toBe(
      zonedToUtc('2027-01-01', '00:00', BEIRUT).toISOString(),
    );
  });

  it('refuses invalid and future value dates and never substitutes the approval time', async () => {
    const { id, invoice } = await awaitingPayment(3);
    clock.set('2027-01-03T10:00:00.000Z');
    expect(await code(propose(invoice.reference, invoice.total_minor, '2027-02-30'))).toBe(
      'value_date_invalid',
    );
    expect(await code(propose(invoice.reference, invoice.total_minor, 'yesterday'))).toBe(
      'value_date_invalid',
    );
    expect(await code(propose(invoice.reference, invoice.total_minor, '2027-01-04'))).toBe(
      'value_date_in_future',
    );
    // A value date that later turns out to be in the future (corrected record) is refused at approval.
    const transfer = await propose(invoice.reference, invoice.total_minor, '2027-01-02');
    await db
      .updateTable('bank_transfers')
      .set({ value_date: '2027-01-09' })
      .where('id', '=', transfer)
      .execute();
    expect(await code(approve(transfer))).toBe('value_date_in_future');
    expect((await sub(id)).status).toBe('awaiting_initial_payment');
    expect(
      await db.selectFrom('payment_attempts').select('id').where('invoice_id', '=', invoice.id).execute(),
    ).toEqual([]);
  });

  it('never backdates the initial term before payment eligibility (approval of the first shop)', async () => {
    clock.set('2027-01-03T10:00:00.000Z'); // the first shop is approved now
    const { id, invoice } = await awaitingPayment(3);
    clock.set('2027-01-05T10:00:00.000Z');
    const transfer = await propose(invoice.reference, invoice.total_minor, '2027-01-01'); // cleared before eligibility
    await approve(transfer);
    const subscription = await sub(id);
    expect(subscription.term_started_at?.toISOString()).toBe(invoice.created_at.toISOString());
    // The eligibility safeguard moved the start off midnight: the same local wall time, three months on.
    expect(subscription.paid_through?.toISOString()).toBe(
      addTermMonths(invoice.created_at, 3, BEIRUT).toISOString(),
    );
    expect(localTimeOf(subscription.paid_through as Date, BEIRUT)).toBe(
      localTimeOf(invoice.created_at, BEIRUT),
    );
    const audit = await db
      .selectFrom('audit_events')
      .select('details')
      .where('action', '=', 'billing.bank_transfer_approved')
      .executeTakeFirstOrThrow();
    expect(audit.details).toMatchObject({ valueDate: '2027-01-01', captureBasis: 'payment_eligibility' });
  });

  it('keeps the quarterly and annual restriction, the exact amount and dual control', async () => {
    const monthly = await awaitingPayment(1);
    clock.set('2027-01-03T10:00:00.000Z');
    expect(await code(propose(monthly.invoice.reference, monthly.invoice.total_minor, '2027-01-02'))).toBe(
      'bank_transfer_term_unsupported',
    );
    const annual = await awaitingPayment(12);
    expect(await code(propose(annual.invoice.reference, annual.invoice.total_minor - 1, '2027-01-02'))).toBe(
      'amount_mismatch',
    );
    const transfer = await propose(annual.invoice.reference, annual.invoice.total_minor, '2027-01-02');
    expect(
      await code(
        approveBankTransfer(deps, { approverUserId: OPERATOR, transferId: transfer, approve: true }),
      ),
    ).toBe('self_approval_forbidden');
    await approve(transfer);
    expect((await sub(annual.id)).status).toBe('active');
  });

  it('refuses a duplicate bank reference and a second pending transfer for the same invoice', async () => {
    const first = await awaitingPayment(3);
    const second = await awaitingPayment(3);
    clock.set('2027-01-03T10:00:00.000Z');
    await propose(first.invoice.reference, first.invoice.total_minor, '2027-01-02', 'SYNTH-REF-42');
    expect(
      await code(propose(second.invoice.reference, second.invoice.total_minor, '2027-01-02', 'SYNTH-REF-42')),
    ).toBe('bank_reference_duplicate');
    expect(
      await code(propose(first.invoice.reference, first.invoice.total_minor, '2027-01-02', 'SYNTH-REF-43')),
    ).toBe('transfer_already_proposed');
  });

  it('settles exactly once under concurrent approvals and a conflicting rejection', async () => {
    const { id, invoice } = await awaitingPayment(3);
    clock.set('2027-01-03T10:00:00.000Z');
    const transfer = await propose(invoice.reference, invoice.total_minor, '2027-01-02');
    const outcomes = await Promise.allSettled([
      approve(transfer),
      approve(transfer),
      approve(transfer, false),
      approve(transfer),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    for (const outcome of outcomes) {
      if (outcome.status === 'rejected')
        expect((outcome.reason as { code: string }).code).toBe('transfer_not_proposed');
    }
    const decided = await db
      .selectFrom('bank_transfers')
      .select('status')
      .where('id', '=', transfer)
      .executeTakeFirstOrThrow();
    const attempts = await db
      .selectFrom('payment_attempts')
      .select('status')
      .where('invoice_id', '=', invoice.id)
      .execute();
    const events = await db
      .selectFrom('accounting_events')
      .select('id')
      .where('retailer_id', '=', id)
      .where('kind', '=', 'invoice_settled')
      .execute();
    if (decided.status === 'approved') {
      expect(attempts).toEqual([{ status: 'succeeded' }]);
      expect(events).toHaveLength(1);
      expect((await sub(id)).status).toBe('active');
    } else {
      expect(decided.status).toBe('rejected');
      expect(attempts).toEqual([]);
      expect(events).toHaveLength(0);
    }
  });

  it('refuses approval while another payment is unresolved, and after the invoice was paid by card', async () => {
    const { id, invoice } = await awaitingPayment(3);
    clock.set('2027-01-03T10:00:00.000Z');
    const transfer = await propose(invoice.reference, invoice.total_minor, '2027-01-02');
    const started = await payInvoice(deps, { actorUserId: OWNER, retailerId: id, invoiceId: invoice.id });
    expect(await code(approve(transfer))).toBe('payment_confirmation_pending');
    // The card payment settles; the transfer can no longer settle the same invoice.
    const { provider_reference: reference } = await db
      .selectFrom('payment_attempts')
      .select('provider_reference')
      .where('id', '=', started.attemptId)
      .executeTakeFirstOrThrow();
    gateway.completeCheckout(reference as string, 'pay');
    const event = gateway.signedEvent(reference as string, 'payment.succeeded');
    await receiveWebhook(deps, Buffer.from(event.body), event.headers);
    await processWebhookEvents(deps);
    expect(await code(approve(transfer))).toBe('invoice_not_open');
    const events = await db
      .selectFrom('accounting_events')
      .select('id')
      .where('retailer_id', '=', id)
      .where('kind', '=', 'invoice_settled')
      .execute();
    expect(events).toHaveLength(1);
    // Finance rejects it explicitly (the funds go back outside the platform).
    await approve(transfer, false);
  });
});

describe('owner decision 14 with renewals: on-time and late transfers keep the R3 rules', () => {
  /** An active quarterly manual retailer whose renewal invoice is open; returns its renewal date. */
  async function renewing() {
    const { id, invoice } = await awaitingPayment(3);
    clock.set('2027-01-04T10:00:00.000Z');
    await payByCard(id, invoice.id);
    const renewalAt = (await sub(id)).paid_through as Date;
    clock.set(new Date(renewalAt.getTime() - 13 * DAY));
    await runBillingCycle(deps); // the manual renewal invoice, 14 days ahead
    const renewal = await db
      .selectFrom('invoices')
      .selectAll()
      .where('retailer_id', '=', id)
      .where('kind', '=', 'renewal')
      .executeTakeFirstOrThrow();
    return { id, renewalAt, renewal };
  }

  it('on time: funds cleared before the renewal date keep the renewal date; the frozen days until approval are compensable', async () => {
    const { id, renewalAt, renewal } = await renewing();
    clock.set(renewalAt);
    await runBillingCycle(deps); // manual renewal unpaid at the deadline: frozen
    expect((await sub(id)).status).toBe('frozen');
    clock.set(new Date(renewalAt.getTime() + 2 * DAY));
    const valueDate = localDateOf(new Date(renewalAt.getTime() - DAY), BEIRUT);
    const transfer = await propose(renewal.reference, renewal.total_minor, valueDate);
    await approve(transfer);
    const after = await sub(id);
    expect(after.status).toBe('active');
    // On time: appended to the card-dated boundary in its own (UTC) calendar.
    expect(after.paid_through?.toISOString()).toBe(addMonths(renewalAt, 3).toISOString());
    // Earning during the freeze stays ineligible: the later settlement does not rewrite it.
    expect(await loadHistoricalEntitlement(db, id, new Date(renewalAt.getTime() + DAY))).toMatchObject({
      status: 'ineligible',
    });
    const compensation = await db
      .selectFrom('entitlement_compensations')
      .selectAll()
      .where('retailer_id', '=', id)
      .executeTakeFirstOrThrow();
    expect(compensation.unavailable_from.toISOString()).toBe(renewalAt.toISOString());
    expect(compensation.unavailable_until.toISOString()).toBe(clock.now().toISOString());
  });

  it('late: funds cleared after the renewal date start a full new term at the value date', async () => {
    const { id, renewalAt, renewal } = await renewing();
    clock.set(renewalAt);
    await runBillingCycle(deps);
    clock.set(new Date(renewalAt.getTime() + 4 * DAY));
    const valueDate = localDateOf(new Date(renewalAt.getTime() + 3 * DAY), BEIRUT);
    const transfer = await propose(renewal.reference, renewal.total_minor, valueDate);
    await approve(transfer);
    const valueInstant = zonedToUtc(valueDate, '00:00', BEIRUT);
    const after = await sub(id);
    expect(after.term_started_at?.toISOString()).toBe(valueInstant.toISOString());
    expect(after.paid_through?.toISOString()).toBe(addTermMonths(valueInstant, 3, BEIRUT).toISOString());
    // Only the paid time between the value date and the approval is a compensation suggestion.
    const compensation = await db
      .selectFrom('entitlement_compensations')
      .selectAll()
      .where('retailer_id', '=', id)
      .executeTakeFirstOrThrow();
    expect(compensation.unavailable_from.toISOString()).toBe(valueInstant.toISOString());
    expect(compensation.unavailable_until.toISOString()).toBe(clock.now().toISOString());
  });
});

/**
 * Finding 1: date-only bank terms are counted in the market's local calendar, and every record
 * of the same boundary agrees (subscription, invoice, invoice lines, covered period, compensation).
 * Extensions and on-time renewals append in the boundary's own calendar, whichever channel pays.
 */
describe('market-calendar term boundaries and mixed payment channels', () => {
  const local = (instant: Date | null | undefined) =>
    instant ? `${localDateOf(instant, BEIRUT)} ${localTimeOf(instant, BEIRUT)}` : null;

  /** Every record of the current term agrees on its start and end. */
  async function consistent(retailerId: string, invoiceId: string) {
    const subscription = await sub(retailerId);
    const invoice = await db
      .selectFrom('invoices')
      .selectAll()
      .where('id', '=', invoiceId)
      .executeTakeFirstOrThrow();
    const lines = await db
      .selectFrom('invoice_lines')
      .select(['service_start', 'service_end'])
      .where('invoice_id', '=', invoiceId)
      .where('kind', 'in', ['base', 'addon'])
      .execute();
    const period = await db
      .selectFrom('covered_periods')
      .selectAll()
      .where('invoice_id', '=', invoiceId)
      .executeTakeFirstOrThrow();
    expect(invoice.service_end?.toISOString()).toBe(subscription.paid_through?.toISOString());
    expect(period.ends_at.toISOString()).toBe(subscription.paid_through?.toISOString());
    expect(period.starts_at.toISOString()).toBe(invoice.service_start?.toISOString());
    for (const line of lines) {
      expect(line.service_start.toISOString()).toBe(invoice.service_start?.toISOString());
      expect(line.service_end.toISOString()).toBe(invoice.service_end?.toISOString());
    }
    return { subscription, invoice, period };
  }

  it('a March 1 value date pays through June 1, 00:00 Beirut; a card extension and an on-time card renewal keep that calendar', async () => {
    const { id, invoice } = await awaitingPayment(3);
    clock.set('2027-03-02T10:00:00.000Z'); // approved the day after the funds cleared
    await approve(await propose(invoice.reference, invoice.total_minor, '2027-03-01'));
    const first = await consistent(id, invoice.id);
    expect(local(first.subscription.term_started_at)).toBe('2027-03-01 00:00');
    expect(local(first.subscription.paid_through)).toBe('2027-06-01 00:00');
    expect(first.period.calendar_zone).toBe(BEIRUT);
    // The approval delay's compensation uses the same paid service period.
    const compensation = await db
      .selectFrom('entitlement_compensations')
      .selectAll()
      .where('retailer_id', '=', id)
      .executeTakeFirstOrThrow();
    expect(compensation.service_start?.toISOString()).toBe(first.subscription.term_started_at?.toISOString());
    expect(compensation.service_end?.toISOString()).toBe(first.subscription.paid_through?.toISOString());
    expect(compensation.unavailable_intervals).toEqual([
      { from: first.subscription.term_started_at?.toISOString(), until: '2027-03-02T10:00:00.000Z' },
    ]);

    // A card-paid extension appends to the bank-dated boundary in its calendar.
    const quote = await createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'extension', term: 3 });
    expect(local(new Date(quote.newPaidThrough))).toBe('2027-09-01 00:00');
    const { invoiceId: extension } = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      quoteId: quote.quoteId,
    });
    await payByCard(id, extension);
    const extended = await consistent(id, extension);
    expect(local(extended.invoice.service_start)).toBe('2027-06-01 00:00');
    expect(local(extended.subscription.paid_through)).toBe('2027-09-01 00:00');
    expect(extended.period.calendar_zone).toBe(BEIRUT);
    expect(extended.subscription.paid_through?.toISOString()).toBe(quote.newPaidThrough);

    // A manual renewal paid by card before the deadline keeps the date and the calendar.
    const deadline = extended.subscription.paid_through as Date;
    clock.set(new Date(deadline.getTime() - 2 * DAY));
    await runBillingCycle(deps); // issues the manual renewal invoice ahead of the deadline
    const renewal = await db
      .selectFrom('invoices')
      .select('id')
      .where('retailer_id', '=', id)
      .where('kind', '=', 'renewal')
      .executeTakeFirstOrThrow();
    await payByCard(id, renewal.id);
    const renewed = await consistent(id, renewal.id);
    expect(renewed.subscription.term_started_at?.toISOString()).toBe(deadline.toISOString());
    expect(local(renewed.subscription.paid_through)).toBe('2027-12-01 00:00'); // after the October clock change
    expect(renewed.period.calendar_zone).toBe(BEIRUT);
  });

  it('a card-dated term extended by bank transfer stays in its UTC calendar; the extension starts at the boundary', async () => {
    const { id, invoice } = await awaitingPayment(3);
    await payByCard(id, invoice.id);
    const start = (await sub(id)).term_started_at as Date;
    expect((await consistent(id, invoice.id)).period.calendar_zone).toBeNull();
    clock.set(new Date(start.getTime() + 10 * DAY));
    const quote = await createQuote(deps, { actorUserId: OWNER, retailerId: id, kind: 'extension', term: 3 });
    const { invoiceId: extension } = await commitQuote(deps, {
      actorUserId: OWNER,
      retailerId: id,
      quoteId: quote.quoteId,
    });
    const ext = await db
      .selectFrom('invoices')
      .selectAll()
      .where('id', '=', extension)
      .executeTakeFirstOrThrow();
    await approve(
      await propose(ext.reference, ext.total_minor, localDateOf(clock.now(), BEIRUT), 'SYNTH-BANK-EXT'),
    );
    const extended = await consistent(id, extension);
    expect(extended.invoice.service_start?.toISOString()).toBe(addMonths(start, 3).toISOString());
    expect(extended.subscription.paid_through?.toISOString()).toBe(
      addMonths(addMonths(start, 3), 3).toISOString(),
    );
    expect(extended.period.calendar_zone).toBeNull();
    // An extension is not a late payment: nothing to compensate.
    expect(
      await db.selectFrom('entitlement_compensations').select('id').where('retailer_id', '=', id).execute(),
    ).toEqual([]);
  });
});
