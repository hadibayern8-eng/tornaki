import { HttpStatus } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import type { Database } from '@tornaki/db';
import { notify, refundRejectedSlot, startFirstTerm, type BillingDeps } from '@tornaki/billing';
import { addBusinessDays, verificationPolicy } from '@tornaki/domain';
import type { Clock, EvidenceStore } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal } from '../auth/session.service.js';
import { ApiError, forbidden } from '../errors.js';
import type { PlatformAuthorizationService } from './platform-authorization.service.js';

type Trx = Transaction<Database>;
const conflict = (code: string, message: string) => new ApiError(HttpStatus.CONFLICT, code, message);
const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);

/**
 * Manual verification review by authorized reviewers (business flow revision R2) and public
 * profile moderation (17 review questions, answer 7). Document review and moderation are
 * separate capabilities. A reviewer sees evidence only for a case assigned to them, only clean
 * files, never for a retailer where they hold a role, and every access is audited.
 */
export class ReviewService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly platform: PlatformAuthorizationService,
    private readonly store: EvidenceStore,
    private readonly billing: BillingDeps,
  ) {}

  async queue(principal: Principal) {
    await this.platform.require(principal, 'verification.queue.read');
    const now = this.clock.now();
    const rows = await this.db
      .selectFrom('verification_cases as c')
      .innerJoin('retailers as r', 'r.id', 'c.retailer_id')
      .leftJoin('brands as b', 'b.id', 'c.brand_id')
      .leftJoin('shops as s', 's.id', 'c.shop_id')
      .select([
        'c.id',
        'c.subject_kind',
        'c.status',
        'c.submitted_at',
        'c.assigned_reviewer_id',
        'c.policy',
        'r.legal_name as retailer_name',
        'r.country_code',
        'b.name as brand_name',
        's.name as shop_name',
      ])
      .where('c.status', '=', 'pending_review')
      .orderBy('c.submitted_at')
      .limit(200)
      .execute();
    return {
      cases: rows.map((row) => ({
        id: row.id,
        subject: row.subject_kind,
        status: row.status,
        retailerName: row.retailer_name,
        countryCode: row.country_code,
        brandName: row.brand_name,
        shopName: row.shop_name,
        submittedAt: iso(row.submitted_at),
        // Initial verification response target: two business days (Recommended launch decisions).
        overdue: row.submitted_at ? addBusinessDays(row.submitted_at, 2) < now : false,
        assignedToMe: row.assigned_reviewer_id === principal.userId,
        assigned: row.assigned_reviewer_id !== null,
      })),
    };
  }

  async claim(principal: Principal, caseId: string, release = false): Promise<void> {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      await this.platform.require(principal, 'verification.case.claim', trx);
      const found = await trx
        .selectFrom('verification_cases')
        .selectAll()
        .where('id', '=', caseId)
        .forUpdate()
        .executeTakeFirst();
      if (!found || found.status !== 'pending_review')
        throw conflict('case_not_reviewable', 'This case is not awaiting review');
      await this.platform.assertIndependent(trx, principal.userId, found.retailer_id);
      if (release) {
        if (found.assigned_reviewer_id !== principal.userId) throw forbidden();
      } else if (found.assigned_reviewer_id && found.assigned_reviewer_id !== principal.userId) {
        throw conflict('case_assigned', 'Another reviewer has this case');
      }
      await trx
        .updateTable('verification_cases')
        .set({ assigned_reviewer_id: release ? null : principal.userId })
        .where('id', '=', found.id)
        .execute();
      await trx
        .insertInto('review_decisions')
        .values({
          retailer_id: found.retailer_id,
          case_id: found.id,
          action: release ? 'released' : 'claimed',
          actor_user_id: principal.userId,
          occurred_at: now,
        })
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'verification.claimed',
        actorUserId: principal.userId,
        retailerId: found.retailer_id,
        details: { caseId: found.id, release },
      });
    });
  }

  /** Case detail: the minimum required data. Evidence metadata only for the assigned reviewer. */
  async detail(principal: Principal, caseId: string) {
    await this.platform.require(principal, 'verification.queue.read');
    const found = await this.db
      .selectFrom('verification_cases as c')
      .innerJoin('retailers as r', 'r.id', 'c.retailer_id')
      .leftJoin('brands as b', 'b.id', 'c.brand_id')
      .leftJoin('shops as s', 's.id', 'c.shop_id')
      .select([
        'c.id',
        'c.retailer_id',
        'c.subject_kind',
        'c.status',
        'c.policy',
        'c.assigned_reviewer_id',
        'c.submitted_at',
        'c.decision_reason',
        'r.legal_name',
        'r.trade_name',
        'r.country_code',
        'r.tax_registered',
        'b.name as brand_name',
        'b.third_party_brand',
        's.name as shop_name',
        's.address_line',
        's.city',
        's.floor_unit',
        's.latitude',
        's.longitude',
      ])
      .where('c.id', '=', caseId)
      .executeTakeFirst();
    if (!found) throw forbidden();
    await this.platform.assertIndependent(this.db, principal.userId, found.retailer_id);
    const mine = found.assigned_reviewer_id === principal.userId;
    const evidence = mine
      ? await this.db
          .selectFrom('evidence_objects')
          .select(['id', 'requirement_code', 'content_type', 'byte_size', 'scan_status', 'uploaded_at'])
          .where('case_id', '=', found.id)
          .where('superseded_at', 'is', null)
          .where('deleted_at', 'is', null)
          .execute()
      : [];
    const history = await this.db
      .selectFrom('review_decisions')
      .select(['action', 'reason', 'occurred_at'])
      .where('case_id', '=', found.id)
      .orderBy('id')
      .execute();
    const policy = verificationPolicy(found.policy);
    return {
      id: found.id,
      subject: found.subject_kind,
      status: found.status,
      assignedToMe: mine,
      policy: policy ? { id: policy.id, legalStatus: policy.legalStatus } : null,
      retailer: {
        legalName: found.legal_name,
        tradeName: found.trade_name,
        countryCode: found.country_code,
        taxRegistered: found.tax_registered,
      },
      brand: found.brand_name ? { name: found.brand_name, thirdPartyBrand: found.third_party_brand } : null,
      shop: found.shop_name
        ? {
            name: found.shop_name,
            address: found.address_line,
            city: found.city,
            floorUnit: found.floor_unit,
            pin:
              found.latitude !== null
                ? { latitude: Number(found.latitude), longitude: Number(found.longitude) }
                : null,
          }
        : null,
      evidence: evidence.map((item) => ({
        id: item.id,
        requirementCode: item.requirement_code,
        contentType: item.content_type,
        byteSize: item.byte_size,
        scanStatus: item.scan_status,
        uploadedAt: iso(item.uploaded_at),
      })),
      history: history.map((row) => ({ action: row.action, reason: row.reason, at: iso(row.occurred_at) })),
    };
  }

  /**
   * Evidence content for the assigned reviewer only (no cross-case disclosure): the file must
   * belong to this case, be clean, and the case must be under review by this reviewer.
   */
  async evidenceContent(
    principal: Principal,
    caseId: string,
    evidenceId: string,
  ): Promise<{ bytes: Buffer; contentType: string }> {
    await this.platform.require(principal, 'verification.evidence.read');
    const row = await this.db
      .selectFrom('evidence_objects as e')
      .innerJoin('verification_cases as c', 'c.id', 'e.case_id')
      .select([
        'e.id',
        'e.object_key',
        'e.content_type',
        'e.scan_status',
        'e.deleted_at',
        'e.requirement_code',
        'c.retailer_id',
        'c.assigned_reviewer_id',
        'c.status',
      ])
      .where('e.id', '=', evidenceId)
      .where('e.case_id', '=', caseId)
      .executeTakeFirst();
    const allowed =
      row !== undefined &&
      row.assigned_reviewer_id === principal.userId &&
      row.status === 'pending_review' &&
      row.scan_status === 'clean' &&
      row.deleted_at === null;
    if (!row || !allowed) {
      await writeAudit(this.db, this.clock, {
        action: 'evidence.access_denied',
        actorUserId: principal.userId,
        retailerId: row?.retailer_id ?? null,
        details: { caseId, evidenceId },
      });
      throw forbidden();
    }
    await this.platform.assertIndependent(this.db, principal.userId, row.retailer_id);
    const bytes = await this.store.get(row.object_key);
    await writeAudit(this.db, this.clock, {
      action: 'evidence.accessed',
      actorUserId: principal.userId,
      retailerId: row.retailer_id,
      details: { caseId, evidenceId: row.id, requirementCode: row.requirement_code },
    });
    return { bytes, contentType: row.content_type };
  }

  async decide(
    principal: Principal,
    caseId: string,
    input: { decision: 'approve' | 'request_info' | 'reject'; reason?: string },
  ): Promise<{ status: string }> {
    if (input.decision !== 'approve' && !input.reason) {
      throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'reason_required', 'Give the retailer a reason');
    }
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      await this.platform.require(principal, 'verification.case.decide', trx);
      const found = await trx
        .selectFrom('verification_cases')
        .selectAll()
        .where('id', '=', caseId)
        .forUpdate()
        .executeTakeFirst();
      if (!found || found.status !== 'pending_review')
        throw conflict('case_not_reviewable', 'This case is not awaiting review');
      if (found.assigned_reviewer_id !== principal.userId)
        throw conflict('case_not_assigned', 'Claim the case before deciding');
      await this.platform.assertIndependent(trx, principal.userId, found.retailer_id);
      const status =
        input.decision === 'approve'
          ? 'approved'
          : input.decision === 'reject'
            ? 'rejected'
            : 'info_requested';
      await trx
        .updateTable('verification_cases')
        .set((eb) => ({
          status,
          decision_reason: input.reason ?? null,
          decided_at: status === 'info_requested' ? null : now,
          decided_by: status === 'info_requested' ? null : principal.userId,
          version: eb('version', '+', 1),
        }))
        .where('id', '=', found.id)
        .execute();
      await trx
        .insertInto('review_decisions')
        .values({
          retailer_id: found.retailer_id,
          case_id: found.id,
          action: status === 'info_requested' ? 'info_requested' : status,
          actor_user_id: principal.userId,
          reason: input.reason ?? null,
          occurred_at: now,
        })
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'verification.decided',
        actorUserId: principal.userId,
        retailerId: found.retailer_id,
        shopId: found.shop_id,
        details: { caseId: found.id, subject: found.subject_kind, decision: status },
      });
      if (status === 'approved') await this.#activateReadyShops(trx, found.retailer_id, principal.userId);
      if (status === 'rejected' && found.subject_kind === 'shop' && found.shop_id) {
        await this.#rejectShop(trx, found.retailer_id, found.shop_id, principal.userId);
      }
      return { status };
    });
  }

  /**
   * A shop goes live once its own case, its brand's case and the business case are approved
   * (business flow: verify the brand once, then each shop, including the first under each brand).
   * The first activation starts the first paid term (billing begins on the approval date).
   */
  async #activateReadyShops(trx: Trx, retailerId: string, reviewerId: string): Promise<void> {
    const now = this.clock.now();
    const ready = await trx
      .selectFrom('shops as s')
      .select(['s.id'])
      .where('s.retailer_id', '=', retailerId)
      .where('s.lifecycle_status', '=', 'pending_verification')
      .where((eb) =>
        eb.and([
          eb.exists(
            eb
              .selectFrom('verification_cases as sc')
              .select('sc.id')
              .whereRef('sc.shop_id', '=', 's.id')
              .where('sc.status', '=', 'approved'),
          ),
          eb.exists(
            eb
              .selectFrom('verification_cases as bc')
              .select('bc.id')
              .whereRef('bc.brand_id', '=', 's.brand_id')
              .where('bc.status', '=', 'approved'),
          ),
          eb.exists(
            eb
              .selectFrom('verification_cases as rc')
              .select('rc.id')
              .whereRef('rc.retailer_id', '=', 's.retailer_id')
              .where('rc.subject_kind', '=', 'business')
              .where('rc.status', '=', 'approved'),
          ),
        ]),
      )
      .execute();
    for (const shop of ready) {
      await trx
        .updateTable('shops')
        .set({ lifecycle_status: 'active', activated_at: now })
        .where('id', '=', shop.id)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'shop.activated',
        actorUserId: reviewerId,
        retailerId,
        shopId: shop.id,
      });
      await notify(trx, now, retailerId, 'shop_approved', { shopId: shop.id });
    }
    if (ready.length > 0) await startFirstTerm(trx, this.billing, retailerId);
  }

  /** Final rejection: the shop is closed and its add-on is cancelled and refunded. */
  async #rejectShop(trx: Trx, retailerId: string, shopId: string, reviewerId: string): Promise<void> {
    const now = this.clock.now();
    await trx.updateTable('shops').set({ lifecycle_status: 'rejected' }).where('id', '=', shopId).execute();
    const slot = await trx
      .selectFrom('subscription_slots')
      .select('id')
      .where('shop_id', '=', shopId)
      .where('status', 'in', ['pending_payment', 'active', 'removal_scheduled'])
      .executeTakeFirst();
    if (slot) await refundRejectedSlot(trx, this.billing, slot.id, reviewerId);
    await writeAudit(trx, this.clock, {
      action: 'shop.rejected',
      actorUserId: reviewerId,
      retailerId,
      shopId,
    });
    await notify(trx, now, retailerId, 'shop_rejected', { shopId });
  }

  async moderationQueue(principal: Principal) {
    await this.platform.require(principal, 'moderation.queue.read');
    const rows = await this.db
      .selectFrom('shops as s')
      .innerJoin('brands as b', 'b.id', 's.brand_id')
      .innerJoin('retailers as r', 'r.id', 's.retailer_id')
      .select([
        's.id',
        's.name',
        's.city',
        's.created_at',
        'b.name as brand_name',
        'r.legal_name as retailer_name',
      ])
      .where('s.profile_status', '=', 'pending_moderation')
      .orderBy('s.created_at')
      .limit(200)
      .execute();
    return {
      shops: rows.map((row) => ({
        id: row.id,
        name: row.name,
        brandName: row.brand_name,
        retailerName: row.retailer_name,
        city: row.city,
        createdAt: iso(row.created_at),
      })),
    };
  }

  async moderate(
    principal: Principal,
    shopId: string,
    input: { decision: 'approve' | 'reject'; reason?: string },
  ): Promise<void> {
    if (input.decision === 'reject' && !input.reason) {
      throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'reason_required', 'Give the retailer a reason');
    }
    await this.db.transaction().execute(async (trx) => {
      await this.platform.require(principal, 'moderation.decide', trx);
      const shop = await trx
        .selectFrom('shops')
        .select(['id', 'retailer_id', 'profile_status'])
        .where('id', '=', shopId)
        .forUpdate()
        .executeTakeFirst();
      if (!shop || shop.profile_status !== 'pending_moderation')
        throw conflict('profile_not_pending', 'This profile is not awaiting moderation');
      await this.platform.assertIndependent(trx, principal.userId, shop.retailer_id);
      await trx
        .updateTable('shops')
        .set({
          profile_status: input.decision === 'approve' ? 'approved' : 'rejected',
          profile_reason: input.reason ?? null,
        })
        .where('id', '=', shop.id)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'moderation.decided',
        actorUserId: principal.userId,
        retailerId: shop.retailer_id,
        shopId: shop.id,
        details: { decision: input.decision },
      });
    });
  }
}
