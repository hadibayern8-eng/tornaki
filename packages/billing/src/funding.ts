import { allocateFunding, type RootRow } from '@tornaki/domain';
import type { Trx } from './context.js';

/**
 * Durable invoice-line funding (business-flow revision R7; docs/product/billing.md). Recorded in
 * the settlement transaction from stored data only (lines, credit applications and the settling
 * attempt), so it is deterministic: an invoice settled before migration 0005 gets the same rows
 * the first time a refund needs them. Recording twice is refused by a unique index.
 */
async function storedRows(trx: Trx, invoiceId: string): Promise<RootRow[]> {
  const rows = await trx
    .selectFrom('invoice_line_funding')
    .select(['line_id', 'root_kind', 'attempt_id', 'credit_id', 'via_line_id', 'amount_minor'])
    .where('invoice_id', '=', invoiceId)
    .execute();
  return rows.map((row) => ({
    lineId: row.line_id,
    rootKind: row.root_kind,
    attemptId: row.attempt_id,
    creditId: row.credit_id,
    viaLineId: row.via_line_id,
    amountMinor: row.amount_minor,
  }));
}

/** Root rows of one line, recording its invoice's funding first if needed. */
async function rowsOfLine(trx: Trx, lineId: string, now: Date, depth: number): Promise<RootRow[]> {
  const line = await trx
    .selectFrom('invoice_lines')
    .select('invoice_id')
    .where('id', '=', lineId)
    .executeTakeFirstOrThrow();
  const rows = await ensureInvoiceFunding(trx, line.invoice_id, now, depth + 1);
  return rows.filter((row) => row.lineId === lineId);
}

export async function ensureInvoiceFunding(
  trx: Trx,
  invoiceId: string,
  now: Date,
  depth = 0,
): Promise<RootRow[]> {
  if (depth > 50) throw new Error('Funding chain too deep');
  // Lock the invoice first: two transactions computing the same invoice's rows (for example,
  // two shops rejected at once on an invoice settled before 0005) serialize here, and the second
  // finds the first one's rows instead of colliding on the unique index.
  const invoice = await trx
    .selectFrom('invoices')
    .select(['id', 'retailer_id', 'status', 'paid_by_attempt_id'])
    .where('id', '=', invoiceId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const existing = await storedRows(trx, invoiceId);
  if (existing.length > 0) return existing;
  if (invoice.status !== 'paid' || !invoice.paid_by_attempt_id) return [];
  const lines = await trx
    .selectFrom('invoice_lines')
    .select(['id', 'kind', 'slot_id', 'amount_minor', 'source_line_id'])
    .where('invoice_id', '=', invoiceId)
    .where('active', '=', true)
    .execute();
  const attempt = await trx
    .selectFrom('payment_attempts')
    .select(['id', 'amount_minor'])
    .where('id', '=', invoice.paid_by_attempt_id)
    .executeTakeFirstOrThrow();
  const applications = await trx
    .selectFrom('credit_applications')
    .select(['credit_id', 'amount_minor'])
    .where('invoice_id', '=', invoiceId)
    .where('released_at', 'is', null)
    .execute();
  const credits = lines.filter((line) => line.kind === 'unused_credit' && line.source_line_id);
  const sourceRoots = new Map<string, RootRow[]>();
  for (const credit of credits) {
    const source = credit.source_line_id as string;
    if (!sourceRoots.has(source)) sourceRoots.set(source, await rowsOfLine(trx, source, now, depth));
  }
  const rows = allocateFunding({
    charges: lines
      .filter((line) => line.kind === 'base' || line.kind === 'addon')
      .map((line) => ({
        id: line.id,
        kind: line.kind as 'base' | 'addon',
        slotId: line.slot_id,
        amountMinor: line.amount_minor,
      })),
    unusedCredits: credits.map((line) => ({
      id: line.id,
      slotId: line.slot_id,
      sourceLineId: line.source_line_id as string,
      amountMinor: line.amount_minor,
    })),
    sourceRoots,
    accountCredits: applications.map((row) => ({ creditId: row.credit_id, amountMinor: row.amount_minor })),
    cash: attempt.amount_minor > 0 ? { attemptId: attempt.id, amountMinor: attempt.amount_minor } : null,
  });
  if (rows.length > 0) {
    await trx
      .insertInto('invoice_line_funding')
      .values(
        rows.map((row) => ({
          retailer_id: invoice.retailer_id,
          invoice_id: invoiceId,
          line_id: row.lineId,
          root_kind: row.rootKind,
          attempt_id: row.attemptId,
          credit_id: row.creditId,
          via_line_id: row.viaLineId,
          amount_minor: row.amountMinor,
          created_at: now,
        })),
      )
      .execute();
  }
  return rows;
}
