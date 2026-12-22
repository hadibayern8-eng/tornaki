import { sql, type Kysely, type Transaction } from 'kysely';
import { insertAuditEvent, type CustomerNoticeKind, type Database } from '@tornaki/db';
import {
  complaintOwner,
  coverageEndedAt,
  rejectionEscalationUntil,
  rewardDeadline,
  upheldPickupDeadline,
  type SubscriptionStatus,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';

type Trx = Transaction<Database>;

/**
 * Phase 05 background work (owner decision 51; docs/decisions/0021, sections 6 and 10). Every sweep is
 * repeatable by any number of workers: candidates come from partial indexes, each is handled in its own
 * short transaction with SKIP LOCKED, the committed state and the clock are checked again, and only
 * then is anything written. The sweeps only record what the clock already decided (escalations,
 * takeovers, lapsed holds) and deliver notices: rights never depend on when they run.
 */
export interface RewardSweepResult {
  escalated: number;
  takenOver: number;
  attemptsEnded: number;
  notices: number;
}

async function escalate(
  trx: Trx,
  now: Date,
  complaint: { id: string; version: number; retailer_id: string; shop_id: string; customer_id: string },
  cause: 'first_response_missed' | 'subscription_expired',
  dueAt: Date,
): Promise<boolean> {
  const updated = await trx
    .updateTable('reward_complaints')
    .set({
      escalated_at: now,
      escalation_cause: cause,
      escalation_due_at: dueAt,
      version: complaint.version + 1,
    })
    .where('id', '=', complaint.id)
    .where('status', '=', 'open')
    .where('escalated_at', 'is', null)
    .returning('id')
    .executeTakeFirst();
  if (!updated) return false;
  await trx
    .insertInto('complaint_actions')
    .values({
      retailer_id: complaint.retailer_id,
      complaint_id: complaint.id,
      kind: cause === 'subscription_expired' ? 'taken_over' : 'escalated',
      actor_role: 'system',
      actor_user_id: null,
      visible_to_customer: true,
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
    details: { complaintId: complaint.id, cause, dueAt: dueAt.toISOString(), by: 'worker' },
  });
  return true;
}

/** Record the escalation of complaints whose first response is overdue (24 elapsed hours, I4). */
export async function escalateOverdueComplaints(
  db: Kysely<Database>,
  clock: Clock,
  limit = 100,
): Promise<number> {
  const now = clock.now();
  const due = await db
    .selectFrom('reward_complaints')
    .select('id')
    .where('status', '=', 'open')
    .where('escalated_at', 'is', null)
    .where('first_responded_at', 'is', null)
    .where('first_response_due_at', '<=', now)
    .orderBy('first_response_due_at')
    .limit(limit)
    .execute();
  let count = 0;
  for (const row of due) {
    const done = await db.transaction().execute(async (trx) => {
      const complaint = await trx
        .selectFrom('reward_complaints')
        .selectAll()
        .where('id', '=', row.id)
        .forUpdate()
        .skipLocked()
        .executeTakeFirst();
      if (!complaint || complaint.status !== 'open' || complaint.escalated_at || complaint.first_responded_at)
        return false;
      // The complaint is locked: decide by the clock now, never by the time this sweep began (P05-06).
      const at = clock.now();
      const owner = complaintOwner({
        escalatedAt: null,
        escalationCause: null,
        escalationDueAt: null,
        firstRespondedAt: complaint.first_responded_at,
        firstResponseDueAt: complaint.first_response_due_at,
        coverageEndedAt: await coverageEnd(trx, complaint.retailer_id, at),
        now: at,
      });
      if (owner.owner !== 'support') return false;
      return escalate(
        trx,
        at,
        complaint,
        owner.cause === 'customer' ? 'first_response_missed' : owner.cause,
        owner.dueAt,
      );
    });
    if (done) count += 1;
  }
  return count;
}

async function coverageEnd(db: Kysely<Database> | Trx, retailerId: string, now: Date): Promise<Date | null> {
  const sub = await db
    .selectFrom('subscriptions')
    .select(['status', 'paid_through', 'cancel_at_period_end'])
    .where('retailer_id', '=', retailerId)
    .executeTakeFirst();
  return sub
    ? coverageEndedAt({
        status: sub.status as SubscriptionStatus,
        paidThrough: sub.paid_through,
        cancelAtPeriodEnd: sub.cancel_at_period_end,
        now,
      })
    : null;
}

/**
 * Platform support takes over open complaints of a retailer whose subscription actually expired (I3),
 * immediately, whatever the manager's 24 hours: recorded at the coverage end.
 */
export async function takeOverExpiredRetailers(
  db: Kysely<Database>,
  clock: Clock,
  limit = 100,
): Promise<number> {
  const now = clock.now();
  const { rows } = await sql<{ id: string }>`
    SELECT c.id FROM reward_complaints c JOIN subscriptions s ON s.retailer_id = c.retailer_id
     WHERE c.status = 'open' AND c.escalated_at IS NULL
       AND (s.status = 'ended' OR (s.cancel_at_period_end AND s.paid_through <= ${now}))
     ORDER BY c.filed_at LIMIT ${limit}`.execute(db);
  let count = 0;
  for (const row of rows) {
    const done = await db.transaction().execute(async (trx) => {
      const complaint = await trx
        .selectFrom('reward_complaints')
        .selectAll()
        .where('id', '=', row.id)
        .forUpdate()
        .skipLocked()
        .executeTakeFirst();
      if (!complaint || complaint.status !== 'open' || complaint.escalated_at) return false;
      const at = clock.now();
      const owner = complaintOwner({
        escalatedAt: null,
        escalationCause: null,
        escalationDueAt: null,
        firstRespondedAt: complaint.first_responded_at,
        firstResponseDueAt: complaint.first_response_due_at,
        coverageEndedAt: await coverageEnd(trx, complaint.retailer_id, at),
        now: at,
      });
      if (owner.owner !== 'support') return false;
      return escalate(
        trx,
        at,
        complaint,
        owner.cause === 'customer' ? 'subscription_expired' : owner.cause,
        owner.dueAt,
      );
    });
    if (done) count += 1;
  }
  return count;
}

/**
 * Tidy collection holds the clock already ended: a lapsed reservation or QR is recorded as expired
 * (every command already treats it so), and an unconfirmed-handover hold ends with its reward's deadline.
 */
export async function tidyCollectionAttempts(
  db: Kysely<Database>,
  clock: Clock,
  limit = 100,
): Promise<number> {
  const now = clock.now();
  const lapsed = await db
    .selectFrom('reward_collection_attempts')
    .select(['id', 'reward_id'])
    .where('status', 'in', ['reserved', 'qr_issued'])
    .where('active_until', '<=', now)
    .orderBy('active_until')
    .limit(limit)
    .execute();
  const reviews = await db
    .selectFrom('reward_collection_attempts as a')
    .innerJoin('program_rewards as r', 'r.id', 'a.reward_id')
    .innerJoin('programs as p', 'p.id', 'r.program_id')
    .select(['a.id', 'a.reward_id'])
    .where('a.status', '=', 'handover_review')
    .where(sql<boolean>`greatest(p.ends_at, coalesce(r.individual_collect_until, p.ends_at)) <= ${now}`)
    .limit(limit)
    .execute();
  let count = 0;
  for (const row of [...lapsed, ...reviews]) {
    const done = await db.transaction().execute(async (trx) => {
      const reward = await trx
        .selectFrom('program_rewards as r')
        .innerJoin('programs as p', 'p.id', 'r.program_id')
        .select(['r.id', 'r.individual_collect_until', 'p.ends_at'])
        .where('r.id', '=', row.reward_id)
        .forUpdate('r')
        .skipLocked()
        .executeTakeFirst();
      if (!reward) return false;
      const attempt = await trx
        .selectFrom('reward_collection_attempts')
        .selectAll()
        .where('id', '=', row.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const now = clock.now();
      if ((attempt.status === 'reserved' || attempt.status === 'qr_issued') && attempt.active_until <= now) {
        await trx
          .updateTable('reward_collection_attempts')
          .set({
            status: 'expired',
            ended_at: now,
            end_reason: attempt.status === 'qr_issued' ? 'qr_expired' : 'reservation_expired',
          })
          .where('id', '=', attempt.id)
          .execute();
      } else if (
        attempt.status === 'handover_review' &&
        rewardDeadline(reward.ends_at, reward.individual_collect_until).getTime() <= now.getTime()
      ) {
        await trx
          .updateTable('reward_collection_attempts')
          .set({ status: 'review_closed', ended_at: now, end_reason: 'reward_expired' })
          .where('id', '=', attempt.id)
          .execute();
        await trx
          .updateTable('reward_cases')
          .set({ status: 'resolved', outcome: 'reward_ended', resolved_at: now })
          .where('attempt_id', '=', attempt.id)
          .where('status', '=', 'open')
          .execute();
      } else return false;
      await trx
        .updateTable('reward_collection_qrs')
        .set({ invalidated_at: now })
        .where('attempt_id', '=', attempt.id)
        .where('consumed_at', 'is', null)
        .where('invalidated_at', 'is', null)
        .execute();
      return true;
    });
    if (done) count += 1;
  }
  return count;
}

const NOTICE_TOPICS: Record<string, CustomerNoticeKind> = {
  'loyalty.return_recorded': 'return_recorded',
  'loyalty.reward_paused': 'reward_paused',
  'loyalty.reward_resumed': 'reward_resumed',
  'loyalty.review_resolved': 'review_resolved',
  'loyalty.handover_reported': 'handover_reported',
  'loyalty.complaint_response': 'complaint_response',
  'loyalty.complaint_escalated': 'complaint_escalated',
  'loyalty.complaint_rejected': 'complaint_rejected',
  'loyalty.complaint_upheld': 'pickup_available',
  'privacy.deletion_received': 'deletion_received',
};

interface NoticePayload {
  customerId?: string;
  rewardId?: string;
  complaintId?: string;
  changeId?: string;
  caseId?: string;
  deletionRequestId?: string;
}

/**
 * Transactional in-app notices for phase 05 events (I7; R14: no promotional content). The notice's commit
 * is the confirmed delivery: an upheld complaint's pickup window (D9) and a rejection's escalation window
 * (D10) run from it, in the program's zone, and are set in the same transaction, never shortened.
 */
export async function deliverPhase05Notices(db: Kysely<Database>, clock: Clock, limit = 50): Promise<number> {
  const now = clock.now();
  const claimed = await db.transaction().execute(async (trx) => {
    const { rows } = await sql<{
      id: string;
      event_id: string;
      topic: string;
      payload: NoticePayload;
      attempts: number;
    }>`
      SELECT id, event_id, topic, payload, attempts FROM outbox
      WHERE published_at IS NULL AND dead_at IS NULL AND topic = ANY(${Object.keys(NOTICE_TOPICS)}::text[])
        AND (next_attempt_at IS NULL OR next_attempt_at <= ${now})
      ORDER BY id LIMIT ${limit} FOR UPDATE SKIP LOCKED`.execute(trx);
    for (const row of rows) {
      await trx
        .updateTable('outbox')
        .set({ next_attempt_at: new Date(now.getTime() + 60_000), attempts: row.attempts + 1 })
        .where('id', '=', row.id)
        .execute();
    }
    return rows;
  });
  let count = 0;
  for (const event of claimed) {
    await db.transaction().execute(async (trx) => {
      const deliveredAt = await deliverOne(trx, clock, event);
      await trx
        .updateTable('outbox')
        .set({ published_at: deliveredAt, last_error: null })
        .where('id', '=', event.id)
        .execute();
    });
    count += 1;
  }
  return count;
}

/**
 * Deliver one event as its notice. The notice's commit is the confirmed delivery, so its time is read
 * after the reward and complaint locks are held (P05-06): a delivery that waited for a lock is dated
 * when it actually happened. Returns that time.
 */
async function deliverOne(
  trx: Trx,
  clock: Clock,
  event: { event_id: string; topic: string; payload: NoticePayload },
): Promise<Date> {
  const kind = NOTICE_TOPICS[event.topic];
  const payload = event.payload;
  if (!kind || !payload.customerId) return clock.now();
  let rewardId = payload.rewardId ?? null;
  let retailerId: string | null = null;
  let complaint: Awaited<ReturnType<typeof lockComplaint>> = null;
  if (payload.complaintId) {
    const head = await trx
      .selectFrom('reward_complaints')
      .select(['reward_id', 'retailer_id'])
      .where('id', '=', payload.complaintId)
      .executeTakeFirst();
    if (!head) return clock.now();
    rewardId = head.reward_id;
    retailerId = head.retailer_id;
  }
  // Lock order: the reward, then the complaint (as every command).
  const reward = rewardId
    ? await trx
        .selectFrom('program_rewards as r')
        .innerJoin('programs as p', 'p.id', 'r.program_id')
        .select([
          'r.id',
          'r.retailer_id',
          'r.status',
          'r.individual_collect_until',
          'p.ends_at',
          'p.time_zone',
        ])
        .where('r.id', '=', rewardId)
        .forUpdate('r')
        .executeTakeFirst()
    : undefined;
  if (payload.complaintId) complaint = await lockComplaint(trx, payload.complaintId);
  const now = clock.now();
  if (!retailerId) {
    retailerId = reward?.retailer_id ?? null;
    if (!retailerId && payload.changeId) {
      const change = await trx
        .selectFrom('purchase_changes')
        .select('retailer_id')
        .where('id', '=', payload.changeId)
        .executeTakeFirst();
      retailerId = change?.retailer_id ?? null;
    }
  }
  if (kind !== 'deletion_received' && !retailerId) return now;
  const notice = await trx
    .insertInto('customer_notices')
    .values({
      customer_id: payload.customerId,
      retailer_id: kind === 'deletion_received' ? null : retailerId,
      kind,
      reward_id: rewardId,
      complaint_id: payload.complaintId ?? null,
      change_id: payload.changeId ?? null,
      case_id: payload.caseId ?? null,
      deletion_request_id: payload.deletionRequestId ?? null,
      outbox_event_id: event.event_id,
      delivered_at: now,
    })
    .onConflict((conflict) => conflict.column('outbox_event_id').doNothing())
    .returning('delivered_at')
    .executeTakeFirst();
  if (!notice || !reward) return now;
  if (
    kind === 'pickup_available' &&
    complaint &&
    complaint.status === 'upheld' &&
    reward.status !== 'collected'
  ) {
    // D9: the later of the existing deadline and seven calendar days from this confirmed notice.
    const until = upheldPickupDeadline({
      noticeAt: notice.delivered_at,
      zone: reward.time_zone,
      individual: reward.individual_collect_until,
    });
    if (!reward.individual_collect_until || until.getTime() > reward.individual_collect_until.getTime()) {
      await trx
        .updateTable('program_rewards')
        .set({ individual_collect_until: until })
        .where('id', '=', reward.id)
        .execute();
    }
    await trx
      .insertInto('complaint_actions')
      .values({
        retailer_id: complaint.retailer_id,
        complaint_id: complaint.id,
        kind: 'pickup_available',
        actor_role: 'system',
        actor_user_id: null,
        visible_to_customer: true,
        created_at: now,
      })
      .execute();
  }
  if (
    kind === 'complaint_rejected' &&
    complaint &&
    complaint.status === 'rejected' &&
    !complaint.escalation_allowed_until
  ) {
    // D10: escalation stays open until the later of notice + 7 calendar days and the reward's deadline.
    await trx
      .updateTable('reward_complaints')
      .set({
        escalation_allowed_until: rejectionEscalationUntil({
          noticeAt: notice.delivered_at,
          zone: reward.time_zone,
          rewardDeadline: rewardDeadline(reward.ends_at, reward.individual_collect_until),
        }),
        version: complaint.version + 1,
      })
      .where('id', '=', complaint.id)
      .execute();
  }
  return now;
}

async function lockComplaint(trx: Trx, complaintId: string) {
  return (
    (await trx
      .selectFrom('reward_complaints')
      .select(['id', 'status', 'version', 'retailer_id', 'escalation_allowed_until'])
      .where('id', '=', complaintId)
      .forUpdate()
      .executeTakeFirst()) ?? null
  );
}

export async function runRewardSweeps(db: Kysely<Database>, clock: Clock): Promise<RewardSweepResult> {
  return {
    escalated: await escalateOverdueComplaints(db, clock),
    takenOver: await takeOverExpiredRetailers(db, clock),
    attemptsEnded: await tidyCollectionAttempts(db, clock),
    notices: await deliverPhase05Notices(db, clock),
  };
}
