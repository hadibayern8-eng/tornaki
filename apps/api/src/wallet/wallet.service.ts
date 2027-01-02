import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import { safeInteger, type Database } from '@tornaki/db';
import { loadEffectiveEntitlement } from '@tornaki/billing';
import type { PageQuery, WalletQuery } from '@tornaki/contracts';
import { rewardDeadline } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import type { Principal } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { ApiError, invalidRequest } from '../errors.js';
import { earningOf } from '../loyalty/program-rows.js';
import { cursorAnchor, listCursor, pageOf } from '../pagination.js';
import { auditStaffRead } from '../privacy/staff-read.js';
import { deadlineOf, rewardView, stateOf, type RewardRow } from '../rewards/reward-model.js';
import { purchaseRecord, purchaseState, type RecordKind } from './purchase-record.js';

/** One wallet row: a program's progress, and its reward with its open review and latest complaint. */
interface WalletRow {
  program_id: string;
  program_name: string;
  emblem: string;
  threshold: number;
  ends_at: Date;
  time_zone: string;
  return_policy: RewardRow['return_policy'];
  reward_kind: RewardRow['reward_kind'];
  reward_description: string;
  reward_percent: number | null;
  reward_amount_minor: string | null;
  reward_currency: RewardRow['reward_currency'];
  reward_id: string | null;
  retailer_id: string | null;
  customer_id: string | null;
  reward_status: RewardRow['status'] | null;
  earned_at: Date | null;
  individual_collect_until: Date | null;
  collected_at: Date | null;
  collected_shop_id: string | null;
  collected_attempt_id: string | null;
  review_id: string | null;
  review_opened_at: Date | null;
  review_shop: string | null;
  complaint_id: string | null;
  complaint_status: string | null;
  complaint_reference: string | null;
}

function rewardRowOf(row: WalletRow): RewardRow {
  return {
    id: row.reward_id as string,
    retailer_id: row.retailer_id as string,
    program_id: row.program_id,
    customer_id: row.customer_id as string,
    status: row.reward_status as RewardRow['status'],
    earned_at: row.earned_at as Date,
    individual_collect_until: row.individual_collect_until,
    collected_at: row.collected_at,
    collected_shop_id: row.collected_shop_id,
    collected_attempt_id: row.collected_attempt_id,
    program_name: row.program_name,
    emblem: row.emblem,
    ends_at: row.ends_at,
    time_zone: row.time_zone,
    reward_kind: row.reward_kind,
    reward_description: row.reward_description,
    reward_percent: row.reward_percent,
    reward_amount_minor: row.reward_amount_minor,
    reward_currency: row.reward_currency,
    threshold: row.threshold,
    return_policy: row.return_policy,
  };
}

/**
 * A reward as the wallet, the reward record and the clients read it. `deadline` is the effective
 * deadline; `extendedUntil` is set only when an individual deadline really extends it beyond the
 * program's end (P05-10). `handover` names the exceptional review waiting for the customer's answer, so
 * the answer is bound to it (P05-07).
 */
function summaryOf(row: WalletRow, now: Date) {
  const reward = rewardRowOf(row);
  const deadline = deadlineOf(reward);
  return {
    id: reward.id,
    programId: reward.program_id,
    ...rewardView(reward),
    state: stateOf(reward, now),
    earnedAt: reward.earned_at.toISOString(),
    deadline: deadline.toISOString(),
    individualDeadline: reward.individual_collect_until?.toISOString() ?? null,
    extendedUntil: deadline.getTime() > reward.ends_at.getTime() ? deadline.toISOString() : null,
    timeZone: reward.time_zone,
    collectedAt: reward.collected_at?.toISOString() ?? null,
    handoverPending: row.review_id !== null,
    handover:
      row.review_id !== null
        ? {
            reviewId: row.review_id,
            reportedAt: (row.review_opened_at as Date).toISOString(),
            shop: row.review_shop,
          }
        : null,
    complaint: row.complaint_id
      ? {
          id: row.complaint_id,
          status: row.complaint_status as string,
          reference: row.complaint_reference as string,
        }
      : null,
  };
}

type ProgramFacts = Parameters<typeof earningOf>[0] & {
  program_id: string;
  program_name: string;
  brand: string;
  emblem: string;
  balance: string;
  completed_at: Date | null;
  ends_at: Date;
  time_zone: string;
  return_policy: RewardRow['return_policy'];
  reward_description: string;
};

/** A program with the customer's progress, as the wallet and the program's own page show it. */
function progressOf(row: ProgramFacts, now: Date) {
  return {
    id: row.program_id,
    name: row.program_name,
    brand: row.brand,
    emblem: row.emblem,
    mechanic: row.mechanic,
    /** The published earning rule; it never changes after publication (owner decision 66, D4). */
    earning: earningOf(row),
    balance: safeInteger(row.balance),
    threshold: row.threshold,
    // An ended program keeps its final progress (8/10) and badge.
    status: now.getTime() >= row.ends_at.getTime() ? ('ended' as const) : ('active' as const),
    completed: row.completed_at !== null,
    completedAt: row.completed_at?.toISOString() ?? null,
    endsAt: row.ends_at.toISOString(),
    timeZone: row.time_zone,
    returnPolicy: row.return_policy,
    reward: row.reward_description,
  };
}

/** How many participating shops come with a program; the rest are read page by page. */
const FIRST_SHOPS = 20;

/** The kinds of purchase change a history shows under their own name. */
const CHANGE_KINDS = new Set(['return', 'correction', 'return_correction']);

/**
 * The order of the customer's history among records of one instant and one ID (owner decision 82, R08): an ID
 * is only unique within its own kind. The first of the row's sources wins; the cursor is unchanged.
 */
const SOURCES = ['purchase', 'outage_purchase', 'change', 'reward_earned', 'reward_collected', 'complaint'];
const sourceOf = (kind: string) => SOURCES.indexOf(CHANGE_KINDS.has(kind) ? 'change' : kind);

/**
 * How much of a purchase the return `pc` took back, for the history and the notices alike: all of it as the shop
 * recorded it, or a part when some of it still counts. Null when only the counted part is known to be gone: the
 * shop may have kept something that never counted. Null for anything that is not a return.
 */
const RETURN_EXTENT = sql<
  boolean | null
>`CASE WHEN pc.kind <> 'return' THEN NULL WHEN pc.full_return THEN true
  WHEN (SELECT true FROM purchase_change_lines l WHERE l.change_id = pc.id
         AND l.outcome <> 'program_ended' AND l.quantity_after > 0 LIMIT 1) THEN false END`;

/** One merged history row: its kind, ID and time are the keyset (owner decision 53, P05-14). */
interface HistoryRow {
  kind: string;
  id: string;
  at: Date;
  detail: string | null;
  reference: string | null;
}

/** A row of the customer's history with what it opens (owner decision 82, D07). */
interface CustomerHistoryRow extends HistoryRow {
  shop: string | null;
  label: string | null;
  status: string | null;
  purchased_at: Date | null;
  purchase_kind: RecordKind | null;
  purchase_id: string | null;
  reward_id: string | null;
  full_return: boolean | null;
  time_zone: string;
}

/**
 * The keyset condition after `anchor` for one source: rows strictly older in (time, id), the anchor's
 * time given back exactly as stored. On a first page, no condition. `orSame` keeps a record with the anchor's
 * own time and ID, for a source that follows the anchor's (`SOURCES`).
 */
function keysetAfter(anchor: { at: string; id: string } | null) {
  return (at: ReturnType<typeof sql.ref>, key: ReturnType<typeof sql.ref>, orSame = false) =>
    anchor
      ? sql`AND (${at}, ${key}) ${sql.raw(orSame ? '<=' : '<')} (${anchor.at}::timestamptz, ${anchor.id}::uuid)`
      : sql``;
}

/** `<list>-<kind>.<id>` of the last row shown, when another row follows. */
function nextHistoryCursor(list: string, rows: HistoryRow[], limit: number): string | null {
  const last = rows.length > limit ? rows[limit - 1] : undefined;
  return last ? listCursor(`${list}-${last.kind}`, last.id) : null;
}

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

  /**
   * The customer's programs with progress, each with its reward if one was earned, one page at a time
   * (owner decision 52, P05-12): newest program first by (created_at, id), both immutable, so every
   * program and reward is reached by following `nextCursor`. A page is one query whatever its size: the
   * reward, its open handover review and its latest complaint are joined, never read per reward.
   *
   * `view` (owner decision 66, D4) keeps the past programs out of the current ones: past is a collected
   * reward, or a program that ended with no reward left to collect by its effective deadline and no handover
   * question waiting for the customer. Each view has
   * its own cursor; a program that changes view meanwhile still continues the list it was shown in.
   */
  async wallet(principal: Principal, page: WalletQuery) {
    const now = this.clock.now();
    const list = page.view ? `wallet-${page.view}` : 'wallet';
    const past = sql<boolean>`(r.status is not distinct from 'collected' or (p.ends_at <= ${now} and hc.id is null
      and (r.individual_collect_until is null or r.individual_collect_until <= ${now})))`;
    const anchor = cursorAnchor(page.cursor, list);
    if (
      anchor &&
      !(await this.db
        .selectFrom('program_progress')
        .select('program_id')
        .where('customer_id', '=', principal.userId)
        .where('program_id', '=', anchor)
        .executeTakeFirst())
    )
      throw invalidRequest('Unknown cursor');
    const rows = await this.#walletRows(principal.userId)
      .$if(anchor !== undefined, (qb) =>
        qb.where(
          sql<boolean>`(p.created_at, p.id) < (select k.created_at, k.id from programs k where k.id = ${anchor})`,
        ),
      )
      .$if(page.view === 'past', (qb) => qb.where(past))
      .$if(page.view === 'current', (qb) => qb.where(sql<boolean>`not ${past}`))
      .orderBy('p.created_at', 'desc')
      .orderBy('p.id', 'desc')
      .limit(page.limit + 1)
      .execute();
    const { rows: shown, nextCursor } = pageOf(
      rows.map((row) => ({ ...row, id: row.program_id })),
      page,
      list,
    );
    return {
      programs: shown.map((row) => progressOf(row, now)),
      rewards: shown.flatMap((row) => (row.reward_id ? [summaryOf(row, now)] : [])),
      nextCursor,
      serverTime: now.toISOString(),
    };
  }

  /** The wallet's read model: progress, program, brand, reward, open handover review, latest complaint. */
  #walletRows(customerId: string) {
    return this.db
      .selectFrom('program_progress as g')
      .innerJoin('programs as p', 'p.id', 'g.program_id')
      .innerJoin('brands as b', 'b.id', 'p.brand_id')
      .leftJoin('program_rewards as r', (join) =>
        join.onRef('r.program_id', '=', 'g.program_id').onRef('r.customer_id', '=', 'g.customer_id'),
      )
      .leftJoin('reward_collection_attempts as a', (join) =>
        join.onRef('a.reward_id', '=', 'r.id').on('a.status', '=', 'handover_review'),
      )
      .leftJoin('reward_cases as hc', (join) =>
        join.onRef('hc.attempt_id', '=', 'a.id').on('hc.status', '=', 'open'),
      )
      .leftJoin('shops as hs', 'hs.id', 'a.shop_id')
      .leftJoinLateral(
        (eb) =>
          eb
            .selectFrom('reward_complaints as c')
            .select([
              'c.id as complaint_id',
              'c.status as complaint_status',
              'c.reference as complaint_reference',
            ])
            .whereRef('c.reward_id', '=', 'r.id')
            .orderBy('c.filed_at', 'desc')
            .orderBy('c.id', 'desc')
            .limit(1)
            .as('lc'),
        (join) => join.onTrue(),
      )
      .select([
        'g.program_id',
        'g.balance',
        'g.completed_at',
        'p.name as program_name',
        'p.emblem',
        'p.mechanic',
        'p.threshold',
        'p.stamps_per_item',
        'p.qualifying_item',
        'p.min_spend_minor',
        'p.spend_currency',
        'p.unit_minor',
        'p.points_per_unit',
        'p.ends_at',
        'p.time_zone',
        'p.return_policy',
        'p.reward_kind',
        'p.reward_description',
        'p.reward_percent',
        'p.reward_amount_minor',
        'p.reward_currency',
        'b.name as brand',
        'r.id as reward_id',
        'r.retailer_id',
        'r.customer_id',
        'r.status as reward_status',
        'r.earned_at',
        'r.individual_collect_until',
        'r.collected_at',
        'r.collected_shop_id',
        'r.collected_attempt_id',
        'hc.id as review_id',
        'hc.opened_at as review_opened_at',
        'hs.name as review_shop',
        'lc.complaint_id',
        'lc.complaint_status',
        'lc.complaint_reference',
      ])
      .where('g.customer_id', '=', customerId);
  }

  /**
   * One program of the customer's wallet (owner decision 66, D4): the wallet's own facts, the published
   * terms and the first participating shops. Only a customer with progress in the program can read it; for
   * anyone else it does not exist. A fixed number of queries, whatever the number of shops.
   *
   * - `extendedFrom`: the end first published, when the program was extended since;
   * - `earningOpen`: whether a new purchase can earn now. Its reason (a subscription in arrears is the
   *   retailer's own matter) is never told; purchases already made and rewards already earned are judged
   *   separately, by their own rules.
   */
  async program(principal: Principal, programId: string) {
    const now = this.clock.now();
    const row = await this.#walletRows(principal.userId)
      .select([
        'p.retailer_id as program_retailer_id',
        'p.description',
        'p.sharing',
        'p.starts_at',
        sql<Date | null>`(select v.ends_at from program_versions v where v.program_id = p.id and v.version = 1)`.as(
          'first_ends_at',
        ),
        sql<string>`(select count(*) from program_shops ps where ps.program_id = p.id)`.as('shop_count'),
      ])
      .where('g.program_id', '=', programId)
      .executeTakeFirst();
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'program_not_found', 'No such program');
    const shops = await this.#shopsPage(programId, { limit: FIRST_SHOPS });
    const running = now >= row.starts_at && now < row.ends_at;
    const earningOpen =
      running &&
      (await loadEffectiveEntitlement(this.db, row.program_retailer_id, now)).entitlements.benefitsActive;
    return {
      program: progressOf(row, now),
      reward: row.reward_id ? summaryOf(row, now) : null,
      description: row.description,
      rewardTerms: {
        kind: row.reward_kind,
        description: row.reward_description,
        percent: row.reward_percent,
        amountMinor: row.reward_amount_minor === null ? null : safeInteger(row.reward_amount_minor),
        currency: row.reward_currency,
      },
      sharing: row.sharing,
      startsAt: row.starts_at.toISOString(),
      extendedFrom:
        row.first_ends_at && row.first_ends_at < row.ends_at ? row.first_ends_at.toISOString() : null,
      earningOpen,
      shopCount: Number(row.shop_count),
      ...shops,
      serverTime: now.toISOString(),
    };
  }

  /** The participating shops of a program in the customer's wallet, by name, one page at a time. */
  async programShops(principal: Principal, programId: string, page: PageQuery) {
    const own = await this.db
      .selectFrom('program_progress')
      .select('program_id')
      .where('customer_id', '=', principal.userId)
      .where('program_id', '=', programId)
      .executeTakeFirst();
    if (!own) throw new ApiError(HttpStatus.NOT_FOUND, 'program_not_found', 'No such program');
    return this.#shopsPage(programId, page);
  }

  async #shopsPage(programId: string, page: PageQuery) {
    const own = this.db
      .selectFrom('program_shops as ps')
      .innerJoin('shops as s', 's.id', 'ps.shop_id')
      .select(['s.id', 's.name'])
      .where('ps.program_id', '=', programId);
    const anchor = cursorAnchor(page.cursor, 'program-shops');
    if (anchor && !(await own.where('s.id', '=', anchor).executeTakeFirst()))
      throw invalidRequest('Unknown cursor');
    const rows = await own
      .$if(anchor !== undefined, (qb) =>
        qb.where(sql<boolean>`(s.name, s.id) > (select k.name, k.id from shops k where k.id = ${anchor})`),
      )
      .orderBy('s.name')
      .orderBy('s.id')
      .limit(page.limit + 1)
      .execute();
    const { rows: shops, nextCursor } = pageOf(rows, page, 'program-shops');
    return { shops, nextCursor };
  }

  /** One reward's record: state, deadline, where it can be collected, and its review outcomes. */
  async reward(principal: Principal, rewardId: string) {
    const now = this.clock.now();
    const row = await this.#walletRows(principal.userId).where('r.id', '=', rewardId).executeTakeFirst();
    const reward = row?.reward_id ? rewardRowOf(row) : null;
    if (!row || !reward || reward.customer_id !== principal.userId)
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
    const { brand, balance, threshold, earning, returnPolicy } = progressOf(row, now);
    return {
      ...summaryOf(row, now),
      // The progress now and the published rule, from the same row (owner decision 68, D4).
      brand,
      balance,
      threshold,
      earning,
      returnPolicy,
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
   * collected, complaints (owner decision 53, P05-14). Keyset by (time, id) over all sources: each source
   * reads `limit + 1` rows in that same order, so the merged page always knows whether another follows,
   * even when every record comes from one source. The cursor names the last record's kind and ID; its
   * exact stored time is read again here (microseconds, never rounded by a client), within this
   * customer's records only (P05-18). Each branch uses a customer index. Records of one instant and one ID
   * under different kinds follow each other in the order of `SOURCES` (owner decision 82, R08).
   */
  async history(principal: Principal, page: PageQuery) {
    const user = principal.userId;
    const anchor = await this.#anchor('history', page.cursor, (kind, id) => {
      switch (kind) {
        case 'purchase':
          return sql`SELECT created_at AS at FROM claims WHERE sale_id = ${id} AND customer_id = ${user}`;
        case 'outage_purchase':
          return sql`SELECT decided_at AS at FROM outage_claims
                      WHERE id = ${id} AND customer_id = ${user} AND decided_at IS NOT NULL`;
        case 'reward_earned':
          return sql`SELECT earned_at AS at FROM program_rewards WHERE id = ${id} AND customer_id = ${user}`;
        case 'reward_collected':
          return sql`SELECT collected_at AS at FROM program_rewards
                      WHERE collected_attempt_id = ${id} AND customer_id = ${user} AND collected_at IS NOT NULL`;
        case 'complaint':
          return sql`SELECT filed_at AS at FROM reward_complaints WHERE id = ${id} AND customer_id = ${user}`;
        default:
          return CHANGE_KINDS.has(kind)
            ? sql`SELECT recorded_at AS at FROM purchase_changes
                   WHERE id = ${id} AND customer_id = ${user} AND kind = ${kind}`
            : null;
      }
    });
    const older = keysetAfter(anchor);
    const anchorSource = page.cursor
      ? sourceOf(page.cursor.slice('history-'.length).split('.')[0] ?? '')
      : -1;
    const after = (source: (typeof SOURCES)[number], at: string, id: string) =>
      older(sql.ref(at), sql.ref(id), sourceOf(source) > anchorSource);
    const take = page.limit + 1;
    const { rows } = await sql<CustomerHistoryRow>`
      SELECT * FROM (
        (SELECT 0 AS source, 'purchase' AS kind, c.sale_id AS id, c.created_at AS at, sh.name AS shop,
                NULL::text AS label, c.kind AS detail, s.reference, s.status, s.purchased_at,
                'sale' AS purchase_kind, c.sale_id AS purchase_id, NULL::uuid AS reward_id,
                NULL::boolean AS full_return, sh.time_zone
           FROM claims c JOIN sales s ON s.id = c.sale_id JOIN shops sh ON sh.id = s.shop_id
          WHERE c.customer_id = ${user} ${after('purchase', 'c.created_at', 'c.sale_id')}
          ORDER BY c.created_at DESC, c.sale_id DESC LIMIT ${take})
        UNION ALL
        (SELECT 1, 'outage_purchase', o.id, o.decided_at, sh.name, NULL, o.status, o.receipt_reference, NULL,
                o.purchased_at, 'outage_claim', o.id, NULL, NULL, sh.time_zone
           FROM outage_claims o JOIN shops sh ON sh.id = o.shop_id
          WHERE o.customer_id = ${user} AND o.status = 'approved'
                ${after('outage_purchase', 'o.decided_at', 'o.id')}
          ORDER BY o.decided_at DESC, o.id DESC LIMIT ${take})
        UNION ALL
        (SELECT 2, pc.kind, pc.id, pc.recorded_at, sh.name, NULL, pc.reason, s.reference, NULL, NULL,
                pc.purchase_kind, coalesce(pc.sale_id, pc.outage_claim_id), NULL,
                ${RETURN_EXTENT}, sh.time_zone
           FROM purchase_changes pc JOIN shops sh ON sh.id = pc.shop_id LEFT JOIN sales s ON s.id = pc.sale_id
          WHERE pc.customer_id = ${user} ${after('change', 'pc.recorded_at', 'pc.id')}
          ORDER BY pc.recorded_at DESC, pc.id DESC LIMIT ${take})
        UNION ALL
        (SELECT 3, 'reward_earned', r.id, r.earned_at, NULL, p.name, p.reward_description, NULL, NULL, NULL,
                NULL, NULL, r.id, NULL, p.time_zone
           FROM program_rewards r JOIN programs p ON p.id = r.program_id
          WHERE r.customer_id = ${user} ${after('reward_earned', 'r.earned_at', 'r.id')}
          ORDER BY r.earned_at DESC, r.id DESC LIMIT ${take})
        UNION ALL
        (SELECT 4, 'reward_collected', r.collected_attempt_id, r.collected_at, sh.name, p.name,
                p.reward_description, NULL, NULL, NULL, NULL, NULL, r.id, NULL, sh.time_zone
           FROM program_rewards r JOIN programs p ON p.id = r.program_id JOIN shops sh ON sh.id = r.collected_shop_id
          WHERE r.customer_id = ${user} AND r.status = 'collected'
                ${after('reward_collected', 'r.collected_at', 'r.collected_attempt_id')}
          ORDER BY r.collected_at DESC, r.collected_attempt_id DESC LIMIT ${take})
        UNION ALL
        (SELECT 5, 'complaint', c.id, c.filed_at, sh.name, p.name, c.status, c.reference, NULL, NULL,
                NULL, NULL, NULL, NULL, sh.time_zone
           FROM reward_complaints c JOIN shops sh ON sh.id = c.shop_id JOIN programs p ON p.id = c.program_id
          WHERE c.customer_id = ${user} ${after('complaint', 'c.filed_at', 'c.id')}
          ORDER BY c.filed_at DESC, c.id DESC LIMIT ${take})
      ) AS events
      ORDER BY at DESC, id DESC, source
      LIMIT ${take}`.execute(this.db);
    const items = rows.slice(0, page.limit);
    return {
      items: items.map((row) => ({
        kind: row.kind,
        id: row.id,
        at: row.at.toISOString(),
        shop: row.shop,
        program: row.label,
        detail: row.detail,
        reference: row.reference,
        // Owner decision 82 (D01, D02, D04 and R07): where the purchase stands, what the row opens, the time
        // zone its times belong to, and when the purchase was made.
        state: row.purchased_at === null ? null : purchaseState(row.status),
        purchase:
          row.purchase_kind && row.purchase_id ? { kind: row.purchase_kind, id: row.purchase_id } : null,
        rewardId: row.reward_id,
        timeZone: row.time_zone,
        purchasedAt: row.purchased_at?.toISOString() ?? null,
        fullReturn: row.full_return,
      })),
      nextCursor: nextHistoryCursor('history', rows, page.limit),
    };
  }

  /** One purchase of the customer's history with its changes and original terms (owner decision 82, D07). */
  purchaseRecord(principal: Principal, kind: RecordKind, id: string) {
    return purchaseRecord(this.db, principal.userId, kind, id, this.clock.now());
  }

  /**
   * The anchor of a history cursor (`<list>-<kind>.<id>`): the exact stored time of that record, looked up
   * within the reader's own records by `lookup`. Unknown kinds, other lists and anchors outside the
   * reader's scope are refused. Only the record's time is read, never its status (P05-18).
   */
  async #anchor(
    list: string,
    cursor: string | undefined,
    lookup: (kind: string, id: string) => ReturnType<typeof sql> | null,
  ): Promise<{ at: string; id: string } | null> {
    if (cursor === undefined) return null;
    const dot = cursor.lastIndexOf('.');
    const head = dot < 0 ? '' : cursor.slice(0, dot);
    const kind = head.startsWith(`${list}-`) ? head.slice(list.length + 1) : '';
    const query = kind ? lookup(kind, cursorAnchor(cursor, head) as string) : null;
    if (!query) throw invalidRequest('Unknown cursor');
    // The time as PostgreSQL stores it, with its microseconds: a JavaScript date would round them.
    const { rows } = await sql<{ at: string }>`SELECT at::text AS at FROM (${query}) AS anchor`.execute(
      this.db,
    );
    const at = rows[0]?.at;
    if (!at) throw invalidRequest('Unknown cursor');
    return { at, id: cursorAnchor(cursor, head) as string };
  }

  /**
   * One page of the customer's transactional notices, newest first (I7; owner decision 52, P05-08 and
   * P05-10). A pickup notice shows the reward's effective deadline now (the later of the program's end
   * and its individual deadline, the same as the reward, wallet and complaint views), never the seven-day
   * window alone, with the program's zone for display. `extended` says whether that deadline is an
   * individual extension beyond the program's end.
   *
   * A notice about a purchase says which change it was, its shop and that shop's zone (owner decision 84, C7-D03):
   * read from the change it was stored with, so notices from before say it too. `recordedAt` is when the change was
   * made; `deliveredAt`, when its notice was. The change is the same customer's, or nothing of it is said.
   *
   * `arrived` and `seen` (owner decision 87, C8-D08) are read from the same snapshot as the page, so the number never
   * counts a notice that the list could not have shown. New ones are there while `arrived` is greater.
   */
  async notices(principal: Principal, page: PageQuery) {
    return this.db
      .transaction()
      .setIsolationLevel('repeatable read')
      .setAccessMode('read only')
      .execute((trx) => this.#noticesPage(trx, principal, page));
  }

  async #noticesPage(db: Kysely<Database>, principal: Principal, page: PageQuery) {
    const counters = await this.#noticeCounters(db, principal.userId);
    const own = db.selectFrom('customer_notices as n').where('n.customer_id', '=', principal.userId);
    const anchor = cursorAnchor(page.cursor, 'notices');
    if (anchor && !(await own.select('n.id').where('n.id', '=', anchor).executeTakeFirst()))
      throw invalidRequest('Unknown cursor');
    const rows = await own
      .leftJoin('program_rewards as r', 'r.id', 'n.reward_id')
      .leftJoin('programs as p', 'p.id', 'r.program_id')
      .leftJoin('reward_complaints as c', 'c.id', 'n.complaint_id')
      .leftJoin('purchase_changes as pc', (join) =>
        join.onRef('pc.id', '=', 'n.change_id').onRef('pc.customer_id', '=', 'n.customer_id'),
      )
      .leftJoin('shops as sh', 'sh.id', 'pc.shop_id')
      .select([
        'n.id',
        'n.kind',
        'n.delivered_at',
        'n.reward_id',
        'n.complaint_id',
        'p.name as program_name',
        'p.ends_at',
        'p.time_zone as program_zone',
        'c.reference as complaint_reference',
        'r.individual_collect_until',
        'pc.id as change_id',
        'pc.kind as change_kind',
        'pc.recorded_at',
        'pc.purchase_kind',
        sql<string | null>`coalesce(pc.sale_id, pc.outage_claim_id)`.as('purchase_id'),
        RETURN_EXTENT.as('full_return'),
        'sh.name as shop',
        'sh.time_zone as shop_zone',
      ])
      .$if(anchor !== undefined, (qb) =>
        qb.where(
          sql<boolean>`(n.delivered_at, n.id) < (select k.delivered_at, k.id from customer_notices k where k.id = ${anchor})`,
        ),
      )
      .orderBy('n.delivered_at', 'desc')
      .orderBy('n.id', 'desc')
      .limit(page.limit + 1)
      .execute();
    const { rows: shown, nextCursor } = pageOf(rows, page, 'notices');
    return {
      notices: shown.map((row) => {
        const deadline = row.ends_at ? rewardDeadline(row.ends_at, row.individual_collect_until) : null;
        const pickup = row.kind === 'pickup_available' && deadline !== null;
        return {
          id: row.id,
          kind: row.kind,
          deliveredAt: row.delivered_at.toISOString(),
          rewardId: row.reward_id,
          complaintId: row.complaint_id,
          program: row.program_name,
          complaintReference: row.complaint_reference,
          pickupUntil: pickup ? deadline.toISOString() : null,
          extended: pickup && row.ends_at !== null && deadline.getTime() > row.ends_at.getTime(),
          // Of the shop for a purchase, of the program for a reward or a report; an account has neither.
          timeZone: row.shop_zone ?? row.program_zone,
          shop: row.shop,
          change:
            row.change_id && row.change_kind && row.recorded_at && row.purchase_kind && row.purchase_id
              ? {
                  id: row.change_id,
                  kind: row.change_kind,
                  recordedAt: row.recorded_at.toISOString(),
                  fullReturn: row.full_return,
                  purchase: { kind: row.purchase_kind, id: row.purchase_id },
                }
              : null,
        };
      }),
      nextCursor,
      ...counters,
    };
  }

  /** How many notices the account received and was shown; an account without any has no row. */
  async #noticeCounters(db: Kysely<Database>, customerId: string) {
    const row = await db
      .selectFrom('customer_notice_counters')
      .select(['arrived', 'seen'])
      .where('customer_id', '=', customerId)
      .executeTakeFirst();
    return { arrived: safeInteger(row?.arrived ?? 0), seen: safeInteger(row?.seen ?? 0) };
  }

  /**
   * The customer was shown the notices up to `arrived`, the number that came with the list on screen (owner decision
   * 87, C8-D07). Only ever raised: an older or repeated report changes nothing. A number above what arrived was never
   * given out, and is refused.
   */
  async noticesSeen(principal: Principal, arrived: number) {
    await this.db
      .updateTable('customer_notice_counters')
      .set({ seen: arrived })
      .where('customer_id', '=', principal.userId)
      .where('arrived', '>=', sql<string>`${arrived}`)
      .where('seen', '<', sql<string>`${arrived}`)
      .execute();
    const counters = await this.#noticeCounters(this.db, principal.userId);
    if (arrived > counters.arrived) throw invalidRequest('More notices than arrived');
    return counters;
  }

  /**
   * The manager's shop history: this shop's final purchases with their returns, corrections and the
   * rewards collected here, newest first (audited; no customer identity, D12). Complete and keyset like
   * the customer's history (owner decision 53, P05-14 and P05-18); its cursor's anchor must be this shop's.
   */
  async shopHistory(principal: Principal, shopId: string, page: PageQuery) {
    const access = await this.authz.requireShop(principal, shopId, 'sale.return');
    const anchor = await this.#anchor('shop-history', page.cursor, (kind, id) => {
      switch (kind) {
        case 'purchase':
          return sql`SELECT closed_at AS at FROM sales WHERE id = ${id} AND shop_id = ${shopId} AND closed_at IS NOT NULL`;
        case 'outage_purchase':
          return sql`SELECT decided_at AS at FROM outage_claims
                      WHERE id = ${id} AND shop_id = ${shopId} AND decided_at IS NOT NULL`;
        case 'reward_collected':
          return sql`SELECT confirmed_at AS at FROM reward_collection_attempts
                      WHERE id = ${id} AND shop_id = ${shopId} AND confirmed_at IS NOT NULL`;
        default:
          return CHANGE_KINDS.has(kind)
            ? sql`SELECT recorded_at AS at FROM purchase_changes WHERE id = ${id} AND shop_id = ${shopId} AND kind = ${kind}`
            : null;
      }
    });
    const after = keysetAfter(anchor);
    const take = page.limit + 1;
    const { rows } = await sql<
      HistoryRow & {
        changes: string | null;
        purchase_kind: 'sale' | 'outage_claim' | null;
        purchase_id: string | null;
      }
    >`
      SELECT * FROM (
        (SELECT 'purchase' AS kind, s.id, s.closed_at AS at, s.reference, s.receipt_reference AS detail,
                (SELECT count(*) FROM purchase_changes pc WHERE pc.sale_id = s.id)::text AS changes,
                'sale' AS purchase_kind, s.id AS purchase_id
           FROM sales s
          WHERE s.shop_id = ${shopId} AND s.status IN ('claimed', 'settled') ${after(sql.ref('s.closed_at'), sql.ref('s.id'))}
          ORDER BY s.closed_at DESC, s.id DESC LIMIT ${take})
        UNION ALL
        (SELECT 'outage_purchase', o.id, o.decided_at, NULL, o.receipt_reference,
                (SELECT count(*) FROM purchase_changes pc WHERE pc.outage_claim_id = o.id)::text,
                'outage_claim', o.id
           FROM outage_claims o
          WHERE o.shop_id = ${shopId} AND o.status = 'approved' ${after(sql.ref('o.decided_at'), sql.ref('o.id'))}
          ORDER BY o.decided_at DESC, o.id DESC LIMIT ${take})
        UNION ALL
        (SELECT pc.kind, pc.id, pc.recorded_at, s.reference, pc.reason, NULL,
                pc.purchase_kind, coalesce(pc.sale_id, pc.outage_claim_id)
           FROM purchase_changes pc LEFT JOIN sales s ON s.id = pc.sale_id
          WHERE pc.shop_id = ${shopId} ${after(sql.ref('pc.recorded_at'), sql.ref('pc.id'))}
          ORDER BY pc.recorded_at DESC, pc.id DESC LIMIT ${take})
        UNION ALL
        (SELECT 'reward_collected', a.id, a.confirmed_at, NULL, p.reward_description, NULL, NULL, NULL
           FROM reward_collection_attempts a JOIN programs p ON p.id = a.program_id
          WHERE a.shop_id = ${shopId} AND a.status = 'confirmed' ${after(sql.ref('a.confirmed_at'), sql.ref('a.id'))}
          ORDER BY a.confirmed_at DESC, a.id DESC LIMIT ${take})
      ) AS events
      ORDER BY at DESC, id DESC
      LIMIT ${take}`.execute(this.db);
    const items = rows.slice(0, page.limit);
    await auditStaffRead(this.db, this.clock, {
      actorUserId: principal.userId,
      kind: 'shop_history',
      retailerId: access.retailer.id,
      shopId,
      count: items.length,
      recordIds: items.map((row) => row.id),
    });
    return {
      items: items.map((row) => ({
        kind: row.kind,
        id: row.id,
        at: row.at.toISOString(),
        reference: row.reference,
        detail: row.detail,
        changes: row.changes === null ? null : Number(row.changes),
        // The purchase a row belongs to, for its returns screen (decision 52, P05-R02).
        purchase:
          row.purchase_kind && row.purchase_id ? { kind: row.purchase_kind, id: row.purchase_id } : null,
      })),
      nextCursor: nextHistoryCursor('shop-history', rows, page.limit),
    };
  }
}
