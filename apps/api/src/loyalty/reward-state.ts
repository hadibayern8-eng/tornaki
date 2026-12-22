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
 * invalidate its QR. An unconfirmed-handover review stays: it is resolved by its own rules.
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
