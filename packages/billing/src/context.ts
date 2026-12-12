import { sql, type Kysely, type Selectable, type Transaction } from 'kysely';
import { insertAuditEvent, type Database, type PlansTable, type SubscriptionsTable } from '@tornaki/db';
import type { PlanCode, TermMonths } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import type { PaymentGateway } from './gateway.js';

export type Db = Kysely<Database>;
export type Trx = Transaction<Database>;
export type SubscriptionRow = Selectable<SubscriptionsTable>;
export type PlanRow = Selectable<PlansTable>;

export interface BillingSettings {
  /** Automatic renewal is offered only where the gateway supports stored-card renewals and it is qualified. */
  autoRenewalEnabled: boolean;
  /** How long a quote stays valid (technical default, docs/product/billing.md). */
  quoteTtlMs: number;
  /** Unpaid change invoices (add-on, extension, upgrade) are voided after this. */
  changeInvoiceTtlMs: number;
  /** Where hosted checkout returns the retailer. */
  returnUrl: (retailerId: string, invoiceId: string) => string;
}

export const DEFAULT_SETTINGS: BillingSettings = {
  autoRenewalEnabled: false,
  quoteTtlMs: 30 * 60 * 1000,
  changeInvoiceTtlMs: 24 * 60 * 60 * 1000,
  returnUrl: (retailerId, invoiceId) =>
    `http://localhost:3001/en/dashboard/subscription/?retailer=${retailerId}&invoice=${invoiceId}`,
};

export interface BillingDeps {
  db: Db;
  clock: Clock;
  gateway: PaymentGateway;
  settings: BillingSettings;
}

/** A refusal with a stable code; the API maps it to its HTTP error. */
export class BillingError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 403 | 404 | 409 | 422 | 503,
    message: string,
    /** Safe, client-facing facts that help the caller decide (never payment payloads). */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'BillingError';
  }
}

export const conflict = (code: string, message: string) => new BillingError(code, 409, message);
export const unprocessable = (code: string, message: string) => new BillingError(code, 422, message);
export const notFound = (code: string, message: string) => new BillingError(code, 404, message);

/**
 * Lock the retailer's subscription for a billing change. Every billing transaction takes this
 * lock first, then invoices, then attempts, so concurrent changes serialize per retailer and
 * cannot deadlock.
 */
export async function lockSubscription(trx: Trx, retailerId: string): Promise<SubscriptionRow | undefined> {
  return trx
    .selectFrom('subscriptions')
    .selectAll()
    .where('retailer_id', '=', retailerId)
    .forUpdate()
    .executeTakeFirst();
}

export async function requireSubscription(trx: Trx, retailerId: string): Promise<SubscriptionRow> {
  const subscription = await lockSubscription(trx, retailerId);
  if (!subscription) throw notFound('subscription_not_found', 'This retailer has no subscription yet');
  return subscription;
}

export async function planById(db: Db | Trx, id: string): Promise<PlanRow> {
  return db.selectFrom('plans').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
}

export async function planByCode(db: Db | Trx, code: PlanCode, catalogVersion: number): Promise<PlanRow> {
  const plan = await db
    .selectFrom('plans')
    .selectAll()
    .where('code', '=', code)
    .where('catalog_version', '=', catalogVersion)
    .executeTakeFirst();
  if (!plan) throw notFound('plan_not_found', 'No such plan in the catalog');
  return plan;
}

export function termOf(value: number): TermMonths {
  if (value === 1 || value === 3 || value === 12) return value;
  throw new Error(`Invalid term ${value}`);
}

/** Bump the subscription version: quotes and change invoices bound to the old one go stale. */
export async function bumpVersion(trx: Trx, subscriptionId: string, now: Date): Promise<void> {
  await trx
    .updateTable('subscriptions')
    .set((eb) => ({ version: eb('version', '+', 1), updated_at: now }))
    .where('id', '=', subscriptionId)
    .execute();
}

export async function audit(
  trx: Db | Trx,
  now: Date,
  action: string,
  retailerId: string | null,
  actorUserId: string | null,
  details: Record<string, string | number | boolean | null> = {},
): Promise<void> {
  await insertAuditEvent(trx, now, { action, retailerId, actorUserId, details });
}

export type NoticeKind =
  | 'payment_confirmed'
  | 'payment_failed'
  | 'payment_pending_confirmation'
  | 'frozen_at_grace_limit'
  | 'frozen_manual_unpaid'
  | 'refund_issued'
  | 'refund_pending_approval'
  | 'renewal_reminder'
  | 'shop_approved'
  | 'shop_rejected'
  | 'subscription_ended'
  | 'compensation_granted';

/**
 * Record a retailer notice (dashboard) and queue its email and WhatsApp delivery in the same
 * transaction (R3, rules 18 and 19). Transactional content only, never promotional.
 */
export async function notify(
  trx: Trx,
  now: Date,
  retailerId: string,
  kind: NoticeKind,
  details: Record<string, string | number | null> = {},
): Promise<void> {
  const notice = await trx
    .insertInto('retailer_notices')
    .values({ retailer_id: retailerId, kind, details: JSON.stringify(details), created_at: now })
    .returning('id')
    .executeTakeFirstOrThrow();
  await enqueue(trx, 'notification.retailer', { noticeId: notice.id, retailerId, kind });
}

export async function enqueue(trx: Trx, topic: string, payload: Record<string, unknown>): Promise<void> {
  await trx
    .insertInto('outbox')
    .values({ topic, payload: JSON.stringify(payload) })
    .execute();
}

/** The next invoice reference, unique and stable: TK-<year>-<sequence>. */
export async function nextInvoiceReference(trx: Trx, now: Date): Promise<string> {
  const { rows } = await sql<{ n: string }>`SELECT nextval('invoice_reference_seq')::text AS n`.execute(trx);
  return `TK-${now.getUTCFullYear()}-${(rows[0]?.n ?? '0').padStart(6, '0')}`;
}

/** Whether an attempt for this retailer is pending or uncertain right now. */
export async function hasOpenAttempt(db: Db | Trx, retailerId: string): Promise<boolean> {
  const row = await db
    .selectFrom('payment_attempts')
    .select('id')
    .where('retailer_id', '=', retailerId)
    .where('status', 'in', ['created', 'pending', 'uncertain'])
    .executeTakeFirst();
  return row !== undefined;
}

export async function hasUncertainAttempt(db: Db | Trx, retailerId: string): Promise<boolean> {
  const row = await db
    .selectFrom('payment_attempts')
    .select('id')
    .where('retailer_id', '=', retailerId)
    .where('status', '=', 'uncertain')
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * The calendar of a term boundary (docs/product/billing.md, "Term calendars"): the zone recorded
 * on the live covered period that ends there, or null (the UTC calendar) when none records one.
 * An extension or an on-time renewal appends to the boundary in this calendar.
 */
export async function boundaryCalendar(
  db: Db | Trx,
  subscriptionId: string,
  boundary: Date,
): Promise<string | null> {
  const row = await db
    .selectFrom('covered_periods')
    .select('calendar_zone')
    .where('subscription_id', '=', subscriptionId)
    .where('ends_at', '=', boundary)
    .where('superseded_at', 'is', null)
    .orderBy('starts_at', 'desc')
    .executeTakeFirst();
  return row?.calendar_zone ?? null;
}

export async function marketFor(db: Db | Trx, retailerId: string) {
  return db
    .selectFrom('retailers as r')
    .leftJoin('markets as m', 'm.country_code', 'r.country_code')
    .select([
      'r.country_code',
      'm.billing_supported',
      'm.billing_currency',
      'm.tax_rate_bps',
      'm.tax_confirmed',
      'm.bank_transfer_supported',
      'm.time_zone',
    ])
    .where('r.id', '=', retailerId)
    .executeTakeFirst();
}
