import type { Kysely, Transaction } from 'kysely';
import { insertAuditEvent, type Database } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';

/**
 * Security-relevant decisions, written in the same transaction as the change they record.
 * Details hold identifiers and outcomes only: never tokens, codes, full phone numbers,
 * evidence content or provider payloads. Billing and reconciliation actions are audited by
 * @tornaki/billing with the same writer.
 */
export type AuditAction =
  | 'session.created'
  | 'session.revoked'
  | 'session.refresh_reuse'
  | 'user.created'
  | 'identity.linked'
  | 'identity.unlinked'
  | 'identity.link_refused'
  // Owner decision 77: kinds of method, identifiers and reasons, never a credential, a code or a number
  | 'identity.unlink_refused'
  | 'identity.change_proof_given'
  | 'identity.change_proof_refused'
  | 'identity.reconciled'
  | 'identity.sign_in_refused'
  | 'phone.verified'
  | 'phone.released'
  | 'phone.reassignment_refused'
  // Owner decision 75: which kind of method, never a credential, a code or a number
  | 'privacy.deletion_proof_given'
  | 'privacy.deletion_proof_refused'
  | 'mfa.verified'
  | 'mfa.recovered'
  | 'assignment.revoked'
  | 'assignment.granted'
  | 'shift.started'
  | 'retailer.registered'
  | 'retailer.updated'
  | 'brand.created'
  | 'shop.created'
  | 'shop.pos_parking_changed'
  | 'shop.activated'
  | 'shop.rejected'
  | 'verification.submitted'
  | 'verification.claimed'
  | 'verification.decided'
  | 'evidence.uploaded'
  | 'evidence.scanned'
  | 'evidence.accessed'
  | 'evidence.access_denied'
  | 'moderation.decided'
  | 'invitation.created'
  | 'invitation.accepted'
  | 'invitation.revoked'
  | 'platform_staff.granted'
  | 'platform_staff.revoked'
  | 'platform.access_denied'
  // Phase 03
  | 'contact_email.code_sent'
  | 'contact_email.verified'
  | 'program.draft_created'
  | 'program.draft_updated'
  | 'program.published'
  | 'program.publish_refused'
  | 'program.corrected'
  | 'program.extended'
  | 'ledger.reversed'
  | 'ledger.adjusted'
  // Phase 04 (details hold identifiers and outcomes only: never a QR or pending-claim token,
  // a receipt image or a phone number)
  | 'sale.created'
  | 'sale.qr_issued'
  | 'sale.edited'
  | 'sale.scanned'
  | 'sale.parked'
  | 'sale.resumed'
  | 'sale.offer_closed'
  | 'sale.claimed'
  | 'sale.offer_approved'
  | 'sale.offer_refused'
  | 'sale.settled'
  | 'sale.voided'
  | 'sale.outage_reconciled'
  | 'outage_claim.submitted'
  | 'outage_claim.decided'
  | 'outage_evidence.scanned'
  | 'outage_evidence.deleted'
  | 'outage_evidence.deletion_failed'
  | 'outage_evidence.accessed'
  // Phase 06 checkpoint 2 (owner decision 59): identifiers and states only, never a reason's text in full
  | 'platform_flag.changed'
  | 'shop.opening_hours_replaced'
  // Phase 06 checkpoint 3 (owner decision 61): identifiers and states only, never a push token or a zone
  | 'marketing_consent.granted'
  | 'marketing_consent.withdrawn'
  | 'marketing_preference.brand_muted'
  | 'marketing_preference.brand_unmuted'
  | 'marketing_preference.program_muted'
  | 'marketing_preference.program_unmuted'
  | 'device_binding.attached'
  | 'device_binding.detached';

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
  await insertAuditEvent(db, clock.now(), event);
}
