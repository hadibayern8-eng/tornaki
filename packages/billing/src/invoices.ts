import type { Selectable } from 'kysely';
import type { InvoiceKind, InvoicesTable } from '@tornaki/db';
import { invoiceTotals } from '@tornaki/domain';
import {
  audit,
  marketFor,
  nextInvoiceReference,
  type PlanRow,
  type SubscriptionRow,
  type Trx,
} from './context.js';

export type InvoiceRow = Selectable<InvoicesTable>;

export interface NewLine {
  kind: 'base' | 'addon' | 'unused_credit';
  slotId?: string | null;
  planId: string;
  start: Date;
  end: Date;
  amountMinor: number;
  sourceLineId?: string | null;
}

export interface NewInvoice {
  subscription: SubscriptionRow;
  kind: InvoiceKind;
  plan: PlanRow;
  termMonths: 1 | 3 | 12 | null;
  lines: NewLine[];
  quoteId?: string | null;
  baseSubscriptionVersion?: number | null;
  renewalFor?: Date | null;
  serviceStart?: Date | null;
  serviceEnd?: Date | null;
  dueAt: Date;
  /** Noncash account credit applies once against the next charge (business flow, upgrade paragraph). */
  applyAccountCredit: boolean;
}

/**
 * Create an invoice with its lines. Available account credit is reserved for it in the same
 * transaction (released if the invoice is voided). Amounts follow invoiceTotals; the database
 * re-checks the arithmetic with invoices_totals_check.
 */
export async function createInvoice(trx: Trx, now: Date, input: NewInvoice): Promise<InvoiceRow> {
  const sub = input.subscription;
  const charges = input.lines
    .filter((line) => line.kind !== 'unused_credit')
    .reduce((s, l) => s + l.amountMinor, 0);
  const unused = input.lines
    .filter((line) => line.kind === 'unused_credit')
    .reduce((s, l) => s + l.amountMinor, 0);
  const market = await marketFor(trx, sub.retailer_id);
  const credits = input.applyAccountCredit
    ? await trx
        .selectFrom('account_credits')
        .select(['id', 'remaining_minor'])
        .where('retailer_id', '=', sub.retailer_id)
        .where('remaining_minor', '>', 0)
        .where('currency', '=', input.plan.currency)
        .orderBy('created_at')
        .orderBy('id')
        .forUpdate()
        .execute()
    : [];
  const available = credits.reduce((sum, credit) => sum + credit.remaining_minor, 0);
  const totals = invoiceTotals({
    chargesMinor: charges,
    unusedCreditMinor: unused,
    accountCreditAvailableMinor: available,
    taxRateBps: market?.tax_rate_bps ?? 0,
  });

  const invoice = await trx
    .insertInto('invoices')
    .values({
      retailer_id: sub.retailer_id,
      subscription_id: sub.id,
      reference: await nextInvoiceReference(trx, now),
      kind: input.kind,
      status: 'open',
      currency: input.plan.currency,
      plan_id: input.plan.id,
      term_months: input.termMonths,
      subtotal_minor: totals.subtotalMinor,
      unused_credit_minor: totals.unusedCreditMinor,
      account_credit_minor: totals.accountCreditMinor,
      tax_minor: totals.taxMinor,
      tax_rate_bps: market?.tax_rate_bps ?? 0,
      tax_confirmed: market?.tax_confirmed ?? false,
      total_minor: totals.totalMinor,
      excess_credit_minor: totals.excessCreditMinor,
      quote_id: input.quoteId ?? null,
      base_subscription_version: input.baseSubscriptionVersion ?? null,
      renewal_for: input.renewalFor ?? null,
      service_start: input.serviceStart ?? null,
      service_end: input.serviceEnd ?? null,
      due_at: input.dueAt,
      created_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();

  if (input.lines.length > 0) {
    await trx
      .insertInto('invoice_lines')
      .values(
        input.lines.map((line) => ({
          retailer_id: sub.retailer_id,
          invoice_id: invoice.id,
          kind: line.kind,
          slot_id: line.slotId ?? null,
          plan_id: line.planId,
          service_start: line.start,
          service_end: line.end,
          amount_minor: line.amountMinor,
          source_line_id: line.sourceLineId ?? null,
        })),
      )
      .execute();
  }

  let toApply = totals.accountCreditMinor;
  for (const credit of credits) {
    if (toApply <= 0) break;
    const amount = Math.min(credit.remaining_minor, toApply);
    toApply -= amount;
    await trx
      .updateTable('account_credits')
      .set((eb) => ({ remaining_minor: eb('remaining_minor', '-', amount) }))
      .where('id', '=', credit.id)
      .execute();
    await trx
      .insertInto('credit_applications')
      .values({
        retailer_id: sub.retailer_id,
        credit_id: credit.id,
        invoice_id: invoice.id,
        amount_minor: amount,
        created_at: now,
      })
      .execute();
  }

  await audit(trx, now, 'billing.invoice_created', sub.retailer_id, null, {
    invoiceId: invoice.id,
    kind: invoice.kind,
    totalMinor: invoice.total_minor,
    currency: invoice.currency,
  });
  return invoice;
}

/**
 * Void an open invoice that nobody paid: its credit lines stop counting (so the source lines can
 * be credited again later), reserved account credit returns, and pending add-on slots are void.
 */
export async function voidInvoice(trx: Trx, now: Date, invoiceId: string, reason: string): Promise<boolean> {
  const voided = await trx
    .updateTable('invoices')
    .set({ status: 'void', voided_at: now, void_reason: reason })
    .where('id', '=', invoiceId)
    .where('status', '=', 'open')
    .returning(['id', 'retailer_id'])
    .executeTakeFirst();
  if (!voided) return false;
  await trx.updateTable('invoice_lines').set({ active: false }).where('invoice_id', '=', invoiceId).execute();
  const applications = await trx
    .selectFrom('credit_applications')
    .select(['id', 'credit_id', 'amount_minor'])
    .where('invoice_id', '=', invoiceId)
    .where('released_at', 'is', null)
    .execute();
  for (const application of applications) {
    await trx
      .updateTable('account_credits')
      .set((eb) => ({ remaining_minor: eb('remaining_minor', '+', application.amount_minor) }))
      .where('id', '=', application.credit_id)
      .execute();
    await trx
      .updateTable('credit_applications')
      .set({ released_at: now })
      .where('id', '=', application.id)
      .execute();
  }
  await trx
    .updateTable('subscription_slots')
    .set({ status: 'void', ended_at: now })
    .where('status', '=', 'pending_payment')
    .where('kind', '=', 'addon')
    .where('id', 'in', (eb) =>
      eb
        .selectFrom('invoice_lines')
        .select('slot_id')
        .where('invoice_id', '=', invoiceId)
        .where('slot_id', 'is not', null),
    )
    .execute();
  await audit(trx, now, 'billing.invoice_voided', voided.retailer_id, null, { invoiceId, reason });
  return true;
}

export async function lockInvoice(trx: Trx, invoiceId: string): Promise<InvoiceRow | undefined> {
  return trx.selectFrom('invoices').selectAll().where('id', '=', invoiceId).forUpdate().executeTakeFirst();
}
