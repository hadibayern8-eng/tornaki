import type { Kysely, Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import { loadHistoricalEntitlement } from '@tornaki/billing';
import {
  earningInputFor,
  selectPrograms,
  templateOf,
  type PurchaseInputs,
  type SelectionCandidate,
  type SelectionResult,
  type SharingMode,
} from '@tornaki/domain';
import { termsOf } from '../loyalty/program-rows.js';
import { resolveProgramVersionAt } from '../loyalty/program-versions.js';

type Db = Kysely<Database> | Transaction<Database>;

/**
 * Which programs one purchase at one shop credits, judged at the purchase instant (business flow:
 * "Evaluate the sale against the program rules, paid coverage and expiry at the original purchase
 * time"; docs/decisions/0015 and 0017). The same function answers the cashier at creation, the
 * shopper at the claim and the manager at an outage approval, so all three agree:
 *
 * - candidates are the shop's published programs of this retailer whose window contains `at`
 *   (the program-shop keys keep them in the shop's brand);
 * - each is bound to the published version in force at `at` and judged by that snapshot;
 * - earning is allowed only where historical entitlement says the shop's benefits were live at
 *   `at`; an unresolved history is reported, never guessed;
 * - `selectPrograms` (packages/domain) builds the sharing set and the exclusive options from each
 *   program's own inputs (`programEarningInputs`), never from one shared value.
 */
export interface PurchaseSelection extends SelectionResult {
  entitlement: 'eligible' | 'ineligible' | 'unresolved';
  /** Display facts for each candidate program. */
  programs: Map<
    string,
    {
      name: string;
      template: string;
      endsAt: Date;
      threshold: number;
      mechanic: string;
      emblem: string;
      sharing: SharingMode;
      /** What to enter for it, by the version then in force; null when it was not open to this shop. */
      input: ReturnType<typeof earningInputFor> | null;
    }
  >;
}

export async function purchaseSelection(
  db: Db,
  input: { retailerId: string; shopId: string; at: Date; purchase: PurchaseInputs },
): Promise<PurchaseSelection> {
  const rows = await db
    .selectFrom('programs as p')
    .innerJoin('program_shops as ps', 'ps.program_id', 'p.id')
    .selectAll('p')
    .where('ps.shop_id', '=', input.shopId)
    .where('p.retailer_id', '=', input.retailerId)
    .where('p.status', '=', 'published')
    .where('p.starts_at', '<=', input.at)
    .where('p.ends_at', '>', input.at)
    .orderBy('p.id')
    .execute();
  const history = await loadHistoricalEntitlement(db, input.retailerId, input.at, input.shopId);
  const earningAllowed = history.status === 'eligible';
  const candidates: SelectionCandidate[] = [];
  const programs: PurchaseSelection['programs'] = new Map();
  for (const row of rows) {
    const resolved = await resolveProgramVersionAt(db, row.id, input.at);
    const bound = resolved.ok ? resolved.version : null;
    const terms = termsOf(row);
    candidates.push({
      programId: row.id,
      version: bound?.version ?? row.current_version ?? 1,
      status: row.status,
      startsAt: row.starts_at,
      endsAt: bound?.endsAt ?? row.ends_at,
      sharing: bound?.sharing ?? row.sharing,
      earning: bound?.earning ?? terms.earning,
      participating: bound ? bound.shopIds.includes(input.shopId) : false,
      earningAllowed,
      snapshotInvalid: !resolved.ok,
    });
    programs.set(row.id, {
      name: row.name,
      template: templateOf(row.mechanic),
      endsAt: row.ends_at,
      threshold: row.threshold,
      mechanic: row.mechanic,
      emblem: row.emblem,
      sharing: bound?.sharing ?? row.sharing,
      input: bound?.shopIds.includes(input.shopId) ? earningInputFor(bound.earning) : null,
    });
  }
  const result = selectPrograms(candidates, input.purchase, input.at);
  return { ...result, entitlement: history.status, programs };
}

/** The serializable form stored on the sale and shown to the shopper before the claim. */
export function selectionView(selection: PurchaseSelection) {
  const named = (programId: string) => {
    const facts = selection.programs.get(programId);
    return {
      programId,
      name: facts?.name ?? '',
      template: facts?.template ?? null,
      threshold: facts?.threshold ?? null,
      emblem: facts?.emblem ?? null,
    };
  };
  return {
    automatic: selection.automatic,
    options: selection.options.map((option) => ({
      kind: option.kind,
      programs: option.programs.map((program) => ({ ...named(program.programId), ...program })),
    })),
    excluded: selection.excluded.map((entry) => ({ ...named(entry.programId), reason: entry.reason })),
  };
}

export type SelectionView = ReturnType<typeof selectionView>;
