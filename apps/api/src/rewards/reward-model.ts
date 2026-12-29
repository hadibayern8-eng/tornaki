import { randomBytes, randomInt } from 'node:crypto';
import type { Kysely, Transaction } from 'kysely';
import { safeInteger, type Database } from '@tornaki/db';
import {
  REWARD_LIMITS,
  SHORT_CODE_ALPHABET,
  rewardDeadline,
  rewardState,
  type RewardState,
} from '@tornaki/domain';
import { collectionTokenShape } from '@tornaki/contracts';

type Db = Kysely<Database> | Transaction<Database>;

/**
 * Shared reward reads and secrets (docs/decisions/0021, sections 5 and 9). A reward row joined with its
 * program: what the customer and the cashier are shown, and its state and deadline from the clock.
 */
export interface RewardRow {
  id: string;
  retailer_id: string;
  program_id: string;
  customer_id: string;
  status: 'earned' | 'paused' | 'collected';
  earned_at: Date;
  individual_collect_until: Date | null;
  collected_at: Date | null;
  collected_shop_id: string | null;
  collected_attempt_id: string | null;
  program_name: string;
  emblem: string;
  ends_at: Date;
  time_zone: string;
  reward_kind: 'item' | 'discount';
  reward_description: string;
  reward_percent: number | null;
  reward_amount_minor: string | null;
  reward_currency: 'USD' | 'LBP' | null;
  threshold: number;
  return_policy: 'honor_until_deadline' | 'pause_until_requalified';
}

const COLUMNS = [
  'r.id',
  'r.retailer_id',
  'r.program_id',
  'r.customer_id',
  'r.status',
  'r.earned_at',
  'r.individual_collect_until',
  'r.collected_at',
  'r.collected_shop_id',
  'r.collected_attempt_id',
  'p.name as program_name',
  'p.emblem',
  'p.ends_at',
  'p.time_zone',
  'p.reward_kind',
  'p.reward_description',
  'p.reward_percent',
  'p.reward_amount_minor',
  'p.reward_currency',
  'p.threshold',
  'p.return_policy',
] as const;

/** The reward and its program; with `lock`, the reward row FOR UPDATE (the collection lock). */
export async function readReward(db: Db, rewardId: string, lock = false): Promise<RewardRow | null> {
  let query = db
    .selectFrom('program_rewards as r')
    .innerJoin('programs as p', 'p.id', 'r.program_id')
    .select(COLUMNS)
    .where('r.id', '=', rewardId);
  if (lock) query = query.forUpdate('r');
  return ((await query.executeTakeFirst()) as RewardRow | undefined) ?? null;
}

export function deadlineOf(reward: Pick<RewardRow, 'ends_at' | 'individual_collect_until'>): Date {
  return rewardDeadline(reward.ends_at, reward.individual_collect_until);
}

export function stateOf(
  reward: Pick<RewardRow, 'status' | 'ends_at' | 'individual_collect_until'>,
  now: Date,
): RewardState {
  return rewardState({ status: reward.status, deadline: deadlineOf(reward), now });
}

/**
 * How many rewards of a customer can still be collected: available, or paused until the program is completed
 * again. Read at once, however many there are (owner decision 75, C4.2-R03); the rule is `stateOf`, as everywhere.
 */
export async function countCollectable(db: Db, customerId: string, now: Date): Promise<number> {
  const rewards = await db
    .selectFrom('program_rewards as r')
    .innerJoin('programs as p', 'p.id', 'r.program_id')
    .select(['r.status', 'r.individual_collect_until', 'p.ends_at'])
    .where('r.customer_id', '=', customerId)
    .where('r.status', '<>', 'collected')
    .execute();
  return rewards.filter((reward) => stateOf(reward, now) !== 'expired').length;
}

/** The reward to hand over, as the cashier and the customer read it: no identity, no balance. */
export function rewardView(reward: RewardRow) {
  return {
    programName: reward.program_name,
    emblem: reward.emblem,
    kind: reward.reward_kind,
    description: reward.reward_description,
    percent: reward.reward_percent,
    amountMinor: reward.reward_amount_minor === null ? null : safeInteger(reward.reward_amount_minor),
    currency: reward.reward_currency,
  };
}

/** A customer's short code: six characters from the unambiguous alphabet, from the secure source. */
export function newShortCode(): string {
  let code = '';
  for (let index = 0; index < REWARD_LIMITS.codeLength; index += 1)
    code += SHORT_CODE_ALPHABET[randomInt(SHORT_CODE_ALPHABET.length)];
  return code;
}

/** The collection QR's bearer token: 32 random bytes, stored only as its SHA-256 digest. */
export function newCollectionToken(): string {
  return `tc_${randomBytes(32).toString('base64url')}`;
}

export const isCollectionToken = (value: string) => collectionTokenShape.test(value);

/** The link the customer's phone camera opens; the token stays in the fragment, which no server sees. */
export function collectionUrl(webBase: string, token: string): string {
  return `${webBase.replace(/\/$/, '')}/r/#t=${token}`;
}

/** Digest context of short codes: never verifies a phone or email code, and the reverse. */
export const REWARD_CODE_CONTEXT = 'tornaki/reward-code/v1';
