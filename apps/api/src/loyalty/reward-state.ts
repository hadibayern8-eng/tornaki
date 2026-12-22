import type { Transaction } from 'kysely';
import { insertAuditEvent, type Database } from '@tornaki/db';
import type { ReturnPolicy } from '@tornaki/domain';

type Trx = Transaction<Database>;

/**
 * Reward state changes caused by balance changes (business flow: Returns and reward eligibility;
 * interpretation I2; docs/decisions/0021, section 3). Called inside the ledger entry's transaction,
 * after the progress row is locked: lock order progress, then reward, then its collection attempts.
 */
export type RewardEffect = 'none' | 'honored' | 'paused' | 'resumed' | 'review_opened';

/** The customer's reward in a program, locked for update; null when none was earned. */
export async function lockReward(trx: Trx, programId: string, customerId: string) {
  return (
    (await trx
      .selectFrom('program_rewards')
      .selectAll()
      .where('program_id', '=', programId)
      .where('customer_id', '=', customerId)
      .forUpdate()
      .executeTakeFirst()) ?? null
  );
}

/**
 * End every attempt that holds this reward for an ordinary handover (a reservation or a live QR) and
 * invalidate its QR. An unconfirmed-handover review is ended by `endHandoverReview`, which records it.
 */
export async function releaseOrdinaryAttempts(
  trx: Trx,
  now: Date,
  rewardId: string,
  reason: 'reward_paused' | 'reward_expired' | 'superseded',
): Promise<number> {
  const ended = await trx
    .updateTable('reward_collection_attempts')
    .set({ status: 'cancelled', ended_at: now, end_reason: reason })
    .where('reward_id', '=', rewardId)
    .where('status', 'in', ['reserved', 'qr_issued'])
    .returning('id')
    .execute();
  if (ended.length > 0) {
    await trx
      .updateTable('reward_collection_qrs')
      .set({ invalidated_at: now })
      .where(
        'attempt_id',
        'in',
        ended.map((row) => row.id),
      )
      .where('consumed_at', 'is', null)
      .where('invalidated_at', 'is', null)
      .execute();
  }
  return ended.length;
}

/**
 * End the exceptional handover review holding this reward, because the reward paused (owner decision 52,
 * P05-05; ADR 0021, section 5). The attempt, the cashier's report, the case and the audit history stay;
 * the hold ends with its reason, the case records the outcome and the customer is told. Nothing is
 * collected. A later requalification makes the reward available again, but never this review: a new
 * collection starts with a new code. The customer keeps every complaint right.
 */
export async function endHandoverReview(
  trx: Trx,
  now: Date,
  rewardId: string,
  reason: 'reward_paused',
): Promise<string | null> {
  const ended = await trx
    .updateTable('reward_collection_attempts')
    .set({ status: 'review_closed', ended_at: now, end_reason: reason })
    .where('reward_id', '=', rewardId)
    .where('status', '=', 'handover_review')
    .returning(['id', 'retailer_id', 'shop_id'])
    .executeTakeFirst();
  if (!ended) return null;
  await trx
    .updateTable('reward_collection_qrs')
    .set({ invalidated_at: now })
    .where('attempt_id', '=', ended.id)
    .where('consumed_at', 'is', null)
    .where('invalidated_at', 'is', null)
    .execute();
  const resolved = await trx
    .updateTable('reward_cases')
    .set({ status: 'resolved', outcome: reason, resolved_at: now })
    .where('attempt_id', '=', ended.id)
    .where('status', '=', 'open')
    .returning(['id', 'customer_id'])
    .executeTakeFirst();
  if (resolved) {
    await trx
      .insertInto('outbox')
      .values({
        topic: 'loyalty.review_resolved',
        payload: JSON.stringify({ caseId: resolved.id, customerId: resolved.customer_id, rewardId }),
      })
      .execute();
  }
  await insertAuditEvent(trx, now, {
    action: 'reward.handover_review_ended',
    subjectUserId: resolved?.customer_id ?? null,
    retailerId: ended.retailer_id,
    shopId: ended.shop_id,
    details: { rewardId, attemptId: ended.id, caseId: resolved?.id ?? null, reason },
  });
  return ended.id;
}

/** Resume a paused reward once the balance is back at the threshold (any later credit). */
export async function resumeReward(
  trx: Trx,
  now: Date,
  programId: string,
  customerId: string,
): Promise<boolean> {
  const resumed = await trx
    .updateTable('program_rewards')
    .set({ status: 'earned', paused_at: null })
    .where('program_id', '=', programId)
    .where('customer_id', '=', customerId)
    .where('status', '=', 'paused')
    .returning(['id', 'retailer_id'])
    .executeTakeFirst();
  if (!resumed) return false;
  await trx
    .insertInto('outbox')
    .values({
      topic: 'loyalty.reward_resumed',
      payload: JSON.stringify({ rewardId: resumed.id, customerId }),
    })
    .execute();
  await insertAuditEvent(trx, now, {
    action: 'reward.resumed',
    subjectUserId: customerId,
    retailerId: resumed.retailer_id,
    details: { rewardId: resumed.id },
  });
  return true;
}

/**
 * The published return policy after a decrease took the balance below the threshold, for a reward
 * that was not collected: honor keeps it collectable until its deadline; pause holds it until the
 * customer qualifies again and releases any ordinary hold on it.
 */
export async function applyReturnPolicy(
  trx: Trx,
  now: Date,
  input: {
    reward: { id: string; status: string; retailer_id: string; customer_id: string };
    policy: ReturnPolicy;
    actorUserId: string;
  },
): Promise<RewardEffect> {
  // Already paused (or collected, which the caller handles): nothing more changes here.
  if (input.reward.status !== 'earned') return 'none';
  if (input.policy === 'honor_until_deadline') return 'honored';
  await trx
    .updateTable('program_rewards')
    .set({ status: 'paused', paused_at: now })
    .where('id', '=', input.reward.id)
    .execute();
  await releaseOrdinaryAttempts(trx, now, input.reward.id, 'reward_paused');
  await endHandoverReview(trx, now, input.reward.id, 'reward_paused');
  await trx
    .insertInto('outbox')
    .values({
      topic: 'loyalty.reward_paused',
      payload: JSON.stringify({ rewardId: input.reward.id, customerId: input.reward.customer_id }),
    })
    .execute();
  await insertAuditEvent(trx, now, {
    action: 'reward.paused',
    actorUserId: input.actorUserId,
    subjectUserId: input.reward.customer_id,
    retailerId: input.reward.retailer_id,
    details: { rewardId: input.reward.id },
  });
  return 'paused';
}
