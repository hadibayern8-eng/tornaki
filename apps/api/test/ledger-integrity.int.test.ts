import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { MAX_EXACT_INTEGER } from '@tornaki/db';
import { zonedToUtc } from '@tornaki/domain';
import {
  adjustProgress,
  currentProgress,
  reconcileProgress,
  recordEarning,
  reverseEntry,
} from '../src/loyalty/ledger.js';
import { resolveProgramVersionAt } from '../src/loyalty/program-versions.js';
import {
  A,
  BEIRUT,
  CEDAR,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  OWNER_A,
  createHarness,
  refusal,
} from './support/programs-harness.js';

/**
 * Phase 03 independent-review corrections for the ledger (docs/decisions/0015), on real
 * PostgreSQL with a controlled clock:
 * - the program version applicable at the purchase instant, and publication boundaries;
 * - historical entitlement at the purchase instant;
 * - original-result recovery and identity binding;
 * - exact numeric capacity;
 * - database guards against alternative SQL paths.
 */
const { h, db, reset, as, paidRetailerA, published, earn } = createHarness();

beforeEach(async () => {
  await reset();
});

afterAll(async () => {
  await db.destroy();
});

const local = (date: string, time: string) => zonedToUtc(date, time, BEIRUT);

describe('the version in force at the purchase instant', () => {
  it('refuses earning before publication the same day; corrections and extensions apply from when they were published', async () => {
    await paidRetailerA();
    // Published June 1 at 10:00 Beirut with June 1 as its start: the window opens at 00:00.
    const program = await published({
      earning: { mechanic: 'stamps', threshold: 50, stampsPerItem: 1, qualifyingItem: 'Cup' },
    });
    expect(
      await refusal(
        earn(
          program.id,
          CUSTOMER_1,
          CEDAR1,
          'before-publication',
          { itemCount: 1 },
          local('2027-06-01', '08:00'),
        ),
      ),
    ).toBe('before_publication');
    expect((await earn(program.id, CUSTOMER_1, CEDAR1, 'after-publication')).programVersion).toBe(1);

    h.clock.set(local('2027-06-05', '12:00'));
    await h.programs.correct(await as('synthetic-owner-a'), A.id, program.id, {
      name: 'Royal card',
      reason: 'Typo',
    } as never);
    expect(
      (await earn(program.id, CUSTOMER_1, CEDAR1, 'june-4', { itemCount: 1 }, local('2027-06-04', '18:00')))
        .programVersion,
    ).toBe(1);
    expect((await earn(program.id, CUSTOMER_1, CEDAR1, 'june-5')).programVersion).toBe(2);

    h.clock.set(local('2027-07-10', '12:00'));
    await h.programs.extend(await as('synthetic-owner-a'), A.id, program.id, '2027-08-31');
    expect(
      (await earn(program.id, CUSTOMER_1, CEDAR1, 'july-9', { itemCount: 1 }, local('2027-07-09', '12:00')))
        .programVersion,
    ).toBe(2);
    h.clock.set(local('2027-07-20', '12:00')); // past the original end, inside the extension
    expect((await earn(program.id, CUSTOMER_1, CEDAR1, 'july-20')).programVersion).toBe(3);

    // Posted after expiry, judged at the original instant.
    h.clock.set(local('2027-09-05', '12:00'));
    expect(
      (
        await earn(
          program.id,
          CUSTOMER_1,
          CEDAR1,
          'last-minute',
          { itemCount: 1 },
          local('2027-08-31', '21:59'),
        )
      ).programVersion,
    ).toBe(3);
    expect(
      await refusal(
        earn(program.id, CUSTOMER_1, CEDAR1, 'after-end', { itemCount: 1 }, local('2027-08-31', '22:00')),
      ),
    ).toBe('program_not_active');
    // Phase 04 resolves the same version for a purchase instant.
    const resolved = await resolveProgramVersionAt(db, program.id, local('2027-06-04', '18:00'));
    expect(resolved).toMatchObject({ ok: true, version: { version: 1, shopIds: [CEDAR1, CEDAR2].sort() } });
  });

  it('a later extension cannot make an instant that was already expired eligible', async () => {
    await paidRetailerA();
    const program = await published(); // ends July 15, 22:00 Beirut
    h.clock.set(local('2027-07-20', '12:00'));
    const expiredInstant = local('2027-07-18', '12:00');
    expect(await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 'gap', { itemCount: 1 }, expiredInstant))).toBe(
      'program_not_active',
    );
    // Even if an extension is written after expiry by another path, the version in force on July
    // 18 was the original one.
    const v1 = await db
      .selectFrom('program_versions')
      .select(['terms', 'shop_ids'])
      .where('program_id', '=', program.id)
      .executeTakeFirstOrThrow();
    const terms = v1.terms as { schedule: Record<string, string> };
    const newEnd = local('2027-08-31', '22:00');
    await db.transaction().execute(async (trx) => {
      await trx
        .updateTable('programs')
        .set({ end_date: '2027-08-31', ends_at: newEnd, current_version: 2 })
        .where('id', '=', program.id)
        .execute();
      await trx
        .insertInto('program_versions')
        .values({
          program_id: program.id,
          retailer_id: A.id,
          version: 2,
          change_kind: 'extension',
          terms: JSON.stringify({ ...terms, schedule: { ...terms.schedule, endDate: '2027-08-31' } }),
          shop_ids: v1.shop_ids,
          ends_at: newEnd,
          reason: 'Forced after expiry',
          created_by: OWNER_A,
          created_at: h.clock.now(),
        })
        .execute();
    });
    expect(await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 'gap', { itemCount: 1 }, expiredInstant))).toBe(
      'program_not_active',
    );
    h.clock.set(local('2027-07-21', '12:00'));
    expect((await earn(program.id, CUSTOMER_1, CEDAR1, 'after-extension')).programVersion).toBe(2);
  });

  it('numbers concurrent changes deterministically and every snapshot matches the program', async () => {
    await paidRetailerA();
    const program = await published();
    const owner = await as('synthetic-owner-a');
    await Promise.all([
      h.programs.correct(owner, A.id, program.id, { name: 'Royal one', reason: 'Name' } as never),
      h.programs.extend(owner, A.id, program.id, '2027-08-31'),
      h.programs.correct(owner, A.id, program.id, { description: 'Updated', reason: 'Text' } as never),
      h.programs.extend(owner, A.id, program.id, '2027-08-31'),
    ]);
    const versions = await db
      .selectFrom('program_versions')
      .select(['version', 'ends_at', 'terms'])
      .where('program_id', '=', program.id)
      .orderBy('version')
      .execute();
    expect(versions.map((row) => row.version)).toEqual([1, 2, 3, 4]);
    const row = await db
      .selectFrom('programs')
      .selectAll()
      .where('id', '=', program.id)
      .executeTakeFirstOrThrow();
    const last = versions.at(-1);
    expect(row.current_version).toBe(4);
    expect(last?.ends_at.toISOString()).toBe(row.ends_at.toISOString());
    expect((last?.terms as { name: string }).name).toBe(row.name);
  });

  it('refuses changing published terms, shops or history through other SQL paths', async () => {
    await paidRetailerA();
    const program = await published();
    const owner = await as('synthetic-owner-a');
    const draftProgram = await h.programs.createDraft(owner, A.id, {
      brandId: CEDAR,
      shopIds: [CEDAR1],
      name: 'Draft',
      description: '',
      emblem: 'cup',
      earning: { mechanic: 'stamps', threshold: 5, stampsPerItem: 1, qualifyingItem: 'Cup' },
      reward: { kind: 'item', description: 'Gift' },
      sharing: 'sharing',
      returnPolicy: 'honor_until_deadline',
      schedule: { timeZone: BEIRUT, startDate: '2027-06-02', endDate: '2027-06-20', endCutoff: '22:00' },
    } as never);
    // Move a published program's shop to a draft: refused (0006 only checked the new row).
    await expect(
      db
        .updateTable('program_shops')
        .set({ program_id: draftProgram.program.id })
        .where('program_id', '=', program.id)
        .where('shop_id', '=', CEDAR2)
        .execute(),
    ).rejects.toMatchObject({ constraint: 'program_shops_published_fixed' });
    await expect(sql`TRUNCATE program_shops CASCADE`.execute(db)).rejects.toBeDefined();
    await expect(sql`TRUNCATE program_versions CASCADE`.execute(db)).rejects.toBeDefined();
    await expect(sql`TRUNCATE ledger_entries CASCADE`.execute(db)).rejects.toBeDefined();
    await expect(
      db.updateTable('programs').set({ qualifying_item: 'Tea' }).where('id', '=', program.id).execute(),
    ).rejects.toMatchObject({ constraint: 'programs_published_terms_immutable' });
    // A version that does not snapshot the program, and a current version without a snapshot.
    await expect(
      db
        .insertInto('program_versions')
        .values({
          program_id: program.id,
          retailer_id: A.id,
          version: 2,
          change_kind: 'extension',
          terms: JSON.stringify({}),
          shop_ids: [CEDAR1],
          ends_at: new Date('2027-12-01T00:00:00Z'),
          created_by: OWNER_A,
          created_at: h.clock.now(),
        })
        .execute(),
    ).rejects.toMatchObject({ constraint: 'program_versions_snapshot_consistent' });
    await expect(
      db.updateTable('programs').set({ current_version: 2 }).where('id', '=', program.id).execute(),
    ).rejects.toMatchObject({ constraint: 'programs_current_version_snapshot' });
    const result = await earn(program.id, CUSTOMER_1, CEDAR1, 'sale-1');
    await expect(
      db
        .updateTable('ledger_operations')
        .set({ balance_after: 99 })
        .where('entry_id', '=', result.entryId)
        .execute(),
    ).rejects.toMatchObject({ constraint: 'ledger_operations_append_only' });
  });
});

describe('historical entitlement through the ledger', () => {
  it('credits a purchase made during paid coverage and posted after the subscription expired', async () => {
    await paidRetailerA(1); // paid through July 1, 10:00 Beirut
    const program = await published({
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-06-30', endCutoff: '22:00' },
    });
    h.clock.set(local('2027-07-05', '12:00')); // lapsed; the worker never ran
    const result = await earn(
      program.id,
      CUSTOMER_1,
      CEDAR1,
      'posted-late',
      { itemCount: 2 },
      local('2027-06-20', '12:00'),
    );
    expect(result).toMatchObject({ quantity: 2, balance: 2, duplicate: false });
    // A purchase at a time the subscription was frozen is refused, whatever happens later.
    await db
      .updateTable('subscriptions')
      .set({ status: 'frozen', frozen_at: local('2027-06-25', '00:00'), freeze_reason: 'renewal_failed' })
      .where('retailer_id', '=', A.id)
      .execute();
    expect(
      await refusal(
        earn(program.id, CUSTOMER_1, CEDAR1, 'while-frozen', { itemCount: 1 }, local('2027-06-26', '12:00')),
      ),
    ).toBe('earning_not_allowed');
  });

  it('refuses with entitlement_unresolved when the shop coverage cannot be established', async () => {
    await paidRetailerA();
    const program = await published();
    await db
      .updateTable('subscription_slots')
      .set({ status: 'removed' }) // removed, but neither an end nor a removal date recorded
      .where('retailer_id', '=', A.id)
      .where('shop_id', '=', CEDAR2)
      .execute();
    expect(await refusal(earn(program.id, CUSTOMER_1, CEDAR2, 'unknown-coverage'))).toBe(
      'entitlement_unresolved',
    );
    expect(await db.selectFrom('ledger_entries').select('id').execute()).toEqual([]);
  });
});

describe('original-result recovery and identity binding', () => {
  it('returns the committed result for a retry, whatever changed since; refuses conflicting reuse', async () => {
    await paidRetailerA();
    const program = await published({
      earning: { mechanic: 'stamps', threshold: 3, stampsPerItem: 1, qualifyingItem: 'Cup' },
    });
    const first = await earn(program.id, CUSTOMER_1, CEDAR1, 'sale-1', { itemCount: 2 });
    expect(first).toMatchObject({
      quantity: 2,
      balance: 2,
      completedNow: false,
      duplicate: false,
      programVersion: 1,
    });
    // Lost response: the same request again.
    const retry = await earn(program.id, CUSTOMER_1, CEDAR1, 'sale-1', { itemCount: 2 }, first.recordedAt);
    expect(retry).toMatchObject({ entryId: first.entryId, quantity: 2, balance: 2, duplicate: true });
    // A later purchase completes the program.
    const completing = await earn(program.id, CUSTOMER_1, CEDAR1, 'sale-2', { itemCount: 1 });
    expect(completing).toMatchObject({ balance: 3, completedNow: true });
    // The retry still reports what it committed, not today's balance.
    expect(
      await earn(program.id, CUSTOMER_1, CEDAR1, 'sale-1', { itemCount: 2 }, first.recordedAt),
    ).toMatchObject({
      balance: 2,
      completedNow: false,
      duplicate: true,
    });
    expect((await currentProgress(db, program.id, CUSTOMER_1))?.balance).toBe(3);
    expect(
      await earn(program.id, CUSTOMER_1, CEDAR1, 'sale-2', { itemCount: 1 }, completing.recordedAt),
    ).toMatchObject({
      completedNow: true,
      rewardId: completing.rewardId,
      duplicate: true,
    });
    // After a correction, an extension, expiry and a freeze: still the original result.
    const owner = await as('synthetic-owner-a');
    await h.programs.correct(owner, A.id, program.id, { name: 'Renamed', reason: 'Typo' } as never);
    await h.programs.extend(owner, A.id, program.id, '2027-08-31');
    h.clock.set(local('2027-09-10', '12:00'));
    await db
      .updateTable('subscriptions')
      .set({ status: 'frozen', frozen_at: h.clock.now(), freeze_reason: 'renewal_failed' })
      .where('retailer_id', '=', A.id)
      .execute();
    expect(
      await earn(program.id, CUSTOMER_1, CEDAR1, 'sale-1', { itemCount: 2 }, first.recordedAt),
    ).toMatchObject({
      programVersion: 1,
      balance: 2,
      duplicate: true,
    });
    // The same identity with different inputs, another shop, another time, or another customer.
    expect(
      await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 'sale-1', { itemCount: 3 }, first.recordedAt)),
    ).toBe('operation_conflict');
    expect(
      await refusal(earn(program.id, CUSTOMER_1, CEDAR2, 'sale-1', { itemCount: 2 }, first.recordedAt)),
    ).toBe('operation_conflict');
    expect(
      await refusal(earn(program.id, CUSTOMER_2, CEDAR1, 'sale-1', { itemCount: 2 }, first.recordedAt)),
    ).toBe('source_already_credited');
    // Exactly one reward and one reward event; one stored result per entry.
    expect(await db.selectFrom('program_rewards').select('id').execute()).toHaveLength(1);
    expect(
      await db.selectFrom('outbox').select('id').where('topic', '=', 'loyalty.reward_earned').execute(),
    ).toHaveLength(1);
    const entries = await db.selectFrom('ledger_entries').select('id').execute();
    const operations = await db.selectFrom('ledger_operations').select('entry_id').execute();
    expect(operations).toHaveLength(entries.length);
  });

  it('settles concurrent duplicates to one entry and binds reversals and adjustments the same way', async () => {
    await paidRetailerA();
    const program = await published({
      earning: { mechanic: 'stamps', threshold: 3, stampsPerItem: 1, qualifyingItem: 'Cup' },
    });
    const at = h.clock.now();
    const same = await Promise.all(
      Array.from({ length: 6 }, () =>
        earn(program.id, CUSTOMER_1, CEDAR1, 'sale-race', { itemCount: 3 }, at),
      ),
    );
    expect(same.filter((result) => !result.duplicate)).toHaveLength(1);
    expect(
      new Set(same.map((result) => `${result.entryId}:${result.balance}:${result.completedNow}`)).size,
    ).toBe(1);
    expect(same.every((result) => result.completedNow)).toBe(true); // all report the original completion
    expect(await db.selectFrom('program_rewards').select('id').execute()).toHaveLength(1);
    expect(
      await db.selectFrom('outbox').select('id').where('topic', '=', 'loyalty.reward_earned').execute(),
    ).toHaveLength(1);

    const entryId = same[0]?.entryId as string;
    const reverse = (quantity: number) =>
      db.transaction().execute((trx) =>
        reverseEntry(trx, h.clock.now(), {
          entryId,
          quantity,
          sourceKind: 'sale',
          sourceRef: 'return-1',
          reason: 'One cup returned',
          actorUserId: OWNER_A,
        }),
      );
    const reversed = await Promise.all([reverse(1), reverse(1), reverse(1)]);
    expect(reversed.filter((result) => !result.duplicate)).toHaveLength(1);
    expect(new Set(reversed.map((result) => result.balance))).toEqual(new Set([2]));
    expect(await refusal(reverse(2))).toBe('operation_conflict');
    const adjust = (quantity: number) =>
      db.transaction().execute((trx) =>
        adjustProgress(trx, h.clock.now(), {
          programId: program.id,
          customerId: CUSTOMER_1,
          shopId: CEDAR1,
          quantity,
          sourceRef: 'fix-1',
          reason: 'Cashier missed a cup',
          actorUserId: OWNER_A,
        }),
      );
    const adjusted = await adjust(1);
    expect(await adjust(1)).toMatchObject({ entryId: adjusted.entryId, balance: 3, duplicate: true });
    expect(await refusal(adjust(-1))).toBe('operation_conflict');
    expect(await reconcileProgress(db, program.id)).toEqual([]);
  });

  it('refuses a retry of an entry recorded before original results were kept, changing nothing', async () => {
    await paidRetailerA();
    const program = await published();
    // An entry as the 0006 release wrote it: no stored operation result.
    const entry = await db
      .insertInto('ledger_entries')
      .values({
        retailer_id: A.id,
        program_id: program.id,
        program_version: 1,
        customer_id: CUSTOMER_1,
        shop_id: CEDAR1,
        entry_kind: 'earn',
        quantity: 1,
        source_kind: 'synthetic',
        source_ref: 'legacy-sale',
        earning_inputs: JSON.stringify({ itemCount: 1 }),
        occurred_at: h.clock.now(),
        recorded_at: h.clock.now(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    expect(await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 'legacy-sale'))).toBe(
      'original_result_unavailable',
    );
    expect(await db.selectFrom('ledger_entries').select('id').execute()).toEqual([{ id: entry.id }]);
  });
});

describe('exact numeric capacity', () => {
  it('accepts the largest LBP purchases, accumulates exactly, and refuses (rolling back) past 2^53 - 1', async () => {
    await paidRetailerA();
    const program = await published({
      name: 'LBP points',
      earning: {
        mechanic: 'points',
        threshold: 1_000_000,
        currency: 'LBP',
        unitMinor: 1,
        pointsPerUnit: 1000,
      },
    });
    const maxPurchase = { spendMinor: 1_000_000_000_000, currency: 'LBP' }; // 10^12 LBP
    for (let index = 1; index <= 9; index += 1) {
      const result = await earn(program.id, CUSTOMER_1, CEDAR1, `big-${index}`, maxPurchase);
      expect(result.quantity).toBe(1e15);
      expect(result.balance).toBe(index * 1e15);
    }
    // 9 × 10^15 + 10^15 would exceed 2^53 - 1: refused, and the whole transaction rolls back.
    await expect(
      db.transaction().execute(async (trx) => {
        await recordEarning(trx, h.clock.now(), {
          programId: program.id,
          customerId: CUSTOMER_2,
          shopId: CEDAR1,
          sourceKind: 'synthetic',
          sourceRef: 'other-customer',
          inputs: { spendMinor: 100, currency: 'LBP' },
          occurredAt: h.clock.now(),
          actorUserId: null,
        });
        await recordEarning(trx, h.clock.now(), {
          programId: program.id,
          customerId: CUSTOMER_1,
          shopId: CEDAR1,
          sourceKind: 'synthetic',
          sourceRef: 'big-10',
          inputs: maxPurchase,
          occurredAt: h.clock.now(),
          actorUserId: null,
        });
      }),
    ).rejects.toMatchObject({ code: 'balance_out_of_range' });
    expect((await currentProgress(db, program.id, CUSTOMER_1))?.balance).toBe(9e15);
    expect(await currentProgress(db, program.id, CUSTOMER_2)).toBeNull(); // rolled back with it
    expect(await reconcileProgress(db, program.id)).toEqual([]);
    // Large USD inputs are exact too: $10,000,000,000.00 at one point per dollar.
    const usd = await published({
      name: 'USD points',
      earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
    });
    expect(
      (await earn(usd.id, CUSTOMER_1, CEDAR1, 'usd-big', { spendMinor: 1_000_000_000_000, currency: 'USD' }))
        .quantity,
    ).toBe(10_000_000_000);
  });

  it('keeps adjustments and reversals exact at the bound and serializes results exactly', async () => {
    await paidRetailerA();
    const program = await published({
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Cup' },
    });
    const adjust = (quantity: number, ref: string) =>
      db.transaction().execute((trx) =>
        adjustProgress(trx, h.clock.now(), {
          programId: program.id,
          customerId: CUSTOMER_1,
          shopId: CEDAR1,
          quantity,
          sourceRef: ref,
          reason: 'Capacity check',
          actorUserId: OWNER_A,
        }),
      );
    const top = await adjust(MAX_EXACT_INTEGER, 'to-the-top');
    expect(top.balance).toBe(MAX_EXACT_INTEGER);
    expect(JSON.parse(JSON.stringify(top)).balance).toBe(9_007_199_254_740_991);
    expect(await refusal(adjust(1, 'one-more'))).toBe('balance_out_of_range');
    expect(await refusal(adjust(MAX_EXACT_INTEGER + 1, 'unsafe'))).toBe('inputs_invalid');
    expect((await adjust(-1, 'one-less')).balance).toBe(MAX_EXACT_INTEGER - 1);
    expect(await refusal(adjust(-MAX_EXACT_INTEGER, 'below-zero'))).toBe('balance_negative');
    expect(await reconcileProgress(db, program.id)).toEqual([]);
  });

  it('adds concurrent increments exactly', async () => {
    await paidRetailerA();
    const program = await published({
      name: 'Concurrent points',
      earning: {
        mechanic: 'points',
        threshold: 1_000_000,
        currency: 'LBP',
        unitMinor: 1,
        pointsPerUnit: 1000,
      },
    });
    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        earn(program.id, CUSTOMER_1, index % 2 ? CEDAR1 : CEDAR2, `c-${index}`, {
          spendMinor: 999_999_999_999,
          currency: 'LBP',
        }),
      ),
    );
    expect((await currentProgress(db, program.id, CUSTOMER_1))?.balance).toBe(8 * 999_999_999_999_000);
    expect(await reconcileProgress(db, program.id)).toEqual([]);
  });
});

describe('contradictory legacy snapshots fail closed (finding 5)', () => {
  it('refuses earning under a version whose snapshot contradicts the program, naming the fields', async () => {
    await paidRetailerA();
    const program = await published({
      earning: { mechanic: 'stamps', threshold: 50, stampsPerItem: 1, qualifyingItem: 'Cup' },
    });
    expect((await earn(program.id, CUSTOMER_1, CEDAR1, 'valid-v1')).programVersion).toBe(1);
    // Only data written before 0008 could hold such a snapshot: bypass the new guards to create it.
    h.clock.set(local('2027-06-03', '12:00'));
    await db.transaction().execute(async (trx) => {
      await sql`ALTER TABLE program_versions DISABLE TRIGGER program_versions_snapshot_guard`.execute(trx);
      await sql`ALTER TABLE programs DISABLE TRIGGER programs_current_version_guard`.execute(trx);
      await trx.updateTable('programs').set({ current_version: 2 }).where('id', '=', program.id).execute();
      await sql`
        INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, reason, created_by, created_at)
        SELECT id, retailer_id, 2, 'content_correction',
               jsonb_set(jsonb_set(program_terms_snapshot(p), '{earning,stampsPerItem}', '5'), '{sharing}', '"exclusive"'),
               ARRAY[${CEDAR1}, ${CEDAR2}]::uuid[], ends_at, 'Legacy', ${OWNER_A}, ${h.clock.now()}
          FROM programs p WHERE id = ${program.id}`.execute(trx);
      await sql`ALTER TABLE program_versions ENABLE TRIGGER program_versions_snapshot_guard`.execute(trx);
      await sql`ALTER TABLE programs ENABLE TRIGGER programs_current_version_guard`.execute(trx);
    });
    const resolved = await resolveProgramVersionAt(db, program.id, h.clock.now());
    expect(resolved).toEqual({
      ok: false,
      reason: 'version_snapshot_invalid',
      fields: ['earning', 'sharing'],
      version: 2,
    });
    expect(await refusal(earn(program.id, CUSTOMER_1, CEDAR1, 'under-v2'))).toBe('version_snapshot_invalid');
    // A purchase made while the valid version was in force is still judged under it.
    expect(
      (
        await earn(
          program.id,
          CUSTOMER_1,
          CEDAR1,
          'during-v1',
          { itemCount: 1 },
          local('2027-06-02', '12:00'),
        )
      ).programVersion,
    ).toBe(1);
    // The cashier preview never offers it either.
    const preview = await h.cashier.selectionPreview(await as('synthetic-manager-a', false), CEDAR1, {
      programs: [{ programId: program.id, itemCount: 1 }],
    });
    expect(preview.excluded).toEqual([
      expect.objectContaining({ programId: program.id, reason: 'version_snapshot_invalid' }),
    ]);
  });
});

describe('R15 leaves programs published before it intact (owner decision 35)', () => {
  /**
   * A Spend Target published before revision R15 with a USD spend condition and a fixed LBP
   * reward. Today's API refuses to publish such terms, so the fixture writes them as the earlier
   * code did: a draft (mutable) holding the mixed terms, then publication in one transaction with
   * the snapshot of the row. Every database guard stays enabled: the schema accepts the record.
   */
  async function publishedBeforeR15() {
    const owner = await as('synthetic-owner-a');
    const created = await h.programs.createDraft(owner, A.id, {
      brandId: CEDAR,
      shopIds: [CEDAR1, CEDAR2],
      name: 'Pre-R15 spend target',
      description: '',
      emblem: 'star',
      earning: { mechanic: 'points', threshold: 10, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
      reward: { kind: 'discount', description: 'LBP off', amountMinor: 250, currency: 'USD' },
      sharing: 'sharing',
      returnPolicy: 'honor_until_deadline',
      schedule: { timeZone: BEIRUT, startDate: '2027-06-01', endDate: '2027-07-15', endCutoff: '22:00' },
    } as never);
    const id = created.program.id;
    await db
      .updateTable('programs')
      .set({ reward_currency: 'LBP', reward_amount_minor: 100_000 })
      .where('id', '=', id)
      .execute();
    await db.transaction().execute(async (trx) => {
      await trx
        .updateTable('programs')
        .set({ status: 'published', current_version: 1, published_at: h.clock.now(), published_by: OWNER_A })
        .where('id', '=', id)
        .execute();
      await sql`
        INSERT INTO program_versions (program_id, retailer_id, version, change_kind, terms, shop_ids, ends_at, created_by, created_at)
        SELECT id, retailer_id, 1, 'publication', program_terms_snapshot(p), ARRAY[${CEDAR1}, ${CEDAR2}]::uuid[],
               ends_at, ${OWNER_A}, ${h.clock.now()}
          FROM programs p WHERE id = ${id}`.execute(trx);
    });
    return id;
  }

  const history = async (programId: string) => ({
    entries: await db
      .selectFrom('ledger_entries')
      .selectAll()
      .where('program_id', '=', programId)
      .orderBy('recorded_at')
      .orderBy('id')
      .execute(),
    operations: await db
      .selectFrom('ledger_operations')
      .selectAll()
      .where('program_id', '=', programId)
      .orderBy('recorded_at')
      .orderBy('entry_id')
      .execute(),
    rewards: await db.selectFrom('program_rewards').selectAll().where('program_id', '=', programId).execute(),
    progress: await db
      .selectFrom('program_progress')
      .selectAll()
      .where('program_id', '=', programId)
      .orderBy('customer_id')
      .execute(),
  });

  it('earns, completes, corrects, extends and resolves versions without rewriting terms or history', async () => {
    await paidRetailerA();
    const id = await publishedBeforeR15();
    const usd = (spendMinor: number) => ({ spendMinor, currency: 'USD' });

    // Purchases credit under the published (mixed-currency) version; the reward is earned.
    expect((await earn(id, CUSTOMER_1, CEDAR1, 'pre-1', usd(500))).balance).toBe(5);
    const completing = await earn(id, CUSTOMER_1, CEDAR2, 'pre-2', usd(700));
    expect([completing.balance, completing.completedNow, completing.programVersion]).toEqual([12, true, 1]);
    expect((await earn(id, CUSTOMER_2, CEDAR1, 'pre-3', usd(300))).balance).toBe(3);
    const before = await history(id);
    expect(before.rewards).toHaveLength(1);
    const v1 = await db
      .selectFrom('program_versions')
      .select(['terms', 'ends_at', 'created_at'])
      .where('program_id', '=', id)
      .where('version', '=', 1)
      .executeTakeFirstOrThrow();
    expect((v1.terms as { reward: unknown }).reward).toEqual({
      kind: 'discount',
      description: 'LBP off',
      amountMinor: 100_000,
      currency: 'LBP',
    });

    // Version resolution, the cashier tile and the selection preview still read it.
    expect(await resolveProgramVersionAt(db, id, h.clock.now())).toMatchObject({
      ok: true,
      version: { version: 1, earning: { currency: 'USD' } },
    });
    const tiles = await h.cashier.tiles(await as('synthetic-cashier-a', false), CEDAR1);
    expect(tiles.tiles.find((tile) => tile.programId === id)?.reward).toEqual({
      kind: 'discount',
      description: 'LBP off',
      amountMinor: 100_000,
      currency: 'LBP',
    });
    const preview = await h.cashier.selectionPreview(await as('synthetic-manager-a', false), CEDAR1, {
      currency: 'USD',
      programs: [{ programId: id, eligibleSpendMinor: 500 }],
    } as never);
    expect(preview.excluded).toEqual([]);

    // A repeated publication returns the published program; a draft edit is still refused.
    const owner = await as('synthetic-owner-a');
    expect((await h.programs.publish(owner, A.id, id)).program).toMatchObject({
      status: 'published',
      currentVersion: 1,
    });
    expect(
      await refusal(
        h.programs.updateDraft(owner, A.id, id, {
          ...(await h.programs.get(owner, A.id, id)).program.terms,
          brandId: CEDAR,
          shopIds: [CEDAR1, CEDAR2],
          draftRevision: 1,
        } as never),
      ),
    ).toBe('program_published');

    // Content correction and extension keep working and carry the original terms forward.
    h.clock.set(local('2027-06-05', '12:00'));
    await h.programs.correct(await as('synthetic-owner-a'), A.id, id, {
      name: 'Royal points',
      reason: 'Clearer name',
    } as never);
    h.clock.set(local('2027-07-10', '12:00'));
    await h.programs.extend(await as('synthetic-owner-a'), A.id, id, '2027-08-31');
    const versions = await db
      .selectFrom('program_versions')
      .select(['version', 'change_kind', 'terms', 'ends_at', 'created_at'])
      .where('program_id', '=', id)
      .orderBy('version')
      .execute();
    expect(versions.map((row) => row.change_kind)).toEqual([
      'publication',
      'content_correction',
      'extension',
    ]);
    for (const row of versions) {
      const terms = row.terms as {
        earning: { currency: string };
        reward: { currency: string; amountMinor: number };
      };
      expect([terms.earning.currency, terms.reward.currency, terms.reward.amountMinor]).toEqual([
        'USD',
        'LBP',
        100_000,
      ]);
    }
    // Version 1 is exactly as published.
    expect(versions[0]).toMatchObject({
      version: 1,
      terms: v1.terms,
      ends_at: v1.ends_at,
      created_at: v1.created_at,
    });
    const row = await db
      .selectFrom('programs')
      .select(['spend_currency', 'unit_minor', 'reward_currency', 'reward_amount_minor', 'current_version'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({
      spend_currency: 'USD',
      unit_minor: '100',
      reward_currency: 'LBP',
      reward_amount_minor: '100000',
      current_version: 3,
    });

    // A purchase under the extension credits normally; a retry of an earlier one returns its
    // original result; earlier entries, results, progress and the earned reward are unchanged.
    expect((await earn(id, CUSTOMER_2, CEDAR1, 'post-ext', usd(200))).programVersion).toBe(3);
    const retry = await earn(id, CUSTOMER_1, CEDAR2, 'pre-2', usd(700), local('2027-06-01', '10:00'));
    expect([retry.duplicate, retry.balance, retry.completedNow, retry.programVersion]).toEqual([
      true,
      12,
      true,
      1,
    ]);
    const after = await history(id);
    expect(after.entries.slice(0, before.entries.length)).toEqual(before.entries);
    expect(after.operations.slice(0, before.operations.length)).toEqual(before.operations);
    expect(after.rewards).toEqual(before.rewards);
    expect(after.progress.find((p) => p.customer_id === CUSTOMER_1)).toEqual(
      before.progress.find((p) => p.customer_id === CUSTOMER_1),
    );
    expect(after.progress.find((p) => p.customer_id === CUSTOMER_2)?.balance).toBe('5');
  });
});
