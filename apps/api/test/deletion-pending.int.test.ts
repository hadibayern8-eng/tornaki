import { Kysely, PostgresDialect } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '@tornaki/db';
import { countCollectable, readReward, stateOf, type RewardRow } from '../src/rewards/reward-model.js';
import { DeletionService } from '../src/privacy/deletion.service.js';
import {
  A,
  CEDAR,
  CEDAR1,
  CUSTOMER_1,
  OWNER_A,
  PHONE_CUSTOMER,
  createRewardsHarness,
} from './support/rewards-harness.js';
import { seedCustomerRewards, seedProgram, seedRewards } from './support/volume.js';

/**
 * Owner decision 75, C4.2-R03: what a deletion request leaves pending is read with the same few statements however
 * many rewards a customer has, and counts exactly what the one-by-one reading counted. Statements are counted,
 * never timed. Synthetic data only.
 */
const t = createRewardsHarness();
const { h, db, c, r } = t;
let statements = 0;
const counted = new Kysely<Database>({
  dialect: new PostgresDialect({ pool: t.pool }),
  log: () => void (statements += 1),
});

beforeAll(() => t.reset());
afterAll(() => db.destroy());

/** The reading before this decision: each reward for itself, by the shared rule. */
async function oneByOne(customerId: string) {
  const rows = await db
    .selectFrom('program_rewards')
    .select('id')
    .where('customer_id', '=', customerId)
    .execute();
  const rewards = await Promise.all(rows.map(({ id }) => readReward(db, id) as Promise<RewardRow>));
  const now = h.clock.now();
  return rewards.filter((reward) => ['available', 'paused'].includes(stateOf(reward, now))).length;
}

it('0, 1, 100 and 500 rewards: the same statements, the right totals, nobody else’s rewards', async () => {
  const at = { retailerId: A.id, brandId: CEDAR, shopId: CEDAR1, ownerId: OWNER_A, now: h.clock.now() };
  const others = await seedProgram(db, { ...at, shopIds: [CEDAR1], name: 'Others' });
  await seedRewards(db, { tag: 5, programId: others, retailerId: A.id, shopIds: [CEDAR1], count: 300 });
  await seedCustomerRewards(db, { ...at, tag: 'other', customerId: PHONE_CUSTOMER, count: 9 });
  const service = new DeletionService(counted, h.clock, c.limiter, r.proofs);
  const me = await t.sessionFor(CUSTOMER_1);
  const seen: [number, number][] = [];
  let have = 0;
  for (const size of [0, 1, 100, 500]) {
    if (size > have)
      await seedCustomerRewards(db, { ...at, tag: `s${size}`, customerId: CUSTOMER_1, count: size - have });
    have = size;
    statements = 0;
    const { pending } = await service.status(me);
    seen.push([size, statements]);
    expect(pending).toEqual({
      pendingRewards: await oneByOne(CUSTOMER_1),
      openComplaints: 0,
      pendingOutageClaims: 0,
    });
  }
  expect(await countCollectable(db, CUSTOMER_1, h.clock.now())).toBe(375);
  // The request, the rewards, the reports, the claims.
  expect(seen).toEqual([0, 1, 100, 500].map((size) => [size, 4]));
  // The customer's own later deadlines end too, to the moment.
  h.clock.advance(7 * 24 * 3_600_000 - 1);
  expect(await countCollectable(db, PHONE_CUSTOMER, h.clock.now())).toBe(await oneByOne(PHONE_CUSTOMER));
  const before = await countCollectable(db, PHONE_CUSTOMER, h.clock.now());
  h.clock.advance(1);
  expect(await countCollectable(db, PHONE_CUSTOMER, h.clock.now())).toBe(before - 2);
});
