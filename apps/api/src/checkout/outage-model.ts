import type { Kysely, Selectable, Transaction } from 'kysely';
import { localDateText, type Database, type OutageClaimsTable } from '@tornaki/db';

export type OutageClaimRow = Selectable<OutageClaimsTable>;
type Db = Kysely<Database> | Transaction<Database>;
export type ProofStatus = 'quarantined' | 'clean' | 'rejected';

/** The scan status of each claim's proof, in one query. */
export async function proofStatuses(db: Db, claimIds: readonly string[]): Promise<Map<string, ProofStatus>> {
  if (claimIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('outage_evidence')
    .select(['outage_claim_id', 'scan_status'])
    .where('outage_claim_id', 'in', [...claimIds])
    .execute();
  return new Map(rows.map((row) => [row.outage_claim_id, row.scan_status]));
}

/** An outage claim as its customer and its reviewing manager see it. */
export function outageClaimView(row: OutageClaimRow, evidenceStatus: ProofStatus | null) {
  return {
    id: row.id,
    shopId: row.shop_id,
    status: row.status,
    version: row.version,
    purchasedAt: row.purchased_at.toISOString(),
    businessDate: localDateText(row.business_date),
    receiptReference: row.receipt_reference,
    tillId: row.till_id,
    submittedAt: row.submitted_at.toISOString(),
    decidedAt: row.decided_at?.toISOString() ?? null,
    decisionReason: row.decision_reason,
    credited: row.credited ?? null,
    evidenceStatus,
  };
}
