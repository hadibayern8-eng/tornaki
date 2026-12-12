import type { Kysely, Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import {
  SHARING_MODES,
  earningRuleOf,
  snapshotProblems,
  versionWindowAt,
  type EarningRule,
  type SharingMode,
  type VersionWindowRefusal,
} from '@tornaki/domain';
import { termsOf } from './program-rows.js';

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
  | { ok: false; reason: 'program_not_found' | 'program_not_published' | VersionWindowRefusal }
  | {
      ok: false;
      reason: 'version_snapshot_invalid';
      /** Which snapshot fields are malformed or contradict the program (an actionable diagnostic). */
      fields: string[];
      version: number;
    };

export async function resolveProgramVersionAt(
  db: Kysely<Database> | Transaction<Database>,
  programId: string,
  at: Date,
): Promise<VersionResolution> {
  const program = await db.selectFrom('programs').selectAll().where('id', '=', programId).executeTakeFirst();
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
  // Fail closed on a malformed or contradictory snapshot: the program row's commercial terms are
  // immutable since publication, so every version must carry exactly them.
  const fields = snapshotProblems(snapshot.terms, termsOf(program), snapshot.ends_at);
  const terms = (snapshot.terms ?? {}) as { earning?: unknown; sharing?: unknown };
  const earning = earningRuleOf(terms.earning);
  const sharing = terms.sharing;
  if (!(SHARING_MODES as readonly string[]).includes(String(sharing)) && !fields.includes('sharing'))
    fields.push('sharing');
  if (fields.length > 0 || !earning) {
    return {
      ok: false,
      reason: 'version_snapshot_invalid',
      fields: fields.length > 0 ? fields : ['earning'],
      version: snapshot.version,
    };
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
