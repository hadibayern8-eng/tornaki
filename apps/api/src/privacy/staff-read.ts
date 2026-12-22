import type { Kysely, Transaction } from 'kysely';
import { insertAuditEvent, type Database } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';

/**
 * Staff reads of customer-linked records (owner decision 51, D12; AUD-01; docs/decisions/0021,
 * section 9). One audit event per read: who, where, which record and of whose; never its content, a
 * code, a token or a phone number. Written in its own statement: a read has no transaction to share,
 * and an audit row that could not be written fails the read.
 */
export type StaffReadKind =
  | 'purchase_lookup'
  | 'purchase_detail'
  | 'shop_history'
  | 'case_list'
  | 'case_detail'
  | 'complaint_list'
  | 'complaint_detail'
  | 'support_queue'
  | 'support_case';

export async function auditStaffRead(
  db: Kysely<Database> | Transaction<Database>,
  clock: Clock,
  read: {
    actorUserId: string;
    kind: StaffReadKind;
    retailerId?: string | null;
    shopId?: string | null;
    /** The customer whose record was read, when it is one customer's. */
    subjectUserId?: string | null;
    recordId?: string | null;
    /** How many records a list showed. */
    count?: number;
    /**
     * The records one page of a list showed (owner decision 52, P05-08): every record read is named in
     * the one event of its page, so a bounded page costs one audit row, never one per record.
     */
    recordIds?: string[];
    /** The read went through the platform console (support). */
    platform?: boolean;
  },
): Promise<void> {
  await insertAuditEvent(db, clock.now(), {
    action: `staff_read.${read.kind}`,
    actorUserId: read.actorUserId,
    subjectUserId: read.subjectUserId ?? null,
    retailerId: read.retailerId ?? null,
    shopId: read.shopId ?? null,
    details: {
      recordId: read.recordId ?? null,
      ...(read.count === undefined ? {} : { count: read.count }),
      // Identifiers only, comma-separated (audit details hold flat values).
      ...(read.recordIds === undefined ? {} : { recordIds: read.recordIds.join(',') }),
      ...(read.platform ? { platform: true } : {}),
    },
  });
}
