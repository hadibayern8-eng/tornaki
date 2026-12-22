import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import { insertAuditEvent, type Database } from '@tornaki/db';
import type { PageQuery } from '@tornaki/contracts';
import type { Clock } from '@tornaki/platform';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { claimOperation, completeOperation } from '../checkout/operations.js';
import { ApiError, invalidRequest, unauthenticated } from '../errors.js';
import { cursorAnchor, pageOf } from '../pagination.js';
import { auditStaffRead } from '../privacy/staff-read.js';
import { readReward, rewardView } from './reward-model.js';

const POST_COLLECTION_OUTCOMES = ['kept_by_customer', 'settled_at_till', 'other'] as const;

/**
 * Manager review cases (owner decision 51, D6 and D7; docs/decisions/0021, sections 3 and 5): a return
 * after collection, and a handover the customer never confirmed. Same-shop managers only
 * (`dispute.respond`); the case shows references, times and the reward, never who the customer is.
 * A manager never records a collection (owner decision 52, D4): for a handover review the only outcome
 * is releasing the hold, with a reason.
 */
export class RewardCasesService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * One page of the shop's open or resolved cases, newest first (owner decision 52, P05-08): keyset by
   * (opened_at, id), both immutable, so every case is reached once; one query for the page whatever its
   * size, and one staff-read event for it.
   */
  async list(principal: Principal, shopId: string, status: 'open' | 'resolved', page: PageQuery) {
    const access = await this.authz.requireShop(principal, shopId, 'dispute.respond');
    const scoped = this.db.selectFrom('reward_cases as c').where('c.shop_id', '=', shopId);
    // Open and resolved are separate lists (owner decision 53, P05-18).
    const list = `reward-cases-${status}`;
    const anchor = cursorAnchor(page.cursor, list);
    if (anchor && !(await scoped.select('c.id').where('c.id', '=', anchor).executeTakeFirst()))
      throw invalidRequest('Unknown cursor');
    const rows = await scoped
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
      .where('c.status', '=', status)
      .$if(anchor !== undefined, (qb) =>
        qb.where(
          sql<boolean>`(c.opened_at, c.id) < (select k.opened_at, k.id from reward_cases k where k.id = ${anchor})`,
        ),
      )
      .orderBy('c.opened_at', 'desc')
      .orderBy('c.id', 'desc')
      .limit(page.limit + 1)
      .execute();
    const { rows: shown, nextCursor } = pageOf(rows, page, list);
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'case_list',
      retailerId: access.retailer.id,
      shopId,
      count: shown.length,
    });
    return {
      cases: shown.map((row) => ({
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
      nextCursor,
    };
  }

  /**
   * Record a case's resolution, with a reason. A return after collection: kept by the customer,
   * settled at the till, or other (D6; no penalty, balance or block follows). An unconfirmed handover:
   * the manager may only release the hold (decision 52, D4: no staff path to collection exists).
   */
  async resolve(
    principal: Principal,
    shopId: string,
    caseId: string,
    key: string,
    body: { outcome: 'kept_by_customer' | 'settled_at_till' | 'other' | 'manager_released'; reason: string },
  ) {
    return this.db.transaction().execute(async (trx) => {
      const access = await this.authz.requireShop(principal, shopId, 'dispute.respond', trx);
      const claimed = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.case_resolve',
        key,
        request: { caseId, ...body },
        record: {},
        now: this.clock.now(),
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
      const now = this.clock.now();
      if (reviewCase.status === 'resolved') {
        // A replay, or the same manager's repeated decision: the committed case, unchanged.
        if (
          claimed.kind === 'replay' ||
          (reviewCase.outcome === body.outcome && reviewCase.resolved_by === principal.userId)
        )
          return this.#view(reviewCase.id, trx);
        throw new ApiError(HttpStatus.CONFLICT, 'case_resolved', 'This case was already resolved', {
          details: { outcome: reviewCase.outcome },
        });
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
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.case_resolve',
        key,
        record: { caseId },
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
