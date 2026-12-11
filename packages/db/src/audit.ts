import type { Kysely, Transaction } from 'kysely';
import type { Database } from './schema.js';

/**
 * Append one security- or finance-relevant decision to audit_events, inside the caller's
 * transaction so it commits with the change it records. Details hold identifiers and outcomes
 * only: never tokens, codes, full phone numbers, evidence content or provider payloads.
 */
export interface AuditRecord {
  action: string;
  actorUserId?: string | null;
  subjectUserId?: string | null;
  retailerId?: string | null;
  shopId?: string | null;
  details?: Record<string, string | number | boolean | null>;
}

export async function insertAuditEvent(
  db: Kysely<Database> | Transaction<Database>,
  occurredAt: Date,
  event: AuditRecord,
): Promise<void> {
  await db
    .insertInto('audit_events')
    .values({
      occurred_at: occurredAt,
      action: event.action,
      actor_user_id: event.actorUserId ?? null,
      subject_user_id: event.subjectUserId ?? null,
      retailer_id: event.retailerId ?? null,
      shop_id: event.shopId ?? null,
      details: JSON.stringify(event.details ?? {}),
    })
    .execute();
}
