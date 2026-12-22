import { HttpStatus } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { insertAuditEvent, type Database } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { claimOperation } from '../checkout/operations.js';
import { ApiError, unauthenticated } from '../errors.js';
import { auditStaffRead } from '../privacy/staff-read.js';
import { readReward, rewardView } from './reward-model.js';

const POST_COLLECTION_OUTCOMES = ['kept_by_customer', 'settled_at_till', 'other'] as const;

/**
 * Manager review cases (owner decision 51, D6 and D7; docs/decisions/0021, sections 3 and 5): a return
 * after collection, and a handover the customer never confirmed. Same-shop managers only
 * (`dispute.respond`); the case shows references, times and the reward, never who the customer is.
 */
export class RewardCasesService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
  ) {}

  async list(principal: Principal, shopId: string, status: 'open' | 'resolved') {
    const access = await this.authz.requireShop(principal, shopId, 'dispute.respond');
    const rows = await this.db
      .selectFrom('reward_cases as c')
      .innerJoin('program_rewards as r', 'r.id', 'c.reward_id')
      .innerJoin('programs as p', 'p.id', 'r.program_id')
      .leftJoin('purchase_changes as ch', 'ch.id', 'c.change_id')
      .leftJoin('sales as s', 's.id', 'ch.sale_id')
      .select([
        'c.id',
        'c.kind',
        'c.status',
        'c.opened_at',
        'c.note',
        'c.outcome',
        'c.resolution_reason',
        'c.resolved_at',
        'c.change_id',
        'c.attempt_id',
        'c.reward_id',
        'p.name as program_name',
        'p.reward_description',
        'r.collected_at',
        'ch.reason as change_reason',
        'ch.pos_reference',
        'ch.outage_claim_id',
        's.reference as sale_reference',
      ])
      .where('c.shop_id', '=', shopId)
      .where('c.status', '=', status)
      .orderBy('c.opened_at', 'desc')
      .orderBy('c.id', 'desc')
      .limit(100)
      .execute();
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'case_list',
      retailerId: access.retailer.id,
      shopId,
      count: rows.length,
    });
    return {
      cases: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        status: row.status,
        openedAt: row.opened_at.toISOString(),
        note: row.note,
        outcome: row.outcome,
        resolutionReason: row.resolution_reason,
        resolvedAt: row.resolved_at?.toISOString() ?? null,
        reward: { programName: row.program_name, description: row.reward_description },
        collectedAt: row.collected_at?.toISOString() ?? null,
        purchase: row.change_id
          ? {
              reference: row.sale_reference,
              outageClaim: row.outage_claim_id !== null,
              returnReason: row.change_reason,
              posReference: row.pos_reference,
            }
          : null,
      })),
    };
  }

  /**
   * Record a case's resolution, with a reason. A return after collection: kept by the customer,
   * settled at the till, or other (D6; no penalty, balance or block follows). An unconfirmed handover:
   * the manager may only release the hold (no power to record collection exists; ADR 0021, section 5).
   */
  async resolve(
    principal: Principal,
    shopId: string,
    caseId: string,
    key: string,
    body: { outcome: 'kept_by_customer' | 'settled_at_till' | 'other' | 'manager_released'; reason: string },
  ) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const access = await this.authz.requireShop(principal, shopId, 'dispute.respond', trx);
      await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.case_resolve',
        key,
        request: { caseId, ...body },
        record: { caseId },
        now,
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const head = await trx
        .selectFrom('reward_cases')
        .select(['reward_id', 'shop_id'])
        .where('id', '=', caseId)
        .executeTakeFirst();
      if (!head || head.shop_id !== shopId)
        throw new ApiError(HttpStatus.NOT_FOUND, 'case_not_found', 'No such case');
      // Lock order: the reward, then its attempts, then the case.
      const reward = await readReward(trx, head.reward_id, true);
      const reviewCase = await trx
        .selectFrom('reward_cases')
        .selectAll()
        .where('id', '=', caseId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (reviewCase.status === 'resolved') {
        if (reviewCase.outcome === body.outcome && reviewCase.resolved_by === principal.userId)
          return this.#view(reviewCase.id);
        throw new ApiError(HttpStatus.CONFLICT, 'case_resolved', 'This case was already resolved');
      }
      const allowed =
        reviewCase.kind === 'post_collection_return'
          ? (POST_COLLECTION_OUTCOMES as readonly string[]).includes(body.outcome)
          : body.outcome === 'manager_released';
      if (!allowed) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'outcome_not_allowed',
          'Choose an outcome for this case',
        );
      }
      if (reviewCase.kind === 'unconfirmed_handover' && reviewCase.attempt_id) {
        await trx
          .updateTable('reward_collection_attempts')
          .set({ status: 'review_closed', ended_at: now, end_reason: 'manager_released' })
          .where('id', '=', reviewCase.attempt_id)
          .where('status', '=', 'handover_review')
          .execute();
      }
      await trx
        .updateTable('reward_cases')
        .set({
          status: 'resolved',
          outcome: body.outcome,
          resolution_reason: body.reason,
          resolved_by: principal.userId,
          resolved_at: now,
        })
        .where('id', '=', caseId)
        .execute();
      await trx
        .insertInto('outbox')
        .values({
          topic: 'loyalty.review_resolved',
          payload: JSON.stringify({
            caseId,
            customerId: reviewCase.customer_id,
            rewardId: reviewCase.reward_id,
          }),
        })
        .execute();
      await insertAuditEvent(trx, now, {
        action: 'reward_case.resolved',
        actorUserId: principal.userId,
        subjectUserId: reviewCase.customer_id,
        retailerId: access.retailer.id,
        shopId,
        details: { caseId, kind: reviewCase.kind, outcome: body.outcome, rewardId: reward?.id ?? null },
      });
      return this.#view(caseId, trx);
    });
  }

  async #view(caseId: string, db: Kysely<Database> = this.db) {
    const row = await db
      .selectFrom('reward_cases')
      .selectAll()
      .where('id', '=', caseId)
      .executeTakeFirstOrThrow();
    const reward = await readReward(db, row.reward_id);
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      outcome: row.outcome,
      resolutionReason: row.resolution_reason,
      resolvedAt: row.resolved_at?.toISOString() ?? null,
      reward: reward ? rewardView(reward) : null,
    };
  }
}
