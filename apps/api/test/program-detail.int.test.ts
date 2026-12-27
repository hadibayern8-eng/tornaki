import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Kysely, PostgresDialect, sql } from 'kysely';
import type { Database } from '@tornaki/db';
import { earningRuleOf } from '@tornaki/domain';
import {
  continuesWholeWallet,
  isPastProgram,
  isProgramDetail,
  isRewardDetail,
  isShopsPage,
  isWalletPage,
  isWalletProgram,
} from '@tornaki/domain/rewards';
import { WalletService } from '../src/wallet/wallet.service.js';
import {
  A,
  CASHIER_A,
  CEDAR,
  CEDAR1,
  CEDAR2,
  CUSTOMER_1,
  CUSTOMER_2,
  MANAGER_A,
  OWNER_A,
  code,
  createRewardsHarness,
  key,
} from './support/rewards-harness.js';
import { seedProgram } from './support/volume.js';

/**
 * The read-only additions behind the customer's loyalty cards (owner decision 66, D4): the earning rule in
 * the wallet, its current and past views, one program with its published terms, and its participating shops.
 * Real PostgreSQL, synthetic data.
 */
const t = createRewardsHarness();
const { h, db, r, reset, paidRetailerA, published, sessionFor, buy, rewardOf, collect, subscription } = t;

const VISITS = {
  name: 'Bakery visits',
  emblem: 'heart',
  earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
  reward: { kind: 'discount', description: 'Half price croissant', percent: 50 },
};
const POINTS = {
  name: 'Book points',
  emblem: 'book',
  earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
  reward: { kind: 'discount', description: 'Voucher', amountMinor: 1050, currency: 'USD' },
  sharing: 'exclusive',
  returnPolicy: 'pause_until_requalified',
};
const NOWHERE = '99999999-9999-4999-8999-999999999999';

beforeEach(async () => {
  await reset();
  await paidRetailerA();
});

afterAll(async () => {
  await db.destroy();
});

/** The wallet service on a connection that counts its queries. */
function counted() {
  const sent: string[] = [];
  const counter = new Kysely<Database>({
    dialect: new PostgresDialect({ pool: t.pool as never }),
    log: (event) => {
      if (event.level === 'query') sent.push(event.query.sql);
    },
  });
  return { sent, wallet: new WalletService(counter, h.clock, t.c.authz) };
}

/** Every table's row changes since the statistics began: a read must leave them all as they were. */
async function writes(): Promise<string> {
  const { rows: tables } = await sql<{ name: string }>`
    SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`.execute(db);
  const prints: string[] = [];
  for (const { name } of tables) {
    const { rows } = await sql<{ print: string }>`
      SELECT count(*) || ':' || coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS print
        FROM ${sql.table(name)} AS x`.execute(db);
    prints.push(`${name}=${rows[0]?.print}`);
  }
  return prints.join('\n');
}

describe('the wallet names each program’s earning rule', () => {
  it('stamps, visits and spend points, exactly as published, beside every field it had before', async () => {
    const royal = await published();
    const visits = await published(VISITS);
    const points = await published(POINTS);
    const customer = await sessionFor(CUSTOMER_1);
    await t.earn(royal.id, CUSTOMER_1, CEDAR1, 'a', { itemCount: 7 });
    await t.earn(visits.id, CUSTOMER_1, CEDAR1, 'b', { transactionSpendMinor: 900, currency: 'USD' });
    await t.earn(points.id, CUSTOMER_1, CEDAR1, 'c', { spendMinor: 7550, currency: 'USD' });
    const { programs } = await r.wallet.wallet(customer, { limit: 20 });
    const byId = new Map(programs.map((program) => [program.id, program]));
    expect(byId.get(royal.id)).toEqual({
      id: royal.id,
      name: 'Christmas Royal',
      brand: 'Cedar Cup',
      emblem: 'cup',
      mechanic: 'stamps',
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
      balance: 7,
      threshold: 10,
      status: 'active',
      completed: false,
      completedAt: null,
      endsAt: '2027-07-15T19:00:00.000Z',
      timeZone: 'Asia/Beirut',
      returnPolicy: 'honor_until_deadline',
      reward: 'Free coffee',
    });
    expect(byId.get(visits.id)).toMatchObject({ balance: 1, threshold: 5, earning: VISITS.earning });
    expect(byId.get(points.id)).toMatchObject({ balance: 75, threshold: 100, earning: POINTS.earning });
    expect(programs.every(isWalletProgram)).toBe(true);
    // The rule shown is the one the ledger judges purchases by.
    const snapshots = await db.selectFrom('program_versions').select(['program_id', 'terms']).execute();
    for (const { program_id, terms } of snapshots)
      expect(byId.get(program_id)?.earning).toEqual(earningRuleOf((terms as { earning: unknown }).earning));
  });
});

describe('one program', () => {
  it('shows its published terms, the customer’s progress and reward, and writes nothing', async () => {
    const points = await published(POINTS);
    const customer = await sessionFor(CUSTOMER_1);
    await t.earn(points.id, CUSTOMER_1, CEDAR1, 'a', { spendMinor: 4000, currency: 'USD' });
    const before = await writes();
    const partial = await r.wallet.program(customer, points.id);
    expect(isProgramDetail(partial, points.id)).toBe(true);
    expect(isProgramDetail(partial, NOWHERE)).toBe(false);
    const { programs } = await r.wallet.wallet(customer, { limit: 20 });
    expect(partial).toEqual({
      program: programs[0],
      reward: null,
      description: 'Ten coffees, the next one on us.',
      rewardTerms: {
        kind: 'discount',
        description: 'Voucher',
        percent: null,
        amountMinor: 1050,
        currency: 'USD',
      },
      sharing: 'exclusive',
      startsAt: '2027-05-31T21:00:00.000Z',
      extendedFrom: null,
      earningOpen: true,
      shopCount: 2,
      shops: [
        { id: CEDAR1, name: A.brands.cedarCup.shops.one.name },
        { id: CEDAR2, name: A.brands.cedarCup.shops.two.name },
      ],
      nextCursor: null,
      serverTime: h.clock.now().toISOString(),
    });
    await r.wallet.programShops(customer, points.id, { limit: 1 });
    await r.wallet.wallet(customer, { limit: 20, view: 'past' });
    expect(await writes()).toBe(before);
    await t.earn(points.id, CUSTOMER_1, CEDAR2, 'b', { spendMinor: 6000, currency: 'USD' });
    const complete = await r.wallet.program(customer, points.id);
    expect(complete.program).toMatchObject({ balance: 100, completed: true });
    // The reward is the same record the wallet and the reward's own page show.
    expect(complete.reward).toEqual((await r.wallet.wallet(customer, { limit: 20 })).rewards[0]);
    expect(complete.reward).toMatchObject({ state: 'available', deadline: '2027-07-15T19:00:00.000Z' });
  });

  it('exists only for a customer with progress in it; nobody else learns of it', async () => {
    const royal = await published();
    const other = await published({ name: 'Second card' });
    await t.earn(royal.id, CUSTOMER_1, CEDAR1, 'a');
    await t.earn(other.id, CUSTOMER_2, CEDAR1, 'b', { itemCount: 4 });
    const customer = await sessionFor(CUSTOMER_1);
    for (const user of [CUSTOMER_2, MANAGER_A, CASHIER_A, OWNER_A]) {
      const session = await sessionFor(user);
      expect(await code(r.wallet.program(session, royal.id))).toBe('program_not_found');
      expect(await code(r.wallet.programShops(session, royal.id, { limit: 5 }))).toBe('program_not_found');
    }
    for (const id of [other.id, NOWHERE]) {
      expect(await code(r.wallet.program(customer, id))).toBe('program_not_found');
      expect(await code(r.wallet.programShops(customer, id, { limit: 5 }))).toBe('program_not_found');
    }
    // Nothing about the retailer, its staff, its subscription or another customer is in the answer.
    const shown = JSON.stringify(await r.wallet.program(customer, royal.id));
    for (const secret of [A.id, OWNER_A, CASHIER_A, MANAGER_A, CUSTOMER_1, CUSTOMER_2])
      expect(shown).not.toContain(secret);
    expect(shown).not.toMatch(/retailer|staff|subscription|customer|email|created|paidThrough/i);
  });

  it('after a correction and an extension: the new words and end, the original terms and the first end', async () => {
    const royal = await published();
    const customer = await sessionFor(CUSTOMER_1);
    await t.earn(royal.id, CUSTOMER_1, CEDAR1, 'a', { itemCount: 7 });
    const first = await r.wallet.program(customer, royal.id);
    const owner = await t.as('synthetic-owner-a');
    h.clock.advance(60_000);
    await h.programs.correct(owner, A.id, royal.id, {
      name: 'Royal card',
      description: 'Corrected',
      reason: 'Typo',
    } as never);
    expect((await r.wallet.program(customer, royal.id)).extendedFrom).toBeNull();
    h.clock.advance(60_000);
    await h.programs.extend(owner, A.id, royal.id, '2027-08-31');
    const after = await r.wallet.program(customer, royal.id);
    expect(after).toMatchObject({
      description: 'Corrected',
      extendedFrom: '2027-07-15T19:00:00.000Z',
      program: { name: 'Royal card', balance: 7, threshold: 10, endsAt: '2027-08-31T19:00:00.000Z' },
    });
    expect(after.program.earning).toEqual(first.program.earning);
    expect([after.rewardTerms, after.sharing, after.startsAt, after.shops]).toEqual([
      first.rewardTerms,
      first.sharing,
      first.startsAt,
      first.shops,
    ]);
  });

  it('ended unfinished: the final progress stays and earning is closed', async () => {
    const royal = await published();
    const customer = await sessionFor(CUSTOMER_1);
    await t.earn(royal.id, CUSTOMER_1, CEDAR1, 'a', { itemCount: 8 });
    // The end is the first instant outside the program.
    h.clock.set('2027-07-15T18:59:59.999Z');
    expect(await r.wallet.program(customer, royal.id)).toMatchObject({
      earningOpen: true,
      program: { status: 'active' },
    });
    h.clock.set('2027-07-15T19:00:00.000Z');
    expect(await r.wallet.program(customer, royal.id)).toMatchObject({
      earningOpen: false,
      reward: null,
      program: { status: 'ended', balance: 8, threshold: 10, completed: false },
    });
  });

  it.each(['frozen', 'ended'] as const)(
    'with a %s subscription: no new earning, no reason told, the earned reward untouched',
    async (state) => {
      const royal = await published();
      const customer = await sessionFor(CUSTOMER_1);
      await t.earn(royal.id, CUSTOMER_1, CEDAR1, 'a', { itemCount: 10 });
      const open = await r.wallet.program(customer, royal.id);
      await subscription(state === 'frozen' ? { kind: 'frozen' } : { kind: 'ended', endedAt: h.clock.now() });
      const closed = await r.wallet.program(customer, royal.id);
      expect(open.earningOpen).toBe(true);
      expect(closed).toEqual({ ...open, earningOpen: false });
      expect(closed.reward?.state).toBe('available');
    },
  );
});

describe('one reward (owner decision 68)', () => {
  /** A reward earned with ten cups, and the return of `cups` of them. */
  async function returned(cups: number, terms: Record<string, unknown> = {}) {
    const program = await published(terms);
    const customer = await sessionFor(CUSTOMER_1);
    const { saleId } = await buy({ customer, programs: [{ programId: program.id, itemCount: 10 }] });
    const rewardId = (await rewardOf(program.id, CUSTOMER_1))?.id as string;
    await r.returns.recordReturn(await sessionFor(MANAGER_A), CEDAR1, 'sale', saleId, key(), {
      reason: 'Returned',
      full: false,
      returned: { programs: [{ programId: program.id, itemCount: cups }] },
    });
    return { program, customer, rewardId };
  }

  it('names its brand, the progress now and the published rule, as the program’s card does; writes nothing', async () => {
    const { program, customer, rewardId } = await returned(1);
    const before = await writes();
    const svc = counted();
    const reward = await svc.wallet.reward(customer, rewardId);
    // The row, the shops and the reviews: as many reads as before these fields.
    expect(svc.sent).toHaveLength(3);
    expect(await writes()).toBe(before);
    expect(isRewardDetail(reward, rewardId)).toBe(true);
    // Honored after the return: still to be collected, and the progress is told as it is.
    expect(reward).toMatchObject({
      state: 'available',
      brand: 'Cedar Cup',
      balance: 9,
      threshold: 10,
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
      returnPolicy: 'honor_until_deadline',
    });
    const card = (await r.wallet.program(customer, program.id)).program;
    const { brand, balance, threshold, earning, returnPolicy } = card;
    expect(reward).toMatchObject({ brand, balance, threshold, earning, returnPolicy });
  });

  it('paused by its policy, then owed by an upheld report: available below the target, not honored', async () => {
    const { customer, rewardId } = await returned(2, { returnPolicy: 'pause_until_requalified' });
    expect(await r.wallet.reward(customer, rewardId)).toMatchObject({
      state: 'paused',
      balance: 8,
      returnPolicy: 'pause_until_requalified',
    });
    const report = await r.complaints.file(customer, rewardId, key(), {
      shopId: CEDAR1,
      description: 'Refused',
    });
    await r.complaints.decideAsManager(await sessionFor(MANAGER_A), CEDAR1, report.id, key(), {
      outcome: 'upheld',
      reason: 'It was due',
    });
    const owed = await r.wallet.reward(customer, rewardId);
    expect(isRewardDetail(owed, rewardId)).toBe(true);
    expect(owed).toMatchObject({
      state: 'available',
      balance: 8,
      returnPolicy: 'pause_until_requalified',
      complaint: { status: 'upheld' },
    });
  });

  it('exists only for its customer, and tells nothing of the shop’s people or another customer', async () => {
    const { customer, rewardId } = await returned(1);
    for (const user of [CUSTOMER_2, MANAGER_A, CASHIER_A, OWNER_A])
      expect(await code(r.wallet.reward(await sessionFor(user), rewardId))).toBe('reward_not_found');
    const shown = JSON.stringify(await r.wallet.reward(customer, rewardId));
    for (const secret of [A.id, OWNER_A, CASHIER_A, MANAGER_A, CUSTOMER_1, CUSTOMER_2])
      expect(shown).not.toContain(secret);
    expect(shown).not.toMatch(/retailer|staff|subscription|customer|email|created|paidThrough/i);
  });
});

describe('current and past programs', () => {
  it('each program is in exactly one view; one with something left to collect stays current', async () => {
    const customer = await sessionFor(CUSTOMER_1);
    const cards = {
      running: await published({ name: 'Running' }),
      collected: await published({ name: 'Collected' }),
      unfinished: await published({ name: 'Unfinished' }),
      expired: await published({ name: 'Expired' }),
      extended: await published({ name: 'Longer pickup' }),
      asked: await published({ name: 'Handover question' }),
    };
    await t.earn(cards.running.id, CUSTOMER_1, CEDAR1, 'r');
    await t.earn(cards.unfinished.id, CUSTOMER_1, CEDAR1, 'u', { itemCount: 8 });
    await buy({ customer, programs: [{ programId: cards.collected.id, itemCount: 10 }] });
    for (const name of ['expired', 'extended', 'asked'] as const)
      await t.earn(cards[name].id, CUSTOMER_1, CEDAR1, name, { itemCount: 10 });
    const cashier = await sessionFor(CASHIER_A);
    const rewardId = async (name: keyof typeof cards) =>
      (await rewardOf(cards[name].id, CUSTOMER_1))?.id as string;
    await collect({ customer, rewardId: await rewardId('collected'), cashier });
    const views = async () => {
      const names = async (view?: 'current' | 'past') =>
        (await r.wallet.wallet(customer, { limit: 50, ...(view ? { view } : {}) })).programs
          .map((program) => program.name)
          .sort();
      const [all, current, past] = [await names(), await names('current'), await names('past')];
      // What a program or a reward says on its own places it in the same view as the query does (the app
      // moves cards by it, owner decision 66A), and the app can use every one of these answers.
      for (const view of ['current', 'past'] as const) {
        const page = await r.wallet.wallet(customer, { limit: 50, view });
        expect(isWalletPage(page, { view, after: null })).toBe(true);
        for (const { id, name } of page.programs) {
          const detail = await r.wallet.program(customer, id);
          expect(isProgramDetail(detail, id), name).toBe(true);
          expect(isPastProgram(detail.program.status, detail.reward), name).toBe(view === 'past');
          if (!detail.reward) continue;
          const own = await r.wallet.reward(customer, detail.reward.id);
          expect(isRewardDetail(own, detail.reward.id), name).toBe(true);
          expect(isPastProgram('active', own), name).toBe(view === 'past');
        }
      }
      expect([...current, ...past].sort()).toEqual(all);
      return past;
    };
    expect(await views()).toEqual(['Collected']);
    // An individual pickup deadline beyond the program's end, and a handover the customer is asked about.
    await db
      .updateTable('program_rewards')
      .set({ individual_collect_until: new Date('2027-07-20T19:00:00.000Z') })
      .where('id', '=', await rewardId('extended'))
      .execute();
    const shown = await r.collection.issueCode(customer, await rewardId('asked'), 'asked-code-1');
    const attempt = await r.collection.verify(cashier, CEDAR1, 'asked-verify-1', {
      code: shown.code as string,
    });
    await r.collection.issueQr(cashier, attempt.attemptId, 'asked-qr-1');
    await r.collection.reportHandover(cashier, attempt.attemptId, 'asked-report-1', {} as never);
    h.clock.set('2027-07-15T19:00:00.000Z');
    // The running program ended unfinished with the others.
    expect(await views()).toEqual(['Collected', 'Expired', 'Running', 'Unfinished']);
    h.clock.set('2027-07-20T19:00:00.000Z');
    expect(await views()).toEqual(['Collected', 'Expired', 'Longer pickup', 'Running', 'Unfinished']);
    // A new pickup window, as an upheld complaint gives one, brings an expired reward back.
    await db
      .updateTable('program_rewards')
      .set({ individual_collect_until: new Date('2027-07-27T19:00:00.000Z') })
      .where('id', '=', await rewardId('expired'))
      .execute();
    expect(await views()).toEqual(['Collected', 'Longer pickup', 'Running', 'Unfinished']);
    // The customer answers the question, by now with nothing left to collect.
    const asked = await r.wallet.reward(customer, await rewardId('asked'));
    await r.collection.answerHandover(await sessionFor(CUSTOMER_1), asked.id, 'asked-answer-1', {
      reviewId: asked.handover?.reviewId as string,
      answer: 'not_received',
    });
    expect(await views()).toEqual([
      'Collected',
      'Handover question',
      'Longer pickup',
      'Running',
      'Unfinished',
    ]);
  });

  it('a cursor continues only the view it came from', async () => {
    const customer = await sessionFor(CUSTOMER_1);
    for (const name of ['One', 'Two', 'Three']) {
      h.clock.advance(1000);
      await t.earn((await published({ name })).id, CUSTOMER_1, CEDAR1, name);
    }
    const first = await r.wallet.wallet(customer, { limit: 2, view: 'current' });
    const cursor = first.nextCursor as string;
    expect(first.programs.map((program) => program.name)).toEqual(['Three', 'Two']);
    expect(cursor).toMatch(/^wallet-current\./);
    const second = await r.wallet.wallet(customer, { limit: 2, view: 'current', cursor });
    expect(isWalletPage(first, { view: 'current', after: null })).toBe(true);
    expect(isWalletPage(second, { view: 'current', after: cursor })).toBe(true);
    expect(second.programs.map((program) => program.name)).toEqual(['One']);
    expect(second.nextCursor).toBeNull();
    expect(await code(r.wallet.wallet(customer, { limit: 2, cursor }))).toBe('invalid_request');
    expect(await code(r.wallet.wallet(customer, { limit: 2, view: 'past', cursor }))).toBe('invalid_request');
    // An API from before the views ignores the view (decision 66B): its cursor is continued without one.
    const whole = await r.wallet.wallet(customer, { limit: 2 });
    const before = whole.nextCursor as string;
    expect(isWalletPage(whole, { view: 'current', after: null })).toBe(true);
    expect([cursor, before].map(continuesWholeWallet)).toEqual([false, true]);
    expect(await code(r.wallet.wallet(customer, { limit: 2, view: 'current', cursor: before }))).toBe(
      'invalid_request',
    );
    const rest = await r.wallet.wallet(customer, { limit: 2, cursor: before });
    expect(isWalletPage(rest, { view: 'current', after: before })).toBe(true);
    expect(rest.programs.map((program) => program.name)).toEqual(['One']);
    const stranger = await sessionFor(CUSTOMER_2);
    expect(await code(r.wallet.wallet(stranger, { limit: 2, view: 'current', cursor }))).toBe(
      'invalid_request',
    );
  });
});

describe('participating shops', () => {
  it('all 130 are reached once in pages, also with equal names; the queries never grow with them', async () => {
    const many = await sql<{ id: string }>`
      INSERT INTO shops (retailer_id, brand_id, name, time_zone)
      SELECT ${A.id}, ${CEDAR}, 'Branch ' || lpad((i / 4)::text, 3, '0'), 'Asia/Beirut'
        FROM generate_series(1, 130) AS i RETURNING id`.execute(db);
    const shopIds = many.rows.map((row) => row.id);
    const seed = (name: string, ids: string[]) =>
      seedProgram(db, { retailerId: A.id, brandId: CEDAR, shopIds: ids, ownerId: OWNER_A, name });
    const large = await seed('Many shops', shopIds);
    const small = await seed('One shop', [CEDAR1]);
    const customer = await sessionFor(CUSTOMER_1);
    // Progress as the ledger leaves it; the added shops have no paid slots to earn through.
    await sql`
      WITH entry AS (
        INSERT INTO ledger_entries (retailer_id, program_id, program_version, customer_id, shop_id, entry_kind,
          quantity, source_kind, source_ref, earning_inputs, occurred_at, recorded_at)
        SELECT ${A.id}, p.id, 1, ${CUSTOMER_1}, (SELECT ps.shop_id FROM program_shops ps WHERE ps.program_id = p.id LIMIT 1),
               'earn', 1, 'synthetic', 'shops-' || p.id, '{"itemCount":1}', now(), now()
          FROM programs p WHERE p.id IN (${large}, ${small})
        RETURNING id, program_id, retailer_id, customer_id, recorded_at)
      INSERT INTO program_progress (program_id, retailer_id, customer_id, balance, entry_count, last_entry_id, updated_at)
      SELECT program_id, retailer_id, customer_id, 1, 1, id, recorded_at FROM entry`.execute(db);

    const queries: Record<string, number> = {};
    for (const [label, id] of Object.entries({ large, small })) {
      const svc = counted();
      await svc.wallet.program(customer, id);
      queries[label] = svc.sent.length;
    }
    const first = await r.wallet.program(customer, large);
    expect(first).toMatchObject({ shopCount: 130 });
    expect(first.shops).toHaveLength(20);
    const seen = [...first.shops];
    const perPage: number[] = [];
    let cursor = first.nextCursor;
    while (cursor) {
      const svc = counted();
      const page = await svc.wallet.programShops(customer, large, { limit: 20, cursor });
      perPage.push(svc.sent.length);
      expect(isShopsPage(page, cursor, new Set(seen.map((shop) => shop.id)))).toBe(true);
      seen.push(...page.shops);
      cursor = page.nextCursor;
    }
    console.log(`program detail queries: ${JSON.stringify(queries)}; shop pages: ${JSON.stringify(perPage)}`);
    expect(queries).toEqual({ large: 4, small: 4 });
    expect(perPage).toEqual([3, 3, 3, 3, 3, 3]);
    expect(seen.map((shop) => shop.id).sort()).toEqual([...shopIds].sort());
    expect(seen.map((shop) => shop.name)).toEqual(seen.map((shop) => shop.name).sort());
    // A shop of another program, or another list's cursor, continues nothing.
    for (const bad of [`program-shops.${shopIds[3]}`, `wallet.${small}`, `program-shops.${NOWHERE}`])
      expect(await code(r.wallet.programShops(customer, small, { limit: 5, cursor: bad }))).toBe(
        'invalid_request',
      );
  });
});
