import type { Kysely, Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';

/**
 * Security-relevant decisions, written in the same transaction as the change they record.
 * Details hold identifiers and outcomes only: never tokens, codes, full phone numbers or
 * provider payloads.
 */
export type AuditAction =
  | 'session.created'
  | 'session.revoked'
  | 'session.refresh_reuse'
  | 'user.created'
  | 'identity.linked'
  | 'identity.unlinked'
  | 'identity.link_refused'
  | 'identity.reconciled'
  | 'identity.sign_in_refused'
  | 'phone.verified'
  | 'phone.released'
  | 'phone.reassignment_refused'
  | 'mfa.verified'
  | 'mfa.recovered'
  | 'assignment.revoked'
  | 'shift.started';

export interface AuditEvent {
  action: AuditAction;
  actorUserId?: string | null;
  subjectUserId?: string | null;
  retailerId?: string | null;
  shopId?: string | null;
  details?: Record<string, string | number | boolean | null>;
}

export async function writeAudit(
  db: Kysely<Database> | Transaction<Database>,
  clock: Clock,
  event: AuditEvent,
): Promise<void> {
  await db
    .insertInto('audit_events')
    .values({
      occurred_at: clock.now(),
      action: event.action,
      actor_user_id: event.actorUserId ?? null,
      subject_user_id: event.subjectUserId ?? null,
      retailer_id: event.retailerId ?? null,
      shop_id: event.shopId ?? null,
      details: JSON.stringify(event.details ?? {}),
    })
    .execute();
}
