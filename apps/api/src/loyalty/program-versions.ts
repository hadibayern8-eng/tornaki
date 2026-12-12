import type { Kysely, Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import {
  SHARING_MODES,
  earningRuleOf,
  versionWindowAt,
  type EarningRule,
  type SharingMode,
  type VersionWindowRefusal,
} from '@tornaki/domain';

/**
 * The published program version applicable at a purchase instant (docs/decisions/0015). The
 * ledger judges every purchase under this version's immutable snapshot (`program_versions`):
 * its earning rule, sharing mode, participating shops and end. Phase 04 uses the same function to
 * check a customer's selection for a purchase, a pending claim or an outage receipt.
 */
export interface ApplicableVersion {
  programId: string;
  retailerId: string;
  version: number;
  earning: EarningRule;
  sharing: SharingMode;
  shopIds: string[];
  startsAt: Date;
  endsAt: Date;
  /** When this version was published. */
  createdAt: Date;
}

export type VersionResolution =
  | { ok: true; version: ApplicableVersion }
  | {
      ok: false;
      reason:
        'program_not_found' | 'program_not_published' | 'version_snapshot_invalid' | VersionWindowRefusal;
    };

export async function resolveProgramVersionAt(
  db: Kysely<Database> | Transaction<Database>,
  programId: string,
  at: Date,
): Promise<VersionResolution> {
  const program = await db
    .selectFrom('programs')
    .select(['id', 'retailer_id', 'status', 'starts_at'])
    .where('id', '=', programId)
    .executeTakeFirst();
  if (!program) return { ok: false, reason: 'program_not_found' };
  if (program.status !== 'published') return { ok: false, reason: 'program_not_published' };
  const versions = await db
    .selectFrom('program_versions')
    .select(['version', 'created_at', 'ends_at', 'terms', 'shop_ids'])
    .where('program_id', '=', programId)
    .orderBy('version')
    .execute();
  const decision = versionWindowAt({
    versions: versions.map((row) => ({ ...row, createdAt: row.created_at, endsAt: row.ends_at })),
    startsAt: program.starts_at,
    at,
  });
  if (!decision.ok) return decision;
  const snapshot = decision.version;
  const terms = (snapshot.terms ?? {}) as { earning?: unknown; sharing?: unknown };
  const earning = earningRuleOf(terms.earning);
  const sharing = terms.sharing;
  if (!earning || typeof sharing !== 'string' || !(SHARING_MODES as readonly string[]).includes(sharing)) {
    return { ok: false, reason: 'version_snapshot_invalid' };
  }
  return {
    ok: true,
    version: {
      programId: program.id,
      retailerId: program.retailer_id,
      version: snapshot.version,
      earning,
      sharing: sharing as SharingMode,
      shopIds: [...snapshot.shop_ids].sort(),
      startsAt: program.starts_at,
      endsAt: snapshot.ends_at,
      createdAt: snapshot.created_at,
    },
  };
}
