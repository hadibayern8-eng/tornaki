import { HttpStatus } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import { insertAuditEvent, type Database, type RewardComplaintsTable } from '@tornaki/db';
import {
  complaintOwner,
  coverageEndedAt,
  firstResponseDue,
  maskPhone,
  type ComplaintCause,
  type SubscriptionStatus,
} from '@tornaki/domain';
import type { Selectable } from 'kysely';
import type { Clock } from '@tornaki/platform';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { claimOperation, type CheckoutCommand } from '../checkout/operations.js';
import { newSaleReference } from '../checkout/secrets.js';
import { ApiError, rateLimited, unauthenticated } from '../errors.js';
import type { PlatformAuthorizationService } from '../platform/platform-authorization.service.js';
import { auditStaffRead } from '../privacy/staff-read.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { deadlineOf, readReward, rewardView, stateOf, type RewardRow } from '../rewards/reward-model.js';

type Trx = Transaction<Database>;
type Db = Kysely<Database> | Trx;
type Complaint = Selectable<RewardComplaintsTable>;

const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'complaint_not_found', 'No such complaint');
const conflict = (code: string, message: string) => new ApiError(HttpStatus.CONFLICT, code, message);

/** When the retailer's coverage actually ended, read from the clock (I3; never a stale status alone). */
export async function retailerCoverageEnd(db: Db, retailerId: string, now: Date): Promise<Date | null> {
  const sub = await db
    .selectFrom('subscriptions')
    .select(['status', 'paid_through', 'cancel_at_period_end'])
    .where('retailer_id', '=', retailerId)
    .executeTakeFirst();
  if (!sub) return null;
  return coverageEndedAt({
    status: sub.status as SubscriptionStatus,
    paidThrough: sub.paid_through,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    now,
  });
}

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

/**
 * Reward complaints (business flow: Refused reward and support; owner decision 51, D9 to D13;
 * docs/decisions/0021, section 6). Text only. Every command locks the reward first, then the complaint
 * (the collection's order), and derives ownership from the clock inside its transaction.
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
  async #claim(
    trx: Trx,
    principal: Principal,
    command: CheckoutCommand,
    key: string,
    request: unknown,
    now: Date,
  ) {
    const claimed = await claimOperation(trx, {
      actorUserId: principal.userId,
      command,
      key,
      request,
      record: {},
      now,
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
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const replay = await this.#claim(trx, principal, 'complaints.file', key, { rewardId, ...body }, now);
      const reward = await readReward(trx, rewardId, true);
      if (!reward || reward.customer_id !== principal.userId)
        throw new ApiError(HttpStatus.NOT_FOUND, 'reward_not_found', 'No such reward');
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

  async mine(principal: Principal) {
    const now = this.clock.now();
    const rows = await this.db
      .selectFrom('reward_complaints')
      .selectAll()
      .where('customer_id', '=', principal.userId)
      .orderBy('filed_at', 'desc')
      .orderBy('id', 'desc')
      .limit(50)
      .execute();
    const complaints = [];
    for (const row of rows) complaints.push(await this.#customerView(this.db, row, now));
    return { complaints };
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
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      await this.#claim(trx, principal, 'complaints.escalate', key, { complaintId }, now);
      const { complaint } = await this.#lock(trx, complaintId);
      if (complaint.customer_id !== principal.userId) throw notFound();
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

  async #actions(db: Db, complaintId: string, audience: 'customer' | 'manager' | 'support') {
    const rows = await db
      .selectFrom('complaint_actions')
      .select(['id', 'kind', 'actor_role', 'visible_to_customer', 'message', 'created_at'])
      .where('complaint_id', '=', complaintId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    return rows
      .filter((row) =>
        audience === 'support'
          ? true
          : audience === 'customer'
            ? row.visible_to_customer
            : row.actor_role !== 'support' || row.visible_to_customer,
      )
      .map((row) => ({
        kind: row.kind,
        by: row.actor_role,
        message: row.message,
        at: row.created_at.toISOString(),
      }));
  }

  #outcome(complaint: Complaint) {
    if (complaint.status === 'upheld') return 'upheld';
    if (complaint.status === 'rejected') return 'rejected';
    if (complaint.status === 'closed')
      return complaint.decided_by_role === 'system' ? 'collected' : 'rejected_final';
    return null;
  }

  async #base(db: Db, complaint: Complaint, now: Date) {
    const coverage = await retailerCoverageEnd(db, complaint.retailer_id, now);
    const owner = ownerOf(complaint, coverage, now);
    const reward = (await readReward(db, complaint.reward_id)) as RewardRow;
    const shop = await db
      .selectFrom('shops')
      .select('name')
      .where('id', '=', complaint.shop_id)
      .executeTakeFirstOrThrow();
    return {
      id: complaint.id,
      reference: complaint.reference,
      status: complaint.status,
      outcome: this.#outcome(complaint),
      handledBy: owner.owner === 'none' ? null : owner.owner,
      escalation:
        owner.owner === 'support'
          ? { cause: owner.cause, dueAt: owner.dueAt.toISOString(), recorded: owner.recorded }
          : null,
      shop: { id: complaint.shop_id, name: shop.name },
      reward: {
        id: reward.id,
        ...rewardView(reward),
        state: stateOf(reward, now),
        deadline: deadlineOf(reward).toISOString(),
      },
      filedAt: complaint.filed_at.toISOString(),
      firstResponseDueAt: complaint.first_response_due_at.toISOString(),
      firstRespondedAt: complaint.first_responded_at?.toISOString() ?? null,
      decidedAt: complaint.decided_at?.toISOString() ?? null,
      decisionReason: complaint.decision_reason,
      serverTime: now.toISOString(),
    };
  }

  async #customerView(db: Db, complaint: Complaint, now: Date) {
    const base = await this.#base(db, complaint, now);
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
      actions: await this.#actions(db, complaint.id, 'customer'),
    };
  }

  // ---- Shop manager ----------------------------------------------------------------------------

  async listForShop(principal: Principal, shopId: string, view: 'open' | 'closed') {
    const access = await this.authz.requireShop(principal, shopId, 'dispute.respond');
    const now = this.clock.now();
    const rows = await this.db
      .selectFrom('reward_complaints')
      .selectAll()
      .where('shop_id', '=', shopId)
      .where('status', view === 'open' ? 'in' : 'not in', ['open', 'rejected'])
      .orderBy('filed_at', 'desc')
      .orderBy('id', 'desc')
      .limit(100)
      .execute();
    const complaints = [];
    for (const row of rows) complaints.push(await this.#base(this.db, row, now));
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'complaint_list',
      retailerId: access.retailer.id,
      shopId,
      count: complaints.length,
    });
    return { complaints };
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
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      await this.authz.requireShop(principal, shopId, 'dispute.respond', trx);
      const replay = await this.#claim(
        trx,
        principal,
        'complaints.respond',
        key,
        { complaintId, ...body },
        now,
      );
      const { complaint } = await this.#lock(trx, complaintId);
      if (complaint.shop_id !== shopId) throw notFound();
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
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      await this.authz.requireShop(principal, shopId, 'dispute.respond', trx);
      const replay = await this.#claim(
        trx,
        principal,
        'complaints.decide',
        key,
        { complaintId, ...body },
        now,
      );
      const { complaint, reward } = await this.#lock(trx, complaintId);
      if (complaint.shop_id !== shopId) throw notFound();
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

  /** Escalated and taken-over complaints, by the clock (a late worker never hides one). */
  async supportQueue(principal: Principal, view: 'open' | 'resolved') {
    await this.platform.require(principal, 'support.complaints.read');
    const now = this.clock.now();
    const rows =
      view === 'open'
        ? await this.db
            .selectFrom('reward_complaints as c')
            .leftJoin('subscriptions as s', 's.retailer_id', 'c.retailer_id')
            .selectAll('c')
            .where('c.status', '=', 'open')
            .where((eb) =>
              eb.or([
                eb('c.escalated_at', 'is not', null),
                eb.and([eb('c.first_responded_at', 'is', null), eb('c.first_response_due_at', '<=', now)]),
                eb('s.status', '=', 'ended'),
                eb.and([eb('s.cancel_at_period_end', '=', true), eb('s.paid_through', '<=', now)]),
              ]),
            )
            .orderBy('c.filed_at')
            .orderBy('c.id')
            .limit(100)
            .execute()
        : await this.db
            .selectFrom('reward_complaints')
            .selectAll()
            .where('escalated_at', 'is not', null)
            .where('status', '<>', 'open')
            .orderBy('decided_at', 'desc')
            .limit(100)
            .execute();
    const complaints = [];
    for (const row of rows) {
      const base = await this.#base(this.db, row, now);
      if (view === 'open' && base.handledBy !== 'support') continue;
      complaints.push(base);
    }
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'support_queue',
      count: complaints.length,
      platform: true,
    });
    return { complaints };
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

  async #supportLock(principal: Principal, trx: Trx, complaintId: string, now: Date) {
    await this.platform.require(principal, 'support.complaints.decide', trx);
    const locked = await this.#lock(trx, complaintId);
    await this.platform.assertIndependent(trx, principal.userId, locked.complaint.retailer_id);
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
    return { ...locked, complaint };
  }

  /** Investigation notes (internal) and pickup coordination notes (shown to the customer). */
  async supportNote(
    principal: Principal,
    complaintId: string,
    key: string,
    body: { kind: 'note' | 'pickup_note'; message: string },
  ) {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const replay = await this.#claim(
        trx,
        principal,
        'complaints.support_note',
        key,
        { complaintId, ...body },
        now,
      );
      if (replay) {
        await this.platform.require(principal, 'support.complaints.decide', trx);
        const { complaint } = await this.#lock(trx, complaintId);
        return this.#supportView(trx, complaint, now, null);
      }
      const { complaint } = await this.#supportLock(principal, trx, complaintId, now);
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
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const replay = await this.#claim(
        trx,
        principal,
        'complaints.support_decide',
        key,
        { complaintId, ...body },
        now,
      );
      if (replay) {
        await this.platform.require(principal, 'support.complaints.decide', trx);
        const { complaint } = await this.#lock(trx, complaintId);
        return this.#supportView(trx, complaint, now, null);
      }
      const { complaint, reward } = await this.#supportLock(principal, trx, complaintId, now);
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
