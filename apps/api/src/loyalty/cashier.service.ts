import type { Kysely } from 'kysely';
import type { z } from 'zod';
import type { Database } from '@tornaki/db';
import { loadEffectiveEntitlement } from '@tornaki/billing';
import { earningInputFor, selectPrograms, templateOf, type SelectionCandidate } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import type { programSelectionRequest } from '@tornaki/contracts';
import type { Principal } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { termsOf, type ProgramRow } from './program-rows.js';

/**
 * Cashier read models for the selected shop (business flow: Cashier checkout, "one tile per
 * active loyalty program at the selected shop"). The actor must hold an active cashier or
 * manager assignment at this shop (`qr.purchase.issue`); a foreign or unknown shop answers the
 * same 403. Availability follows effective entitlement for this shop at the injected clock, so a
 * stopped worker never keeps a frozen retailer's tiles available.
 *
 * Purchase QR issuance, claims and settlement arrive in phase 04.
 */
export type TileStatus = 'available' | 'frozen' | 'inactive';

export class CashierProgramsService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
  ) {}

  async #shopPrograms(shopId: string, now: Date): Promise<ProgramRow[]> {
    // Published programs whose window contains now; drafts, scheduled and expired are not tiles.
    return this.db
      .selectFrom('programs as p')
      .innerJoin('program_shops as ps', 'ps.program_id', 'p.id')
      .selectAll('p')
      .where('ps.shop_id', '=', shopId)
      .where('p.status', '=', 'published')
      .where('p.starts_at', '<=', now)
      .where('p.ends_at', '>', now)
      .orderBy('p.name')
      .orderBy('p.id')
      .execute();
  }

  async tiles(principal: Principal, shopId: string) {
    const access = await this.authz.requireShop(principal, shopId, 'qr.purchase.issue');
    const now = this.clock.now();
    const effective = await loadEffectiveEntitlement(this.db, access.retailer.id, now, shopId);
    const status: TileStatus = !effective.entitlements.earning
      ? effective.state === 'frozen' || effective.state === 'lapsed'
        ? 'frozen'
        : 'inactive'
      : effective.shopCovered
        ? 'available'
        : 'inactive';
    const rows = await this.#shopPrograms(shopId, now);
    return {
      shop: access.shop,
      operationalStatus: effective.entitlements.operationalStatus,
      tiles: rows.map((row) => {
        const terms = termsOf(row);
        return {
          programId: row.id,
          version: row.current_version,
          name: terms.name,
          emblem: terms.emblem,
          template: templateOf(row.mechanic),
          // What the cashier enters for this program (phase 04's purchase form reads it).
          input: earningInputFor(terms.earning),
          earning: terms.earning,
          reward: terms.reward,
          sharing: terms.sharing,
          endsAt: row.ends_at.toISOString(),
          timeZone: terms.schedule.timeZone,
          status,
        };
      }),
    };
  }

  /**
   * Which programs a purchase with these inputs could credit at this shop: the automatic sharing
   * set, or the customer's choices when an exclusive program is eligible. A preview only.
   */
  async selectionPreview(
    principal: Principal,
    shopId: string,
    inputs: z.infer<typeof programSelectionRequest>,
  ) {
    const access = await this.authz.requireShop(principal, shopId, 'qr.purchase.issue');
    const now = this.clock.now();
    const effective = await loadEffectiveEntitlement(this.db, access.retailer.id, now, shopId);
    const rows = await this.db
      .selectFrom('programs as p')
      .innerJoin('program_shops as ps', 'ps.program_id', 'p.id')
      .selectAll('p')
      .where('ps.shop_id', '=', shopId)
      .where('p.status', '=', 'published')
      .where('p.ends_at', '>', now)
      .execute();
    const candidates: SelectionCandidate[] = rows.map((row) => ({
      programId: row.id,
      version: row.current_version ?? 1,
      status: row.status,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      sharing: row.sharing,
      earning: termsOf(row).earning,
      participating: true,
      earningAllowed: effective.entitlements.earning && effective.shopCovered === true,
    }));
    const result = selectPrograms(candidates, inputs, now);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const named = (programId: string) => {
      const row = byId.get(programId);
      return { programId, name: row?.name ?? '', template: row ? templateOf(row.mechanic) : null };
    };
    return {
      automatic: result.automatic,
      options: result.options.map((option) => ({
        kind: option.kind,
        programs: option.programs.map((program) => ({ ...named(program.programId), ...program })),
      })),
      // Scheduled programs appear here as "not_started"; none is hidden silently.
      excluded: result.excluded.map((entry) => ({ ...named(entry.programId), reason: entry.reason })),
      evaluatedAt: now.toISOString(),
    };
  }
}
