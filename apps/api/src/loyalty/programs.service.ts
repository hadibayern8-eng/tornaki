import { HttpStatus } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import type { z } from 'zod';
import type { Database } from '@tornaki/db';
import { loadEffectiveEntitlement } from '@tornaki/billing';
import {
  PLAN_MECHANICS,
  PROGRAM_EMBLEMS,
  SPEND_CURRENCIES,
  decideExtension,
  templatesForPlan,
  isPlanCode,
  localDateOf,
  maxEndDate,
  programPhase,
  programWindow,
  scheduleProblems,
  termsProblems,
  zonedToUtc,
  type ProgramTerms,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import type {
  programCorrectionRequest,
  programDraftRequest,
  updateProgramDraftRequest,
} from '@tornaki/contracts';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { ApiError, forbidden, unauthenticated } from '../errors.js';
import { columnsOf, coverageFacts, iso, programView, termsOf, type ProgramRow } from './program-rows.js';

type Trx = Transaction<Database>;
type DraftInput = z.infer<typeof programDraftRequest>;

const refuse = (status: HttpStatus, code: string, message: string, details?: Record<string, unknown>) =>
  new ApiError(status, code, message, details ? { details } : {});
const conflict = (code: string, message: string, details?: Record<string, unknown>) =>
  refuse(HttpStatus.CONFLICT, code, message, details);
const unprocessable = (code: string, message: string, details?: Record<string, unknown>) =>
  refuse(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);
const notFound = () => refuse(HttpStatus.NOT_FOUND, 'program_not_found', 'No such program');

/**
 * Loyalty programs for the retailer dashboard (business flow: Creating a loyalty program;
 * docs/delivery/phases/03-programs.md; roles: managers prepare drafts, only the owner publishes).
 *
 * Every write runs in one transaction that first locks the actor's assignments (and, for owner
 * writes, the session), so a revocation that commits first denies the write. Benefits come from
 * effective entitlement, never from the stored subscription status (docs/product/billing.md).
 */
export class ProgramsService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
  ) {}

  /** Owner write guard: owner assignment and session, locked in this transaction; MFA required. */
  async #owner(trx: Trx, principal: Principal, retailerId: string): Promise<void> {
    await this.authz.requireRetailer(principal, retailerId, 'program.publish', trx);
    if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
  }

  /**
   * Draft guard: the actor holds `program.draft` at every shop (managers at their own shops;
   * the owner with MFA at any shop of the retailer), and each shop belongs to this retailer.
   */
  async #draftScope(trx: Trx, principal: Principal, retailerId: string, shopIds: string[]): Promise<void> {
    for (const shopId of [...new Set(shopIds)].sort()) {
      const access = await this.authz.requireShop(principal, shopId, 'program.draft', trx);
      if (access.retailer.id !== retailerId) throw forbidden();
    }
    if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
  }

  /** Who may read: the owner (no MFA, like the overview) or a manager of at least one shop. */
  async #readerScope(
    principal: Principal,
    retailerId: string,
  ): Promise<{ isOwner: boolean; shopIds: Set<string> }> {
    const rows = await this.db
      .selectFrom('role_assignments')
      .select(['role', 'shop_id'])
      .where('user_id', '=', principal.userId)
      .where('retailer_id', '=', retailerId)
      .where('status', '=', 'active')
      .where('role', 'in', ['owner', 'manager'])
      .execute();
    const isOwner = rows.some((row) => row.role === 'owner');
    const shopIds = new Set(
      rows.filter((row) => row.role === 'manager' && row.shop_id).map((row) => row.shop_id as string),
    );
    if (!isOwner && shopIds.size === 0) throw forbidden();
    return { isOwner, shopIds };
  }

  async #visible(principal: Principal, retailerId: string, programId: string): Promise<ProgramRow> {
    const scope = await this.#readerScope(principal, retailerId);
    const row = await this.db
      .selectFrom('programs')
      .selectAll()
      .where('id', '=', programId)
      .where('retailer_id', '=', retailerId)
      .executeTakeFirst();
    if (!row) throw notFound();
    if (!scope.isOwner) {
      const shops = await this.db
        .selectFrom('program_shops')
        .select('shop_id')
        .where('program_id', '=', row.id)
        .execute();
      if (!shops.some((shop) => scope.shopIds.has(shop.shop_id))) throw notFound();
    }
    return row;
  }

  /** Everything the builder needs: brands and their shops in the actor's scope, limits and choices. */
  async builder(principal: Principal, retailerId: string) {
    const scope = await this.#readerScope(principal, retailerId);
    const now = this.clock.now();
    const shops = await this.db
      .selectFrom('shops as s')
      .innerJoin('brands as b', 'b.id', 's.brand_id')
      .select([
        's.id',
        's.name',
        's.time_zone',
        's.lifecycle_status',
        'b.id as brand_id',
        'b.name as brand_name',
      ])
      .where('s.retailer_id', '=', retailerId)
      .where('s.lifecycle_status', '<>', 'removed')
      .orderBy('b.name')
      .orderBy('s.name')
      .execute();
    const visible = shops.filter((shop) => scope.isOwner || scope.shopIds.has(shop.id));
    const retailer = await this.db
      .selectFrom('retailers')
      .select(['billing_email', 'contact_email_verified_at', 'contact_email_verified_address'])
      .where('id', '=', retailerId)
      .executeTakeFirstOrThrow();
    const effective = await loadEffectiveEntitlement(this.db, retailerId, now);
    const plan = await this.#planCode(this.db, retailerId);
    const brands = new Map<string, { id: string; name: string; shops: unknown[] }>();
    for (const shop of visible) {
      const brand = brands.get(shop.brand_id) ?? { id: shop.brand_id, name: shop.brand_name, shops: [] };
      brand.shops.push({
        id: shop.id,
        name: shop.name,
        timeZone: shop.time_zone,
        verified: shop.lifecycle_status === 'active',
      });
      brands.set(shop.brand_id, brand);
    }
    return {
      canPublish: scope.isOwner,
      brands: [...brands.values()],
      mechanics: plan ? PLAN_MECHANICS[plan] : [],
      // The Basic template catalog this plan may publish; advanced templates are not offered.
      templates: plan
        ? templatesForPlan(plan).map((template) => ({
            id: template.id,
            mechanic: template.mechanic,
            input: template.input,
          }))
        : [],
      currencies: SPEND_CURRENCIES,
      emblems: PROGRAM_EMBLEMS,
      paidThrough: iso(effective.paidThrough),
      effectiveState: effective.state,
      publishingAllowed: effective.entitlements.publishing,
      contact: scope.isOwner ? await this.#contactStatus(this.db, principal.userId, retailer) : null,
      today: now.toISOString(),
    };
  }

  async list(principal: Principal, retailerId: string) {
    const scope = await this.#readerScope(principal, retailerId);
    const now = this.clock.now();
    let query = this.db.selectFrom('programs').selectAll().where('retailer_id', '=', retailerId);
    if (!scope.isOwner) {
      query = query.where('id', 'in', (eb) =>
        eb
          .selectFrom('program_shops')
          .select('program_id')
          .where('shop_id', 'in', [...scope.shopIds]),
      );
    }
    const rows = await query.orderBy('created_at', 'desc').execute();
    return { programs: await Promise.all(rows.map((row) => programView(this.db, row, now))) };
  }

  async get(principal: Principal, retailerId: string, programId: string) {
    const row = await this.#visible(principal, retailerId, programId);
    const now = this.clock.now();
    const view = await programView(this.db, row, now);
    const coverage = await coverageFacts(
      this.db,
      retailerId,
      view.shops.map((shop) => shop.id),
    );
    const versions = await this.db
      .selectFrom('program_versions')
      .select(['version', 'change_kind', 'ends_at', 'reason', 'created_at', 'created_by'])
      .where('program_id', '=', row.id)
      .orderBy('version')
      .execute();
    return {
      program: view,
      maxEndDate: maxEndDate(coverage.limit, view.terms.schedule.timeZone, view.terms.schedule.endCutoff),
      paidThrough: iso(coverage.paidThrough),
      versions: versions.map((version) => ({
        version: version.version,
        changeKind: version.change_kind,
        endsAt: version.ends_at.toISOString(),
        reason: version.reason,
        createdAt: version.created_at.toISOString(),
      })),
    };
  }

  /** Validate shops (same retailer and brand) and the terms' structure; returns the terms. */
  async #checkDraft(trx: Trx, retailerId: string, input: DraftInput): Promise<ProgramTerms> {
    const shopIds = [...new Set(input.shopIds)];
    const shops = await trx
      .selectFrom('shops')
      .select(['id', 'brand_id'])
      .where('retailer_id', '=', retailerId)
      .where('id', 'in', shopIds)
      .execute();
    if (shops.length !== shopIds.length) throw forbidden();
    const brand = await trx
      .selectFrom('brands')
      .select('id')
      .where('id', '=', input.brandId)
      .where('retailer_id', '=', retailerId)
      .executeTakeFirst();
    if (!brand) throw unprocessable('brand_not_found', 'The brand does not belong to this retailer');
    const otherBrand = shops.filter((shop) => shop.brand_id !== input.brandId).map((shop) => shop.id);
    if (otherBrand.length > 0) {
      throw unprocessable('cross_brand_shops', 'Every participating shop must belong to the program brand', {
        shopIds: otherBrand.sort(),
      });
    }
    const terms: ProgramTerms = {
      name: input.name,
      description: input.description,
      emblem: input.emblem,
      earning: input.earning,
      reward: input.reward,
      sharing: input.sharing,
      returnPolicy: input.returnPolicy,
      schedule: input.schedule,
    };
    const problems = termsProblems(terms);
    if (problems.length > 0)
      throw unprocessable('program_invalid', 'The program terms are not valid', { problems });
    return terms;
  }

  async createDraft(principal: Principal, retailerId: string, input: DraftInput) {
    const now = this.clock.now();
    const id = await this.db.transaction().execute(async (trx) => {
      await this.#draftScope(trx, principal, retailerId, input.shopIds);
      const terms = await this.#checkDraft(trx, retailerId, input);
      const created = await trx
        .insertInto('programs')
        .values({
          ...columnsOf(terms),
          retailer_id: retailerId,
          brand_id: input.brandId,
          created_by: principal.userId,
          created_at: now,
          updated_by: principal.userId,
          updated_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('program_shops')
        .values(
          [...new Set(input.shopIds)].map((shopId) => ({
            program_id: created.id,
            retailer_id: retailerId,
            brand_id: input.brandId,
            shop_id: shopId,
          })),
        )
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'program.draft_created',
        actorUserId: principal.userId,
        retailerId,
        details: { programId: created.id, shops: input.shopIds.length },
      });
      return created.id;
    });
    return this.get(principal, retailerId, id);
  }

  async updateDraft(
    principal: Principal,
    retailerId: string,
    programId: string,
    input: z.infer<typeof updateProgramDraftRequest>,
  ) {
    const now = this.clock.now();
    // Authorize the actor for this retailer before revealing whether the program exists, so a
    // foreign user gets the same 403 for an existing and a missing program (no existence oracle).
    await this.#readerScope(principal, retailerId);
    await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('program_shops')
        .select('shop_id')
        .where('program_id', '=', programId)
        .where('retailer_id', '=', retailerId)
        .execute();
      if (existing.length === 0) throw notFound();
      // The actor must be allowed at every shop the draft has now and will have.
      await this.#draftScope(trx, principal, retailerId, [
        ...existing.map((row) => row.shop_id),
        ...input.shopIds,
      ]);
      const row = await trx
        .selectFrom('programs')
        .selectAll()
        .where('id', '=', programId)
        .where('retailer_id', '=', retailerId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw notFound();
      if (row.status !== 'draft') {
        throw conflict(
          'program_published',
          'A published program cannot be edited; use a correction or a new program',
        );
      }
      if (row.draft_revision !== input.draftRevision) {
        throw conflict('draft_stale', 'The draft changed since it was loaded', {
          draftRevision: row.draft_revision,
        });
      }
      const terms = await this.#checkDraft(trx, retailerId, input);
      await trx
        .updateTable('programs')
        .set({
          ...columnsOf(terms),
          brand_id: input.brandId,
          draft_revision: row.draft_revision + 1,
          updated_by: principal.userId,
          updated_at: now,
        })
        .where('id', '=', row.id)
        .execute();
      await trx.deleteFrom('program_shops').where('program_id', '=', row.id).execute();
      await trx
        .insertInto('program_shops')
        .values(
          [...new Set(input.shopIds)].map((shopId) => ({
            program_id: row.id,
            retailer_id: retailerId,
            brand_id: input.brandId,
            shop_id: shopId,
          })),
        )
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'program.draft_updated',
        actorUserId: principal.userId,
        retailerId,
        details: { programId: row.id, draftRevision: row.draft_revision + 1 },
      });
    });
    return this.get(principal, retailerId, programId);
  }

  async #planCode(db: Kysely<Database> | Trx, retailerId: string) {
    const plan = await db
      .selectFrom('subscriptions as s')
      .innerJoin('plans as p', 'p.id', 's.plan_id')
      .select('p.code')
      .where('s.retailer_id', '=', retailerId)
      .executeTakeFirst();
    return plan && isPlanCode(plan.code) ? plan.code : null;
  }

  /** The retailer's contact details: email confirmed by code, mobile verified on the owner's account. */
  async #contactStatus(
    db: Kysely<Database> | Trx,
    ownerUserId: string,
    retailer: {
      billing_email: string | null;
      contact_email_verified_at: Date | null;
      contact_email_verified_address: string | null;
    },
  ) {
    const phone = await db
      .selectFrom('verified_phones')
      .select('id')
      .where('user_id', '=', ownerUserId)
      .where('status', '=', 'active')
      .executeTakeFirst();
    const emailVerified =
      retailer.contact_email_verified_at !== null &&
      retailer.billing_email !== null &&
      retailer.contact_email_verified_address?.toLowerCase() === retailer.billing_email.toLowerCase();
    return { email: retailer.billing_email, emailVerified, mobileVerified: phone !== undefined };
  }

  /**
   * Hold, until commit, the billing facts a coverage decision reads: the subscription, then the
   * participating shops' slots, as share locks. Lock order for program writes: the actor's
   * assignments and session, the program row, the subscription, the slots. Billing locks the
   * subscription before slots and never locks programs, so the two cannot deadlock; a billing
   * change (a freeze, a removal, an upgrade) either commits first and is seen, or waits for this.
   */
  async #lockCoverage(trx: Trx, retailerId: string, shopIds: string[]): Promise<void> {
    const sub = await trx
      .selectFrom('subscriptions')
      .select('id')
      .where('retailer_id', '=', retailerId)
      .forShare()
      .executeTakeFirst();
    if (!sub || shopIds.length === 0) return;
    await trx
      .selectFrom('subscription_slots')
      .select('id')
      .where('subscription_id', '=', sub.id)
      .where('shop_id', 'in', shopIds)
      .orderBy('id')
      .forShare()
      .execute();
  }

  /**
   * Whether an extension to `endDate` would be accepted now, with the facts that explain it. The
   * preview and the commit share this, so the preview never offers an extension the server must
   * refuse. Checks: active plan benefits; every participating shop covered now (a removed shop, or
   * one whose removal took effect, refuses); confirmed paid coverage for the whole extended period,
   * capped at the earliest scheduled removal; never shorter; never reopened; no future renewal.
   */
  async #extensionCheck(db: Kysely<Database> | Trx, row: ProgramRow, endDate: string, now: Date) {
    const shopIds = (
      await db.selectFrom('program_shops').select('shop_id').where('program_id', '=', row.id).execute()
    ).map((shop) => shop.shop_id);
    const schedule = termsOf(row).schedule;
    const coverage = await coverageFacts(db, row.retailer_id, shopIds);
    const facts = {
      maxEndDate: maxEndDate(coverage.limit, schedule.timeZone, schedule.endCutoff),
      uncoveredShopIds: [] as string[],
    };
    const effective = await loadEffectiveEntitlement(db, row.retailer_id, now);
    if (!effective.entitlements.publishing) {
      return {
        outcome:
          effective.state === 'frozen' || effective.state === 'lapsed'
            ? ('subscription_frozen' as const)
            : ('subscription_inactive' as const),
        facts,
        schedule,
      };
    }
    for (const shopId of [...shopIds].sort()) {
      const shop = await loadEffectiveEntitlement(db, row.retailer_id, now, shopId);
      if (!shop.shopCovered) facts.uncoveredShopIds.push(shopId);
    }
    if (facts.uncoveredShopIds.length > 0) return { outcome: 'shop_not_covered' as const, facts, schedule };
    const decision = decideExtension({
      status: row.status,
      schedule,
      currentEndsAt: row.ends_at,
      newEndDate: endDate,
      now,
      limit: coverage.limit,
    });
    return {
      outcome: decision.kind === 'refused' ? decision.reason : decision.kind,
      decision,
      facts,
      schedule,
    };
  }

  async #outbox(trx: Trx, topic: string, payload: Record<string, unknown>): Promise<void> {
    await trx
      .insertInto('outbox')
      .values({ topic, payload: JSON.stringify(payload) })
      .execute();
  }

  /**
   * Owner publication. Refusals, in order: draft invalid; contact details unverified; business,
   * brand or shop not verified; benefits not active; a shop not covered; the start in the past or
   * the end beyond confirmed paid coverage. A repeated publish returns the published program.
   */
  async publish(principal: Principal, retailerId: string, programId: string) {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      await this.#owner(trx, principal, retailerId);
      const row = await trx
        .selectFrom('programs')
        .selectAll()
        .where('id', '=', programId)
        .where('retailer_id', '=', retailerId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw notFound();
      if (row.status === 'published') return; // duplicate submission: the published version stands
      const terms = termsOf(row);
      const problems = termsProblems(terms);
      if (problems.length > 0)
        throw unprocessable('program_invalid', 'The program terms are not valid', { problems });
      const shopIds = (
        await trx.selectFrom('program_shops').select('shop_id').where('program_id', '=', row.id).execute()
      ).map((shop) => shop.shop_id);
      // Coverage must still hold when this commits: hold the billing facts it reads.
      await this.#lockCoverage(trx, retailerId, shopIds);

      const retailer = await trx
        .selectFrom('retailers')
        .select(['billing_email', 'contact_email_verified_at', 'contact_email_verified_address'])
        .where('id', '=', retailerId)
        .executeTakeFirstOrThrow();
      const contact = await this.#contactStatus(trx, principal.userId, retailer);
      if (!contact.emailVerified || !contact.mobileVerified) {
        throw conflict('contact_verification_required', 'Verify the contact email and mobile number first', {
          emailVerified: contact.emailVerified,
          mobileVerified: contact.mobileVerified,
        });
      }

      const cases = await trx
        .selectFrom('verification_cases')
        .select(['subject_kind', 'brand_id', 'status', 'created_at'])
        .where('retailer_id', '=', retailerId)
        .where((eb) => eb.or([eb('subject_kind', '=', 'business'), eb('brand_id', '=', row.brand_id)]))
        .orderBy('created_at')
        .execute();
      const latest = (kind: 'business' | 'brand') =>
        cases.filter((item) => item.subject_kind === kind).at(-1);
      const businessApproved = latest('business')?.status === 'approved';
      const brandApproved = latest('brand')?.status === 'approved';
      const shops = await trx
        .selectFrom('shops')
        .select(['id', 'lifecycle_status'])
        .where('id', 'in', shopIds)
        .execute();
      const unverifiedShopIds = shops
        .filter((shop) => shop.lifecycle_status !== 'active')
        .map((shop) => shop.id)
        .sort();
      if (!businessApproved || !brandApproved || unverifiedShopIds.length > 0) {
        throw conflict(
          'verification_required',
          'The business, brand and every participating shop must be verified',
          {
            businessApproved,
            brandApproved,
            unverifiedShopIds,
          },
        );
      }

      const plan = await this.#planCode(trx, retailerId);
      if (!plan || !PLAN_MECHANICS[plan].includes(terms.earning.mechanic)) {
        throw conflict('mechanic_not_in_plan', 'This plan does not include this loyalty mechanic');
      }

      const effective = await loadEffectiveEntitlement(trx, retailerId, now);
      if (!effective.entitlements.publishing) {
        throw conflict(
          effective.state === 'frozen' || effective.state === 'lapsed'
            ? 'subscription_frozen'
            : 'subscription_inactive',
          'Publishing needs active plan benefits',
        );
      }
      const uncovered: string[] = [];
      for (const shopId of shopIds) {
        const view = await loadEffectiveEntitlement(trx, retailerId, now, shopId);
        if (!view.shopCovered) uncovered.push(shopId);
      }
      if (uncovered.length > 0) {
        throw conflict('shop_not_covered', 'Every participating shop needs paid coverage', {
          shopIds: uncovered.sort(),
        });
      }
      const coverage = await coverageFacts(trx, retailerId, shopIds);
      const schedule = scheduleProblems({ schedule: terms.schedule, now, limit: coverage.limit });
      if (schedule.includes('start_in_past')) {
        throw unprocessable('start_in_past', 'The start date is before today in the program time zone', {
          today: localDateOf(now, terms.schedule.timeZone),
        });
      }
      if (schedule.length > 0) {
        throw conflict(
          schedule.includes('no_paid_coverage') ? 'no_paid_coverage' : 'beyond_paid_coverage',
          'The end date must be on or before the end of the paid term',
          { maxEndDate: maxEndDate(coverage.limit, terms.schedule.timeZone, terms.schedule.endCutoff) },
        );
      }

      const window = programWindow(terms.schedule);
      await trx
        .updateTable('programs')
        .set({
          status: 'published',
          current_version: 1,
          published_at: now,
          published_by: principal.userId,
          updated_by: principal.userId,
          updated_at: now,
        })
        .where('id', '=', row.id)
        .execute();
      await trx
        .insertInto('program_versions')
        .values({
          program_id: row.id,
          retailer_id: retailerId,
          version: 1,
          change_kind: 'publication',
          terms: JSON.stringify(terms),
          shop_ids: shopIds,
          ends_at: window.endsAt,
          created_by: principal.userId,
          created_at: now,
        })
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'program.published',
        actorUserId: principal.userId,
        retailerId,
        details: {
          programId: row.id,
          version: 1,
          shops: shopIds.length,
          endsAt: window.endsAt.toISOString(),
        },
      });
      await this.#outbox(trx, 'program.lifecycle', {
        kind: 'published',
        programId: row.id,
        retailerId,
        startsAt: window.startsAt.toISOString(),
        endsAt: window.endsAt.toISOString(),
      });
    });
    return this.get(principal, retailerId, programId);
  }

  /** Name, description or emblem of a published, unexpired program. Each correction is a version. */
  async correct(
    principal: Principal,
    retailerId: string,
    programId: string,
    input: z.infer<typeof programCorrectionRequest>,
  ) {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      await this.#owner(trx, principal, retailerId);
      const row = await this.#lockPublished(trx, retailerId, programId);
      if (
        programPhase({ status: row.status, startsAt: row.starts_at, endsAt: row.ends_at, now }) === 'expired'
      ) {
        throw conflict('program_expired', 'An expired program is kept as history');
      }
      const changes = {
        name: input.name?.trim() ?? row.name,
        description: input.description ?? row.description,
        emblem: input.emblem ?? row.emblem,
      };
      const changed = Object.entries(changes)
        .filter(([key, value]) => (row as unknown as Record<string, unknown>)[key] !== value)
        .map(([key]) => key);
      if (changed.length === 0) return;
      await trx
        .updateTable('programs')
        .set({
          ...changes,
          updated_by: principal.userId,
          updated_at: now,
          current_version: (row.current_version ?? 1) + 1,
        })
        .where('id', '=', row.id)
        .execute();
      await this.#version(
        trx,
        { ...row, ...changes },
        'content_correction',
        input.reason,
        principal.userId,
        now,
      );
      await writeAudit(trx, this.clock, {
        action: 'program.corrected',
        actorUserId: principal.userId,
        retailerId,
        details: { programId: row.id, version: (row.current_version ?? 1) + 1, fields: changed.join(',') },
      });
    });
    return this.get(principal, retailerId, programId);
  }

  async #lockPublished(trx: Trx, retailerId: string, programId: string): Promise<ProgramRow> {
    const row = await trx
      .selectFrom('programs')
      .selectAll()
      .where('id', '=', programId)
      .where('retailer_id', '=', retailerId)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw notFound();
    if (row.status !== 'published') throw conflict('program_not_published', 'This program is a draft');
    return row;
  }

  async #version(
    trx: Trx,
    row: ProgramRow,
    kind: 'content_correction' | 'extension',
    reason: string,
    actor: string,
    now: Date,
  ): Promise<void> {
    const shopIds = (
      await trx.selectFrom('program_shops').select('shop_id').where('program_id', '=', row.id).execute()
    ).map((shop) => shop.shop_id);
    await trx
      .insertInto('program_versions')
      .values({
        program_id: row.id,
        retailer_id: row.retailer_id,
        version: (row.current_version ?? 1) + 1,
        change_kind: kind,
        terms: JSON.stringify(termsOf(row)),
        shop_ids: shopIds,
        ends_at: row.ends_at,
        reason,
        created_by: actor,
        created_at: now,
      })
      .execute();
  }

  /** What an extension to `endDate` would do now, shown before the owner confirms it. */
  async previewExtension(principal: Principal, retailerId: string, programId: string, endDate: string) {
    const row = await this.#visible(principal, retailerId, programId);
    const scope = await this.#readerScope(principal, retailerId);
    if (!scope.isOwner) throw forbidden();
    const now = this.clock.now();
    const check = await this.#extensionCheck(this.db, row, endDate, now);
    const schedule = check.schedule;
    return {
      previousEndDate: schedule.endDate,
      previousEndsAt: row.ends_at.toISOString(),
      newEndDate: endDate,
      newEndsAt: zonedToUtc(endDate, schedule.endCutoff, schedule.timeZone).toISOString(),
      timeZone: schedule.timeZone,
      endCutoff: schedule.endCutoff,
      maxEndDate: check.facts.maxEndDate,
      uncoveredShopIds: check.facts.uncoveredShopIds,
      outcome: check.outcome,
    };
  }

  /**
   * Extend a live program within confirmed paid coverage. Same program ID; progress, rewards and
   * individual deadlines are untouched; never shorter; never reopened. Asking for the current end
   * date again changes nothing (idempotent). The owner, the program row and the billing facts are
   * locked in that order (`#lockCoverage`) before the check, so nothing it relies on can change
   * before this commits.
   */
  async extend(principal: Principal, retailerId: string, programId: string, endDate: string) {
    const now = this.clock.now();
    const result = await this.db.transaction().execute(async (trx) => {
      await this.#owner(trx, principal, retailerId);
      const row = await this.#lockPublished(trx, retailerId, programId);
      const shopIds = (
        await trx.selectFrom('program_shops').select('shop_id').where('program_id', '=', row.id).execute()
      ).map((shop) => shop.shop_id);
      await this.#lockCoverage(trx, retailerId, shopIds);
      const check = await this.#extensionCheck(trx, row, endDate, now);
      const schedule = check.schedule;
      const details = { maxEndDate: check.facts.maxEndDate };
      switch (check.outcome) {
        case 'unchanged':
          return { extended: false, previousEndsAt: row.ends_at };
        case 'subscription_frozen':
        case 'subscription_inactive':
          throw conflict(check.outcome, 'Extending needs active plan benefits');
        case 'shop_not_covered':
          throw conflict('shop_not_covered', 'Every participating shop needs paid coverage', {
            shopIds: check.facts.uncoveredShopIds,
          });
        case 'shortening':
          throw unprocessable('shortening_not_allowed', 'A published program is never shortened', details);
        case 'program_expired':
          throw conflict('program_expired', 'An expired program is never reopened');
        case 'program_not_published':
          throw conflict('program_not_published', 'This program is a draft');
        case 'beyond_paid_coverage':
        case 'no_paid_coverage':
          throw conflict(check.outcome, 'The new end date must be within confirmed paid coverage', details);
        case 'extend':
          break;
      }
      if (check.decision?.kind !== 'extend') throw new Error('Unexpected extension decision');
      const newEndsAt = check.decision.newEndsAt;
      const version = (row.current_version ?? 1) + 1;
      await trx
        .updateTable('programs')
        .set({
          end_date: endDate,
          ends_at: newEndsAt,
          current_version: version,
          updated_by: principal.userId,
          updated_at: now,
        })
        .where('id', '=', row.id)
        .execute();
      await this.#version(
        trx,
        { ...row, end_date: endDate as unknown as Date, ends_at: newEndsAt },
        'extension',
        `End moved from ${schedule.endDate} to ${endDate}`,
        principal.userId,
        now,
      );
      await writeAudit(trx, this.clock, {
        action: 'program.extended',
        actorUserId: principal.userId,
        retailerId,
        details: {
          programId: row.id,
          version,
          previousEndsAt: row.ends_at.toISOString(),
          newEndsAt: newEndsAt.toISOString(),
        },
      });
      // Existing contracts: the notification and expiry consumers arrive in later phases.
      const payload = {
        programId: row.id,
        retailerId,
        version,
        previousEndsAt: row.ends_at.toISOString(),
        newEndsAt: newEndsAt.toISOString(),
      };
      await this.#outbox(trx, 'program.lifecycle', { kind: 'extended', ...payload });
      await this.#outbox(trx, 'program.expiry_rescheduled', payload);
      return { extended: true, previousEndsAt: row.ends_at };
    });
    const detail = await this.get(principal, retailerId, programId);
    return { ...detail, extended: result.extended, previousEndsAt: result.previousEndsAt.toISOString() };
  }
}
