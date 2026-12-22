import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Selectable, type Transaction } from 'kysely';
import { insertAuditEvent, type Database, type RewardComplaintsTable } from '@tornaki/db';
import type { PageQuery } from '@tornaki/contracts';
import {
  complaintOwner,
  coverageEndedAt,
  firstResponseDue,
  maskPhone,
  type ComplaintCause,
  type SubscriptionStatus,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { claimOperation, type CheckoutCommand } from '../checkout/operations.js';
import { newSaleReference } from '../checkout/secrets.js';
import { ApiError, invalidRequest, rateLimited, unauthenticated } from '../errors.js';
import { cursorAnchor, pageOf } from '../pagination.js';
import type { PlatformAuthorizationService } from '../platform/platform-authorization.service.js';
import { auditStaffRead } from '../privacy/staff-read.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { deadlineOf, readReward, rewardView, stateOf, type RewardRow } from '../rewards/reward-model.js';

type Trx = Transaction<Database>;
type Db = Kysely<Database> | Trx;
type Complaint = Selectable<RewardComplaintsTable>;

const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'complaint_not_found', 'No such complaint');
const conflict = (code: string, message: string) => new ApiError(HttpStatus.CONFLICT, code, message);

/**
 * The manager's complaint views (owner decision 52, P05-08), each an operational state derived from the
 * clock as the commands derive it: `actionable` (open and the shop's to answer), `support` (open and
 * Tornaki support's), `rejected` (rejected by the manager, the customer may still escalate), `appeal_ended`
 * (rejected, the escalation window has ended: nothing to do and nothing to close) and `resolved` (upheld or
 * closed). Every complaint of the shop is in exactly one view at any instant.
 */
export const SHOP_COMPLAINT_VIEWS = [
  'actionable',
  'support',
  'rejected',
  'appeal_ended',
  'resolved',
] as const;
export type ShopComplaintView = (typeof SHOP_COMPLAINT_VIEWS)[number];

/** When the retailer's coverage actually ended, read from the clock (I3; never a stale status alone). */
export async function retailerCoverageEnd(db: Db, retailerId: string, now: Date): Promise<Date | null> {
  const sub = await db
    .selectFrom('subscriptions')
    .select(['status', 'paid_through', 'cancel_at_period_end'])
    .where('retailer_id', '=', retailerId)
    .executeTakeFirst();
  return coverageOf(sub, now);
}

function coverageOf(
  sub: { status: string; paid_through: Date | null; cancel_at_period_end: boolean } | null | undefined,
  now: Date,
): Date | null {
  if (!sub) return null;
  return coverageEndedAt({
    status: sub.status as SubscriptionStatus,
    paidThrough: sub.paid_through,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    now,
  });
}

/**
 * `coverageEndedAt` as SQL over a joined `subscriptions` row `s` (for queues across retailers): ended,
 * or a cancellation whose paid term has passed (a stale active, a frozen account). Kept beside the domain
 * rule it mirrors; `complaints-queues.int.test.ts` checks both agree for every subscription state.
 */
export const coverageEndedSql = (now: Date) => sql<boolean>`(
  s.status = 'ended'
  OR (s.status IN ('active', 'renewal_pending_confirmation') AND s.cancel_at_period_end
      AND (s.paid_through IS NULL OR s.paid_through <= ${now}))
  OR (s.status = 'frozen' AND s.cancel_at_period_end AND s.paid_through <= ${now}))`;

/** Who handles this complaint now (ADR 0021, section 6). */
export function ownerOf(complaint: Complaint, coverageEnd: Date | null, now: Date) {
  if (complaint.status !== 'open') return { owner: 'none' as const };
  return complaintOwner({
    escalatedAt: complaint.escalated_at,
    escalationCause: complaint.escalation_cause,
    escalationDueAt: complaint.escalation_due_at,
    firstRespondedAt: complaint.first_responded_at,
    firstResponseDueAt: complaint.first_response_due_at,
    coverageEndedAt: coverageEnd,
    now,
  });
}

/**
 * Record an escalation the clock already decided (missed first response, or the retailer's expiry),
 * once. Used by support commands and by the worker; a late worker never delays it because every
 * command derives ownership from the clock first.
 */
export async function recordDerivedEscalation(
  trx: Trx,
  now: Date,
  complaint: Complaint,
  cause: ComplaintCause,
  dueAt: Date,
): Promise<Complaint> {
  const updated = await trx
    .updateTable('reward_complaints')
    .set({
      escalated_at: now,
      escalation_cause: cause,
      escalation_due_at: dueAt,
      version: complaint.version + 1,
    })
    .where('id', '=', complaint.id)
    .where('escalated_at', 'is', null)
    .where('status', '=', 'open')
    .returningAll()
    .executeTakeFirst();
  if (!updated) return complaint;
  await trx
    .insertInto('complaint_actions')
    .values({
      retailer_id: complaint.retailer_id,
      complaint_id: complaint.id,
      kind: cause === 'subscription_expired' ? 'taken_over' : 'escalated',
      actor_role: 'system',
      actor_user_id: null,
      visible_to_customer: true,
      message: null,
      created_at: now,
    })
    .execute();
  await trx
    .insertInto('outbox')
    .values({
      topic: 'loyalty.complaint_escalated',
      payload: JSON.stringify({ complaintId: complaint.id, customerId: complaint.customer_id }),
    })
    .execute();
  await insertAuditEvent(trx, now, {
    action: 'complaint.escalated',
    subjectUserId: complaint.customer_id,
    retailerId: complaint.retailer_id,
    shopId: complaint.shop_id,
    details: { complaintId: complaint.id, cause, dueAt: dueAt.toISOString() },
  });
  return updated;
}

/** A complaint read with its reward, program, shop and subscription: one row per complaint. */
interface ListedComplaint extends Complaint {
  shop_name: string;
  sub_status: string | null;
  sub_paid_through: Date | null;
  sub_cancel_at_period_end: boolean | null;
  r_status: RewardRow['status'];
  r_earned_at: Date;
  r_individual_collect_until: Date | null;
  r_collected_at: Date | null;
  r_collected_shop_id: string | null;
  r_collected_attempt_id: string | null;
  p_name: string;
  p_emblem: string;
  p_ends_at: Date;
  p_time_zone: string;
  p_reward_kind: RewardRow['reward_kind'];
  p_reward_description: string;
  p_reward_percent: number | null;
  p_reward_amount_minor: string | null;
  p_reward_currency: RewardRow['reward_currency'];
  p_threshold: number;
  p_return_policy: RewardRow['return_policy'];
}

function rewardOfListed(row: ListedComplaint): RewardRow {
  return {
    id: row.reward_id,
    retailer_id: row.retailer_id,
    program_id: row.program_id,
    customer_id: row.customer_id,
    status: row.r_status,
    earned_at: row.r_earned_at,
    individual_collect_until: row.r_individual_collect_until,
    collected_at: row.r_collected_at,
    collected_shop_id: row.r_collected_shop_id,
    collected_attempt_id: row.r_collected_attempt_id,
    program_name: row.p_name,
    emblem: row.p_emblem,
    ends_at: row.p_ends_at,
    time_zone: row.p_time_zone,
    reward_kind: row.p_reward_kind,
    reward_description: row.p_reward_description,
    reward_percent: row.p_reward_percent,
    reward_amount_minor: row.p_reward_amount_minor,
    reward_currency: row.p_reward_currency,
    threshold: row.p_threshold,
    return_policy: row.p_return_policy,
  };
}

function actionView(row: { kind: string; actor_role: string; message: string | null; created_at: Date }) {
  return { kind: row.kind, by: row.actor_role, message: row.message, at: row.created_at.toISOString() };
}

type ActionView = ReturnType<typeof actionView>;

function outcomeOf(complaint: Complaint) {
  if (complaint.status === 'upheld') return 'upheld';
  if (complaint.status === 'rejected') return 'rejected';
  if (complaint.status === 'closed')
    return complaint.decided_by_role === 'system' ? 'collected' : 'rejected_final';
  return null;
}

function baseView(
  complaint: Complaint,
  reward: RewardRow,
  shopName: string,
  coverage: Date | null,
  now: Date,
) {
  const owner = ownerOf(complaint, coverage, now);
  return {
    id: complaint.id,
    reference: complaint.reference,
    status: complaint.status,
    outcome: outcomeOf(complaint),
    handledBy: owner.owner === 'none' ? null : owner.owner,
    escalation:
      owner.owner === 'support'
        ? { cause: owner.cause, dueAt: owner.dueAt.toISOString(), recorded: owner.recorded }
        : null,
    shop: { id: complaint.shop_id, name: shopName },
    reward: {
      id: reward.id,
      ...rewardView(reward),
      state: stateOf(reward, now),
      deadline: deadlineOf(reward).toISOString(),
      timeZone: reward.time_zone,
    },
    filedAt: complaint.filed_at.toISOString(),
    firstResponseDueAt: complaint.first_response_due_at.toISOString(),
    firstRespondedAt: complaint.first_responded_at?.toISOString() ?? null,
    decidedAt: complaint.decided_at?.toISOString() ?? null,
    decisionReason: complaint.decision_reason,
    // Rejected, and the customer may no longer escalate: nothing is left to do (P05-08).
    appealEnded:
      complaint.status === 'rejected' &&
      complaint.escalation_allowed_until !== null &&
      now.getTime() >= complaint.escalation_allowed_until.getTime(),
    serverTime: now.toISOString(),
  };
}

type BaseView = ReturnType<typeof baseView>;

/**
 * Reward complaints (business flow: Refused reward and support; owner decision 51, D9 to D13;
 * docs/decisions/0021, section 6). Text only. Every command locks the reward first, then the complaint
 * (the collection's order), and reads the clock after those locks to derive ownership and deadlines
 * (owner decision 52, P05-06). Lists are keyset pages read in a fixed number of queries (P05-08).
 */
export class ComplaintsService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly platform: PlatformAuthorizationService,
    private readonly sessions: SessionService,
    private readonly limiter: PostgresRateLimiter,
  ) {}

  /** Claim-first operation; a replay of the same command answers with the complaint as it is now. */
  async #claim(trx: Trx, principal: Principal, command: CheckoutCommand, key: string, request: unknown) {
    const claimed = await claimOperation(trx, {
      actorUserId: principal.userId,
      command,
      key,
      request,
      record: {},
      now: this.clock.now(),
    });
    if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
    return claimed.kind === 'replay';
  }

  /** Lock the complaint's reward, then the complaint. */
  async #lock(trx: Trx, complaintId: string) {
    const head = await trx
      .selectFrom('reward_complaints')
      .select(['reward_id'])
      .where('id', '=', complaintId)
      .executeTakeFirst();
    if (!head) throw notFound();
    const reward = (await readReward(trx, head.reward_id, true)) as RewardRow;
    const complaint = await trx
      .selectFrom('reward_complaints')
      .selectAll()
      .where('id', '=', complaintId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    return { reward, complaint };
  }

  async #action(
    trx: Trx,
    complaint: Complaint,
    now: Date,
    action: {
      kind: Database['complaint_actions']['kind'];
      role: 'customer' | 'manager' | 'support' | 'system';
      actorUserId: string | null;
      visible: boolean;
      message?: string | null;
    },
  ) {
    await trx
      .insertInto('complaint_actions')
      .values({
        retailer_id: complaint.retailer_id,
        complaint_id: complaint.id,
        kind: action.kind,
        actor_role: action.role,
        actor_user_id: action.actorUserId,
        visible_to_customer: action.visible,
        message: action.message ?? null,
        created_at: now,
      })
      .execute();
  }

  async #notify(trx: Trx, topic: string, complaint: Complaint) {
    await trx
      .insertInto('outbox')
      .values({
        topic,
        payload: JSON.stringify({ complaintId: complaint.id, customerId: complaint.customer_id }),
      })
      .execute();
  }

  // ---- Batched reads (P05-08) ----------------------------------------------------------------

  /** Complaints with their reward, program, shop and retailer subscription, in one query. */
  #listed(db: Db) {
    return db
      .selectFrom('reward_complaints as c')
      .innerJoin('program_rewards as r', 'r.id', 'c.reward_id')
      .innerJoin('programs as p', 'p.id', 'r.program_id')
      .innerJoin('shops as sh', 'sh.id', 'c.shop_id')
      .leftJoin('subscriptions as s', 's.retailer_id', 'c.retailer_id')
      .selectAll('c')
      .select([
        'sh.name as shop_name',
        's.status as sub_status',
        's.paid_through as sub_paid_through',
        's.cancel_at_period_end as sub_cancel_at_period_end',
        'r.status as r_status',
        'r.earned_at as r_earned_at',
        'r.individual_collect_until as r_individual_collect_until',
        'r.collected_at as r_collected_at',
        'r.collected_shop_id as r_collected_shop_id',
        'r.collected_attempt_id as r_collected_attempt_id',
        'p.name as p_name',
        'p.emblem as p_emblem',
        'p.ends_at as p_ends_at',
        'p.time_zone as p_time_zone',
        'p.reward_kind as p_reward_kind',
        'p.reward_description as p_reward_description',
        'p.reward_percent as p_reward_percent',
        'p.reward_amount_minor as p_reward_amount_minor',
        'p.reward_currency as p_reward_currency',
        'p.threshold as p_threshold',
        'p.return_policy as p_return_policy',
      ]);
  }

  #baseOfListed(row: ListedComplaint, now: Date) {
    const coverage =
      row.sub_status === null
        ? null
        : coverageOf(
            {
              status: row.sub_status,
              paid_through: row.sub_paid_through,
              cancel_at_period_end: row.sub_cancel_at_period_end ?? false,
            },
            now,
          );
    return baseView(row, rewardOfListed(row), row.shop_name, coverage, now);
  }

  /** Every action of these complaints, in one query, grouped by complaint. */
  async #actionsOf(db: Db, complaintIds: string[], audience: 'customer' | 'manager' | 'support') {
    const byComplaint = new Map<string, ActionView[]>();
    if (complaintIds.length === 0) return byComplaint;
    const rows = await db
      .selectFrom('complaint_actions')
      .select(['id', 'complaint_id', 'kind', 'actor_role', 'visible_to_customer', 'message', 'created_at'])
      .where('complaint_id', 'in', complaintIds)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    for (const row of rows) {
      const shown =
        audience === 'support'
          ? true
          : audience === 'customer'
            ? row.visible_to_customer
            : row.actor_role !== 'support' || row.visible_to_customer;
      if (!shown) continue;
      const list = byComplaint.get(row.complaint_id) ?? [];
      list.push(actionView(row));
      byComplaint.set(row.complaint_id, list);
    }
    return byComplaint;
  }

  async #actions(db: Db, complaintId: string, audience: 'customer' | 'manager' | 'support') {
    return (await this.#actionsOf(db, [complaintId], audience)).get(complaintId) ?? [];
  }

  // ---- Customer -------------------------------------------------------------------------------

  /** Report a refused reward from its record (D11: text only). One unresolved complaint per reward. */
  async file(
    principal: Principal,
    rewardId: string,
    key: string,
    body: { shopId: string; description: string },
  ) {
    const decision = await this.limiter.consume(LIMITS.complaintFile(principal.userId));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
    return this.db.transaction().execute(async (trx) => {
      const replay = await this.#claim(trx, principal, 'complaints.file', key, { rewardId, ...body });
      const reward = await readReward(trx, rewardId, true);
      if (!reward || reward.customer_id !== principal.userId)
        throw new ApiError(HttpStatus.NOT_FOUND, 'reward_not_found', 'No such reward');
      // The reward lock is held: the deadline and the collection state are decided now (P05-06).
      const now = this.clock.now();
      const prior = await trx
        .selectFrom('reward_complaints')
        .selectAll()
        .where('reward_id', '=', rewardId)
        .where('status', 'in', ['open', 'rejected'])
        .executeTakeFirst();
      // A repeated report (or a retry) returns the case already open.
      if (prior) return this.#customerView(trx, prior, now);
      if (replay) {
        const mine = await trx
          .selectFrom('reward_complaints')
          .selectAll()
          .where('customer_id', '=', principal.userId)
          .where('operation_key', '=', key)
          .executeTakeFirst();
        if (mine) return this.#customerView(trx, mine, now);
      }
      const state = stateOf(reward, now);
      // Reported before expiry (D9), about a reward not yet collected.
      if (state === 'collected' || state === 'expired') {
        throw conflict(
          'complaint_not_allowed',
          'A complaint can be filed only for an uncollected reward before its deadline',
        );
      }
      const shop = await trx
        .selectFrom('program_shops')
        .select('shop_id')
        .where('program_id', '=', reward.program_id)
        .where('shop_id', '=', body.shopId)
        .executeTakeFirst();
      if (!shop)
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'shop_not_participating',
          'Choose a shop of this program',
        );
      let complaint: Complaint | undefined;
      for (let attempt = 0; attempt < 8 && !complaint; attempt += 1) {
        complaint = await trx
          .insertInto('reward_complaints')
          .values({
            retailer_id: reward.retailer_id,
            shop_id: body.shopId,
            program_id: reward.program_id,
            reward_id: reward.id,
            customer_id: principal.userId,
            reference: newSaleReference(),
            description: body.description,
            status: 'open',
            filed_at: now,
            first_response_due_at: firstResponseDue(now),
            operation_key: key,
          })
          .onConflict((c) => c.columns(['retailer_id', 'reference']).doNothing())
          .returningAll()
          .executeTakeFirst();
      }
      if (!complaint) throw new Error('Could not allocate a complaint reference');
      await this.#action(trx, complaint, now, {
        kind: 'filed',
        role: 'customer',
        actorUserId: principal.userId,
        visible: true,
        message: body.description,
      });
      await insertAuditEvent(trx, now, {
        action: 'complaint.filed',
        actorUserId: principal.userId,
        subjectUserId: principal.userId,
        retailerId: complaint.retailer_id,
        shopId: complaint.shop_id,
        details: { complaintId: complaint.id, rewardId },
      });
      return this.#customerView(trx, complaint, now);
    });
  }

  /** One page of the customer's own complaints, newest first, with their visible actions. */
  async mine(principal: Principal, page: PageQuery) {
    const now = this.clock.now();
    const own = this.db.selectFrom('reward_complaints as c').where('c.customer_id', '=', principal.userId);
    const anchor = cursorAnchor(page.cursor, 'complaints');
    if (anchor && !(await own.select('c.id').where('c.id', '=', anchor).executeTakeFirst()))
      throw invalidRequest('Unknown cursor');
    const rows = (await this.#listed(this.db)
      .where('c.customer_id', '=', principal.userId)
      .$if(anchor !== undefined, (qb) =>
        qb.where(
          sql<boolean>`(c.filed_at, c.id) < (select k.filed_at, k.id from reward_complaints k where k.id = ${anchor})`,
        ),
      )
      .orderBy('c.filed_at', 'desc')
      .orderBy('c.id', 'desc')
      .limit(page.limit + 1)
      .execute()) as ListedComplaint[];
    const { rows: shown, nextCursor } = pageOf(rows, page, 'complaints');
    const actions = await this.#actionsOf(
      this.db,
      shown.map((row) => row.id),
      'customer',
    );
    return {
      complaints: shown.map((row) =>
        this.#customerShape(row, this.#baseOfListed(row, now), actions.get(row.id) ?? [], now),
      ),
      nextCursor,
    };
  }

  async one(principal: Principal, complaintId: string) {
    const row = await this.db
      .selectFrom('reward_complaints')
      .selectAll()
      .where('id', '=', complaintId)
      .executeTakeFirst();
    if (!row || row.customer_id !== principal.userId) throw notFound();
    return this.#customerView(this.db, row, this.clock.now());
  }

  /** The customer escalates an unresolved complaint to Tornaki support (D10). */
  async escalate(principal: Principal, complaintId: string, key: string) {
    return this.db.transaction().execute(async (trx) => {
      await this.#claim(trx, principal, 'complaints.escalate', key, { complaintId });
      const { complaint } = await this.#lock(trx, complaintId);
      if (complaint.customer_id !== principal.userId) throw notFound();
      const now = this.clock.now();
      if (complaint.status === 'open' && complaint.escalated_at)
        return this.#customerView(trx, complaint, now);
      const coverage = await retailerCoverageEnd(trx, complaint.retailer_id, now);
      const owner = ownerOf(complaint, coverage, now);
      if (complaint.status === 'open' && owner.owner === 'support') {
        const recorded = await recordDerivedEscalation(trx, now, complaint, owner.cause, owner.dueAt);
        return this.#customerView(trx, recorded, now);
      }
      let updated: Complaint;
      if (complaint.status === 'open') {
        updated = await trx
          .updateTable('reward_complaints')
          .set({
            escalated_at: now,
            escalation_cause: 'customer',
            escalation_due_at: now,
            version: complaint.version + 1,
          })
          .where('id', '=', complaint.id)
          .returningAll()
          .executeTakeFirstOrThrow();
      } else if (complaint.status === 'rejected') {
        // After a manager's rejection: open until the later of notice + 7 days and the deadline (D10).
        if (
          complaint.escalation_allowed_until &&
          now.getTime() >= complaint.escalation_allowed_until.getTime()
        ) {
          throw conflict('escalation_closed', 'The time to escalate this complaint has ended');
        }
        updated = await trx
          .updateTable('reward_complaints')
          .set({
            status: 'open',
            escalated_at: now,
            escalation_cause: 'customer',
            escalation_due_at: now,
            decided_at: null,
            decided_by: null,
            decided_by_role: null,
            decision_reason: null,
            escalation_allowed_until: null,
            version: complaint.version + 1,
          })
          .where('id', '=', complaint.id)
          .returningAll()
          .executeTakeFirstOrThrow();
      } else {
        throw conflict('complaint_resolved', 'This complaint is resolved');
      }
      await this.#action(trx, updated, now, {
        kind: 'customer_escalated',
        role: 'customer',
        actorUserId: principal.userId,
        visible: true,
      });
      await insertAuditEvent(trx, now, {
        action: 'complaint.escalated',
        actorUserId: principal.userId,
        subjectUserId: principal.userId,
        retailerId: updated.retailer_id,
        shopId: updated.shop_id,
        details: { complaintId: updated.id, cause: 'customer' },
      });
      return this.#customerView(trx, updated, now);
    });
  }

  async #base(db: Db, complaint: Complaint, now: Date) {
    const coverage = await retailerCoverageEnd(db, complaint.retailer_id, now);
    const reward = (await readReward(db, complaint.reward_id)) as RewardRow;
    const shop = await db
      .selectFrom('shops')
      .select('name')
      .where('id', '=', complaint.shop_id)
      .executeTakeFirstOrThrow();
    return baseView(complaint, reward, shop.name, coverage, now);
  }

  #customerShape(complaint: Complaint, base: BaseView, actions: ActionView[], now: Date) {
    const canEscalate =
      (complaint.status === 'open' && base.handledBy === 'retailer') ||
      (complaint.status === 'rejected' &&
        (!complaint.escalation_allowed_until ||
          now.getTime() < complaint.escalation_allowed_until.getTime()));
    return {
      ...base,
      description: complaint.description,
      canEscalate,
      escalationAllowedUntil: complaint.escalation_allowed_until?.toISOString() ?? null,
      actions,
    };
  }

  async #customerView(db: Db, complaint: Complaint, now: Date) {
    return this.#customerShape(
      complaint,
      await this.#base(db, complaint, now),
      await this.#actions(db, complaint.id, 'customer'),
      now,
    );
  }

  // ---- Shop manager ----------------------------------------------------------------------------

  /**
   * One page of one view of the shop's complaints (P05-08). The actionable view lists the oldest first
   * (the earliest first-response deadline first); the others the newest first. One query for the page,
   * one for the retailer's coverage, one staff-read event naming the records shown.
   */
  async listForShop(principal: Principal, shopId: string, view: ShopComplaintView, page: PageQuery) {
    const access = await this.authz.requireShop(principal, shopId, 'dispute.respond');
    const now = this.clock.now();
    const scoped = this.db.selectFrom('reward_complaints as c').where('c.shop_id', '=', shopId);
    // The view is part of the cursor (owner decision 53, P05-18): the views differ in order and content.
    const list = `shop-complaints-${view}`;
    const anchor = cursorAnchor(page.cursor, list);
    if (anchor && !(await scoped.select('c.id').where('c.id', '=', anchor).executeTakeFirst()))
      throw invalidRequest('Unknown cursor');
    const coverageEnded = (await retailerCoverageEnd(this.db, access.retailer.id, now)) !== null;
    const oldestFirst = view === 'actionable';
    const rows = (await this.#listed(this.db)
      .where('c.shop_id', '=', shopId)
      .where((eb) => {
        switch (view) {
          case 'actionable':
            // Open and the shop's: not escalated, the first response not overdue, coverage not ended.
            return eb.and([
              eb('c.status', '=', 'open'),
              eb('c.escalated_at', 'is', null),
              eb.or([eb('c.first_responded_at', 'is not', null), eb('c.first_response_due_at', '>', now)]),
              eb.lit(!coverageEnded),
            ]);
          case 'support':
            return eb.and([
              eb('c.status', '=', 'open'),
              eb.or([
                eb('c.escalated_at', 'is not', null),
                eb.and([eb('c.first_responded_at', 'is', null), eb('c.first_response_due_at', '<=', now)]),
                eb.lit(coverageEnded),
              ]),
            ]);
          case 'rejected':
            return eb.and([
              eb('c.status', '=', 'rejected'),
              eb.or([
                eb('c.escalation_allowed_until', 'is', null),
                eb('c.escalation_allowed_until', '>', now),
              ]),
            ]);
          case 'appeal_ended':
            return eb.and([eb('c.status', '=', 'rejected'), eb('c.escalation_allowed_until', '<=', now)]);
          case 'resolved':
            return eb('c.status', 'in', ['upheld', 'closed']);
        }
      })
      .$if(anchor !== undefined, (qb) =>
        qb.where(
          sql<boolean>`(c.filed_at, c.id) ${sql.raw(oldestFirst ? '>' : '<')}
            (select k.filed_at, k.id from reward_complaints k where k.id = ${anchor})`,
        ),
      )
      .orderBy('c.filed_at', oldestFirst ? 'asc' : 'desc')
      .orderBy('c.id', oldestFirst ? 'asc' : 'desc')
      .limit(page.limit + 1)
      .execute()) as ListedComplaint[];
    const { rows: shown, nextCursor } = pageOf(rows, page, list);
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'complaint_list',
      retailerId: access.retailer.id,
      shopId,
      count: shown.length,
      recordIds: shown.map((row) => row.id),
    });
    return { complaints: shown.map((row) => this.#baseOfListed(row, now)), nextCursor };
  }

  /** One complaint for the shop's manager: no customer name, phone or other account data (D12). */
  async forShop(principal: Principal, shopId: string, complaintId: string) {
    const access = await this.authz.requireShop(principal, shopId, 'dispute.respond');
    const row = await this.db
      .selectFrom('reward_complaints')
      .selectAll()
      .where('id', '=', complaintId)
      .executeTakeFirst();
    if (!row || row.shop_id !== shopId) throw notFound();
    const now = this.clock.now();
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'complaint_detail',
      retailerId: access.retailer.id,
      shopId,
      subjectUserId: row.customer_id,
      recordId: row.id,
    });
    return {
      ...(await this.#base(this.db, row, now)),
      description: row.description,
      actions: await this.#actions(this.db, row.id, 'manager'),
    };
  }

  /** The manager's substantive response (the first one must come strictly within 24 elapsed hours). */
  async respond(
    principal: Principal,
    shopId: string,
    complaintId: string,
    key: string,
    body: { message: string },
  ) {
    return this.db.transaction().execute(async (trx) => {
      await this.authz.requireShop(principal, shopId, 'dispute.respond', trx);
      const replay = await this.#claim(trx, principal, 'complaints.respond', key, { complaintId, ...body });
      const { complaint } = await this.#lock(trx, complaintId);
      if (complaint.shop_id !== shopId) throw notFound();
      // After the locks: a response that waited past the due instant is refused (P05-06).
      const now = this.clock.now();
      if (replay) return this.forShopView(trx, complaint, now);
      await this.#requireRetailerOwner(trx, complaint, now);
      const updated = await trx
        .updateTable('reward_complaints')
        .set({ first_responded_at: complaint.first_responded_at ?? now, version: complaint.version + 1 })
        .where('id', '=', complaint.id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.#action(trx, updated, now, {
        kind: 'response',
        role: 'manager',
        actorUserId: principal.userId,
        visible: true,
        message: body.message,
      });
      await this.#notify(trx, 'loyalty.complaint_response', updated);
      await insertAuditEvent(trx, now, {
        action: 'complaint.responded',
        actorUserId: principal.userId,
        subjectUserId: updated.customer_id,
        retailerId: updated.retailer_id,
        shopId,
        details: { complaintId, first: complaint.first_responded_at === null },
      });
      return this.forShopView(trx, updated, now);
    });
  }

  async forShopView(db: Db, complaint: Complaint, now: Date) {
    return {
      ...(await this.#base(db, complaint, now)),
      description: complaint.description,
      actions: await this.#actions(db, complaint.id, 'manager'),
    };
  }

  async #requireRetailerOwner(trx: Trx, complaint: Complaint, now: Date) {
    if (complaint.status !== 'open') throw conflict('complaint_resolved', 'This complaint is not open');
    const owner = ownerOf(complaint, await retailerCoverageEnd(trx, complaint.retailer_id, now), now);
    if (owner.owner !== 'retailer') {
      throw conflict('complaint_with_support', 'Tornaki support is handling this complaint now');
    }
  }

  /** Uphold or reject with a reason (D10). A decision also counts as the substantive first response. */
  async decideAsManager(
    principal: Principal,
    shopId: string,
    complaintId: string,
    key: string,
    body: { outcome: 'upheld' | 'rejected'; reason: string },
  ) {
    return this.db.transaction().execute(async (trx) => {
      await this.authz.requireShop(principal, shopId, 'dispute.respond', trx);
      const replay = await this.#claim(trx, principal, 'complaints.decide', key, { complaintId, ...body });
      const { complaint, reward } = await this.#lock(trx, complaintId);
      if (complaint.shop_id !== shopId) throw notFound();
      const now = this.clock.now();
      if (replay) return this.forShopView(trx, complaint, now);
      await this.#requireRetailerOwner(trx, complaint, now);
      const updated = await this.#decide(trx, now, {
        complaint,
        reward,
        outcome: body.outcome,
        reason: body.reason,
        actorUserId: principal.userId,
        role: 'manager',
      });
      return this.forShopView(trx, updated, now);
    });
  }

  async #decide(
    trx: Trx,
    now: Date,
    input: {
      complaint: Complaint;
      reward: RewardRow;
      outcome: 'upheld' | 'rejected';
      reason: string;
      actorUserId: string;
      role: 'manager' | 'support';
    },
  ): Promise<Complaint> {
    const { complaint, reward } = input;
    // Support's rejection is final; a manager's can still be escalated by the customer.
    const status = input.outcome === 'upheld' ? 'upheld' : input.role === 'support' ? 'closed' : 'rejected';
    const updated = await trx
      .updateTable('reward_complaints')
      .set({
        status,
        first_responded_at: complaint.first_responded_at ?? (input.role === 'manager' ? now : null),
        decided_at: now,
        decided_by: input.actorUserId,
        decided_by_role: input.role,
        decision_reason: input.reason,
        version: complaint.version + 1,
      })
      .where('id', '=', complaint.id)
      .returningAll()
      .executeTakeFirstOrThrow();
    if (input.outcome === 'upheld' && reward.status === 'paused') {
      // Upheld: the customer is entitled to collect; a pause does not stand against the decision.
      await trx
        .updateTable('program_rewards')
        .set({ status: 'earned', paused_at: null })
        .where('id', '=', reward.id)
        .execute();
    }
    await this.#action(trx, updated, now, {
      kind: input.outcome,
      role: input.role,
      actorUserId: input.actorUserId,
      visible: true,
      message: input.reason,
    });
    // The pickup notice (upheld) or the rejection notice starts the customer's window in the worker,
    // from its confirmed delivery (D9, D10).
    await this.#notify(
      trx,
      input.outcome === 'upheld' ? 'loyalty.complaint_upheld' : 'loyalty.complaint_rejected',
      updated,
    );
    await insertAuditEvent(trx, now, {
      action: input.outcome === 'upheld' ? 'complaint.upheld' : 'complaint.rejected',
      actorUserId: input.actorUserId,
      subjectUserId: complaint.customer_id,
      retailerId: complaint.retailer_id,
      shopId: complaint.shop_id,
      details: { complaintId: complaint.id, by: input.role, final: status !== 'rejected' },
    });
    return updated;
  }

  // ---- Platform support (D13) -----------------------------------------------------------------

  /**
   * One page of support's queue (P05-08). `open`: open complaints support owns by the clock (escalated,
   * first response overdue, or the retailer's coverage ended), oldest first, so a late worker never hides
   * one. `resolved`: complaints support saw that are upheld or closed, newest first. One query for the
   * page and one staff-read event naming the records shown.
   */
  async supportQueue(principal: Principal, view: 'open' | 'resolved', page: PageQuery) {
    await this.platform.require(principal, 'support.complaints.read');
    const now = this.clock.now();
    const list = `support-complaints-${view}`;
    const anchor = cursorAnchor(page.cursor, list);
    // Support reads complaints platform-wide (D13), so any complaint may anchor its queue; the list in the
    // cursor binds it to this view and order (owner decision 53, P05-18).
    if (
      anchor &&
      !(await this.db
        .selectFrom('reward_complaints')
        .select('id')
        .where('id', '=', anchor)
        .executeTakeFirst())
    )
      throw invalidRequest('Unknown cursor');
    const oldestFirst = view === 'open';
    const rows = (await this.#listed(this.db)
      .where((eb) =>
        view === 'open'
          ? eb.and([
              eb('c.status', '=', 'open'),
              eb.or([
                eb('c.escalated_at', 'is not', null),
                eb.and([eb('c.first_responded_at', 'is', null), eb('c.first_response_due_at', '<=', now)]),
                coverageEndedSql(now),
              ]),
            ])
          : eb.and([eb('c.escalated_at', 'is not', null), eb('c.status', 'in', ['upheld', 'closed'])]),
      )
      .$if(anchor !== undefined, (qb) =>
        qb.where(
          sql<boolean>`(c.filed_at, c.id) ${sql.raw(oldestFirst ? '>' : '<')}
            (select k.filed_at, k.id from reward_complaints k where k.id = ${anchor})`,
        ),
      )
      .orderBy('c.filed_at', oldestFirst ? 'asc' : 'desc')
      .orderBy('c.id', oldestFirst ? 'asc' : 'desc')
      .limit(page.limit + 1)
      .execute()) as ListedComplaint[];
    const { rows: shown, nextCursor } = pageOf(rows, page, list);
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'support_queue',
      count: shown.length,
      recordIds: shown.map((row) => row.id),
      platform: true,
    });
    return { complaints: shown.map((row) => this.#baseOfListed(row, now)), nextCursor };
  }

  /** The case for support: masked phone only (D12), every action including internal notes. */
  async supportCase(principal: Principal, complaintId: string) {
    await this.platform.require(principal, 'support.complaints.read');
    const row = await this.db
      .selectFrom('reward_complaints')
      .selectAll()
      .where('id', '=', complaintId)
      .executeTakeFirst();
    if (!row) throw notFound();
    await this.platform.assertIndependent(this.db, principal.userId, row.retailer_id);
    const phone = await this.db
      .selectFrom('verified_phones')
      .select('e164')
      .where('user_id', '=', row.customer_id)
      .where('status', '=', 'active')
      .executeTakeFirst();
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'support_case',
      retailerId: row.retailer_id,
      shopId: row.shop_id,
      subjectUserId: row.customer_id,
      recordId: row.id,
      platform: true,
    });
    return this.#supportView(this.db, row, this.clock.now(), phone ? maskPhone(phone.e164) : null);
  }

  async #supportView(db: Db, complaint: Complaint, now: Date, maskedPhone: string | null) {
    const retailer = await db
      .selectFrom('retailers')
      .select('legal_name')
      .where('id', '=', complaint.retailer_id)
      .executeTakeFirstOrThrow();
    return {
      ...(await this.#base(db, complaint, now)),
      description: complaint.description,
      retailer: { name: retailer.legal_name },
      customer: { maskedPhone },
      actions: await this.#actions(db, complaint.id, 'support'),
    };
  }

  async #supportLock(principal: Principal, trx: Trx, complaintId: string) {
    await this.platform.require(principal, 'support.complaints.decide', trx);
    const locked = await this.#lock(trx, complaintId);
    await this.platform.assertIndependent(trx, principal.userId, locked.complaint.retailer_id);
    // After the locks: ownership by the clock at the protected transition (P05-06).
    const now = this.clock.now();
    if (locked.complaint.status !== 'open')
      throw conflict('complaint_resolved', 'This complaint is not open');
    const owner = ownerOf(
      locked.complaint,
      await retailerCoverageEnd(trx, locked.complaint.retailer_id, now),
      now,
    );
    if (owner.owner !== 'support')
      throw conflict('complaint_with_retailer', 'The shop manager is handling this complaint');
    // Record what the clock already decided before acting on it.
    const complaint = owner.recorded
      ? locked.complaint
      : await recordDerivedEscalation(trx, now, locked.complaint, owner.cause, owner.dueAt);
    return { ...locked, complaint, now };
  }

  /** Investigation notes (internal) and pickup coordination notes (shown to the customer). */
  async supportNote(
    principal: Principal,
    complaintId: string,
    key: string,
    body: { kind: 'note' | 'pickup_note'; message: string },
  ) {
    return this.db.transaction().execute(async (trx) => {
      const replay = await this.#claim(trx, principal, 'complaints.support_note', key, {
        complaintId,
        ...body,
      });
      if (replay) {
        await this.platform.require(principal, 'support.complaints.decide', trx);
        const { complaint } = await this.#lock(trx, complaintId);
        return this.#supportView(trx, complaint, this.clock.now(), null);
      }
      const { complaint, now } = await this.#supportLock(principal, trx, complaintId);
      await this.#action(trx, complaint, now, {
        kind: body.kind,
        role: 'support',
        actorUserId: principal.userId,
        visible: body.kind === 'pickup_note',
        message: body.message,
      });
      await insertAuditEvent(trx, now, {
        action: 'complaint.support_note',
        actorUserId: principal.userId,
        subjectUserId: complaint.customer_id,
        retailerId: complaint.retailer_id,
        shopId: complaint.shop_id,
        details: { complaintId, kind: body.kind },
      });
      return this.#supportView(trx, complaint, now, null);
    });
  }

  async supportDecide(
    principal: Principal,
    complaintId: string,
    key: string,
    body: { outcome: 'upheld' | 'rejected'; reason: string },
  ) {
    return this.db.transaction().execute(async (trx) => {
      const replay = await this.#claim(trx, principal, 'complaints.support_decide', key, {
        complaintId,
        ...body,
      });
      if (replay) {
        await this.platform.require(principal, 'support.complaints.decide', trx);
        const { complaint } = await this.#lock(trx, complaintId);
        return this.#supportView(trx, complaint, this.clock.now(), null);
      }
      const { complaint, reward, now } = await this.#supportLock(principal, trx, complaintId);
      const updated = await this.#decide(trx, now, {
        complaint,
        reward,
        outcome: body.outcome,
        reason: body.reason,
        actorUserId: principal.userId,
        role: 'support',
      });
      return this.#supportView(trx, updated, now, null);
    });
  }
}
