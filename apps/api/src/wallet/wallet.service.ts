import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import { safeInteger, type Database } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';
import type { Principal } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { ApiError } from '../errors.js';
import { auditStaffRead } from '../privacy/staff-read.js';
import { deadlineOf, readReward, rewardView, stateOf, type RewardRow } from '../rewards/reward-model.js';

/**
 * Read models for the customer's loyalty records and the manager's shop history (owner decision 51,
 * D14; interpretation I9: no money, balance or stored value; docs/decisions/0021, section 1). Every
 * customer read is scoped to the signed-in user; every staff read is audited.
 */
export class WalletService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
  ) {}

  /** Programs with progress, and rewards by state, grouped for the wallet screen. */
  async wallet(principal: Principal) {
    const now = this.clock.now();
    const programs = await this.db
      .selectFrom('program_progress as g')
      .innerJoin('programs as p', 'p.id', 'g.program_id')
      .innerJoin('brands as b', 'b.id', 'p.brand_id')
      .select([
        'p.id',
        'p.name',
        'p.emblem',
        'p.mechanic',
        'p.threshold',
        'p.ends_at',
        'p.time_zone',
        'p.return_policy',
        'p.reward_description',
        'b.name as brand',
        'g.balance',
        'g.completed_at',
      ])
      .where('g.customer_id', '=', principal.userId)
      .orderBy('p.ends_at', 'desc')
      .orderBy('p.id')
      .execute();
    const rewards = await this.db
      .selectFrom('program_rewards')
      .select('id')
      .where('customer_id', '=', principal.userId)
      .orderBy('earned_at', 'desc')
      .execute();
    const rewardViews = [];
    for (const row of rewards)
      rewardViews.push(await this.#rewardSummary((await readReward(this.db, row.id)) as RewardRow, now));
    return {
      programs: programs.map((program) => ({
        id: program.id,
        name: program.name,
        brand: program.brand,
        emblem: program.emblem,
        mechanic: program.mechanic,
        balance: safeInteger(program.balance),
        threshold: program.threshold,
        // An ended program keeps its final progress (8/10) and badge.
        status: now.getTime() >= program.ends_at.getTime() ? 'ended' : 'active',
        completed: program.completed_at !== null,
        completedAt: program.completed_at?.toISOString() ?? null,
        endsAt: program.ends_at.toISOString(),
        timeZone: program.time_zone,
        returnPolicy: program.return_policy,
        reward: program.reward_description,
      })),
      rewards: rewardViews,
      serverTime: now.toISOString(),
    };
  }

  async #rewardSummary(reward: RewardRow, now: Date) {
    const holder = await this.db
      .selectFrom('reward_collection_attempts')
      .select(['status'])
      .where('reward_id', '=', reward.id)
      .where('status', '=', 'handover_review')
      .executeTakeFirst();
    const complaint = await this.db
      .selectFrom('reward_complaints')
      .select(['id', 'status', 'reference'])
      .where('reward_id', '=', reward.id)
      .orderBy('filed_at', 'desc')
      .executeTakeFirst();
    return {
      id: reward.id,
      programId: reward.program_id,
      ...rewardView(reward),
      state: stateOf(reward, now),
      earnedAt: reward.earned_at.toISOString(),
      deadline: deadlineOf(reward).toISOString(),
      individualDeadline: reward.individual_collect_until?.toISOString() ?? null,
      timeZone: reward.time_zone,
      collectedAt: reward.collected_at?.toISOString() ?? null,
      handoverPending: holder !== undefined,
      complaint: complaint
        ? { id: complaint.id, status: complaint.status, reference: complaint.reference }
        : null,
    };
  }

  /** One reward's record: state, deadline, where it can be collected, and its review outcomes. */
  async reward(principal: Principal, rewardId: string) {
    const now = this.clock.now();
    const reward = await readReward(this.db, rewardId);
    if (!reward || reward.customer_id !== principal.userId)
      throw new ApiError(HttpStatus.NOT_FOUND, 'reward_not_found', 'No such reward');
    const shops = await this.db
      .selectFrom('program_shops as ps')
      .innerJoin('shops as s', 's.id', 'ps.shop_id')
      .select(['s.id', 's.name'])
      .where('ps.program_id', '=', reward.program_id)
      .orderBy('s.name')
      .execute();
    const cases = await this.db
      .selectFrom('reward_cases')
      .select(['id', 'kind', 'status', 'outcome', 'resolution_reason', 'opened_at', 'resolved_at'])
      .where('reward_id', '=', rewardId)
      .orderBy('opened_at')
      .execute();
    const collectedShop = reward.collected_shop_id
      ? await this.db
          .selectFrom('shops')
          .select('name')
          .where('id', '=', reward.collected_shop_id)
          .executeTakeFirst()
      : undefined;
    return {
      ...(await this.#rewardSummary(reward, now)),
      collectedShop: collectedShop?.name ?? null,
      shops,
      // Customers see review outcomes (D6) and handover reports (D7), never staff identities.
      cases: cases.map((row) => ({
        id: row.id,
        kind: row.kind,
        status: row.status,
        outcome: row.outcome,
        reason: row.resolution_reason,
        openedAt: row.opened_at.toISOString(),
        resolvedAt: row.resolved_at?.toISOString() ?? null,
      })),
      serverTime: now.toISOString(),
    };
  }

  /**
   * The customer's history, newest first: purchases, returns and corrections, rewards earned and
   * collected, complaints. Keyset by (time, id); each branch uses a customer index.
   */
  async history(principal: Principal, page: { cursor?: string; limit: number }) {
    const [atMs, afterId] = page.cursor ? page.cursor.split(':') : [null, null];
    const before = atMs ? new Date(Number(atMs)) : null;
    const id = afterId ?? 'ffffffff-ffff-ffff-ffff-ffffffffffff';
    const user = principal.userId;
    const limit = page.limit;
    const keyset = (at: ReturnType<typeof sql.ref>, key: ReturnType<typeof sql.ref>) =>
      before ? sql`AND (${at}, ${key}) < (${before}, ${id}::uuid)` : sql``;
    const { rows } = await sql<{
      kind: string;
      id: string;
      at: Date;
      shop: string | null;
      label: string | null;
      detail: string | null;
      reference: string | null;
      quantity: string | null;
    }>`
      SELECT * FROM (
        (SELECT 'purchase' AS kind, c.sale_id AS id, c.created_at AS at, sh.name AS shop, NULL::text AS label,
                c.kind AS detail, s.reference, NULL::text AS quantity
           FROM claims c JOIN sales s ON s.id = c.sale_id JOIN shops sh ON sh.id = s.shop_id
          WHERE c.customer_id = ${user} ${keyset(sql.ref('c.created_at'), sql.ref('c.sale_id'))}
          ORDER BY c.created_at DESC, c.sale_id DESC LIMIT ${limit})
        UNION ALL
        (SELECT 'outage_purchase', o.id, o.decided_at, sh.name, NULL, o.status, o.receipt_reference, NULL
           FROM outage_claims o JOIN shops sh ON sh.id = o.shop_id
          WHERE o.customer_id = ${user} AND o.status = 'approved' ${keyset(sql.ref('o.decided_at'), sql.ref('o.id'))}
          ORDER BY o.decided_at DESC, o.id DESC LIMIT ${limit})
        UNION ALL
        (SELECT pc.kind, pc.id, pc.recorded_at, sh.name, NULL, pc.reason, s.reference, NULL
           FROM purchase_changes pc JOIN shops sh ON sh.id = pc.shop_id LEFT JOIN sales s ON s.id = pc.sale_id
          WHERE pc.customer_id = ${user} ${keyset(sql.ref('pc.recorded_at'), sql.ref('pc.id'))}
          ORDER BY pc.recorded_at DESC, pc.id DESC LIMIT ${limit})
        UNION ALL
        (SELECT 'reward_earned', r.id, r.earned_at, NULL, p.name, p.reward_description, NULL, NULL
           FROM program_rewards r JOIN programs p ON p.id = r.program_id
          WHERE r.customer_id = ${user} ${keyset(sql.ref('r.earned_at'), sql.ref('r.id'))}
          ORDER BY r.earned_at DESC, r.id DESC LIMIT ${limit})
        UNION ALL
        (SELECT 'reward_collected', r.collected_attempt_id, r.collected_at, sh.name, p.name, p.reward_description, NULL, NULL
           FROM program_rewards r JOIN programs p ON p.id = r.program_id JOIN shops sh ON sh.id = r.collected_shop_id
          WHERE r.customer_id = ${user} AND r.status = 'collected'
                ${keyset(sql.ref('r.collected_at'), sql.ref('r.collected_attempt_id'))}
          ORDER BY r.collected_at DESC LIMIT ${limit})
        UNION ALL
        (SELECT 'complaint', c.id, c.filed_at, sh.name, p.name, c.status, c.reference, NULL
           FROM reward_complaints c JOIN shops sh ON sh.id = c.shop_id JOIN programs p ON p.id = c.program_id
          WHERE c.customer_id = ${user} ${keyset(sql.ref('c.filed_at'), sql.ref('c.id'))}
          ORDER BY c.filed_at DESC, c.id DESC LIMIT ${limit})
      ) AS events
      ORDER BY at DESC, id DESC
      LIMIT ${limit + 1}`.execute(this.db);
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return {
      items: items.map((row) => ({
        kind: row.kind,
        id: row.id,
        at: row.at.toISOString(),
        shop: row.shop,
        program: row.label,
        detail: row.detail,
        reference: row.reference,
      })),
      nextCursor:
        rows.length > limit && last ? `${last.at.getTime().toString().padStart(13, '0')}:${last.id}` : null,
    };
  }

  /** The customer's transactional notices, newest first (I7). */
  async notices(principal: Principal) {
    const rows = await this.db
      .selectFrom('customer_notices as n')
      .leftJoin('program_rewards as r', 'r.id', 'n.reward_id')
      .leftJoin('programs as p', 'p.id', 'r.program_id')
      .leftJoin('reward_complaints as c', 'c.id', 'n.complaint_id')
      .select([
        'n.id',
        'n.kind',
        'n.delivered_at',
        'n.reward_id',
        'n.complaint_id',
        'n.change_id',
        'n.case_id',
        'p.name as program_name',
        'c.reference as complaint_reference',
        'r.individual_collect_until',
      ])
      .where('n.customer_id', '=', principal.userId)
      .orderBy('n.delivered_at', 'desc')
      .orderBy('n.id', 'desc')
      .limit(50)
      .execute();
    return {
      notices: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        deliveredAt: row.delivered_at.toISOString(),
        rewardId: row.reward_id,
        complaintId: row.complaint_id,
        program: row.program_name,
        complaintReference: row.complaint_reference,
        pickupUntil:
          row.kind === 'pickup_available' ? (row.individual_collect_until?.toISOString() ?? null) : null,
      })),
    };
  }

  /**
   * The manager's shop history: this shop's final purchases with their returns, corrections and the
   * rewards collected here, newest first (audited; no customer identity, D12).
   */
  async shopHistory(principal: Principal, shopId: string, page: { cursor?: string; limit: number }) {
    const access = await this.authz.requireShop(principal, shopId, 'sale.return');
    const [atMs, afterId] = page.cursor ? page.cursor.split(':') : [null, null];
    const before = atMs ? new Date(Number(atMs)) : null;
    const id = afterId ?? 'ffffffff-ffff-ffff-ffff-ffffffffffff';
    const keyset = (at: ReturnType<typeof sql.ref>, key: ReturnType<typeof sql.ref>) =>
      before ? sql`AND (${at}, ${key}) < (${before}, ${id}::uuid)` : sql``;
    const limit = page.limit;
    const { rows } = await sql<{
      kind: string;
      id: string;
      at: Date;
      reference: string | null;
      detail: string | null;
      changes: string | null;
    }>`
      SELECT * FROM (
        (SELECT 'purchase' AS kind, s.id, s.closed_at AS at, s.reference, s.receipt_reference AS detail,
                (SELECT count(*) FROM purchase_changes pc WHERE pc.sale_id = s.id)::text AS changes
           FROM sales s
          WHERE s.shop_id = ${shopId} AND s.status IN ('claimed', 'settled') ${keyset(sql.ref('s.closed_at'), sql.ref('s.id'))}
          ORDER BY s.closed_at DESC, s.id DESC LIMIT ${limit})
        UNION ALL
        (SELECT 'outage_purchase', o.id, o.decided_at, NULL, o.receipt_reference,
                (SELECT count(*) FROM purchase_changes pc WHERE pc.outage_claim_id = o.id)::text
           FROM outage_claims o
          WHERE o.shop_id = ${shopId} AND o.status = 'approved' ${keyset(sql.ref('o.decided_at'), sql.ref('o.id'))}
          ORDER BY o.decided_at DESC, o.id DESC LIMIT ${limit})
        UNION ALL
        (SELECT pc.kind, pc.id, pc.recorded_at, s.reference, pc.reason, NULL
           FROM purchase_changes pc LEFT JOIN sales s ON s.id = pc.sale_id
          WHERE pc.shop_id = ${shopId} ${keyset(sql.ref('pc.recorded_at'), sql.ref('pc.id'))}
          ORDER BY pc.recorded_at DESC, pc.id DESC LIMIT ${limit})
        UNION ALL
        (SELECT 'reward_collected', a.id, a.confirmed_at, NULL, p.reward_description, NULL
           FROM reward_collection_attempts a JOIN programs p ON p.id = a.program_id
          WHERE a.shop_id = ${shopId} AND a.status = 'confirmed' ${keyset(sql.ref('a.confirmed_at'), sql.ref('a.id'))}
          ORDER BY a.confirmed_at DESC, a.id DESC LIMIT ${limit})
      ) AS events
      ORDER BY at DESC, id DESC
      LIMIT ${limit + 1}`.execute(this.db);
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'shop_history',
      retailerId: access.retailer.id,
      shopId,
      count: items.length,
    });
    return {
      items: items.map((row) => ({
        kind: row.kind,
        id: row.id,
        at: row.at.toISOString(),
        reference: row.reference,
        detail: row.detail,
        changes: row.changes === null ? null : Number(row.changes),
      })),
      nextCursor:
        rows.length > limit && last ? `${last.at.getTime().toString().padStart(13, '0')}:${last.id}` : null,
    };
  }
}
