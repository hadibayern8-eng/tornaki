import { describe, expect, it } from 'vitest';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import { DEMO_SHOP } from '../../api/src/demo/checkout-demo.js';
import { waitFor } from '../../../tests/support/integration.js';
import { readTiles, type TilesResponse } from '../src/cashier-tiles';
import { createCheckoutFlow, type CheckoutState, type TillProgram } from '../src/checkout-flow';
import { createCollectionFlow } from '../src/collection-flow';
import {
  cashier,
  claim,
  coffee,
  count,
  earnedReward,
  newId,
  offerId,
  person,
  pool,
  recorded,
  useRecoveryApi,
  type Persona,
} from './support/recovery-api';

/**
 * Owner decision 89, Stage D1, against the real API process and PostgreSQL: what the review asks and the server
 * answers, what "Customer won't scan" leaves behind, and a reward of a program that is over. What counts is read
 * from the database. Synthetic data only.
 */
useRecoveryApi();

/** A state that only time or billing brings about; the history guards are off for this one statement. */
async function arrange(sql: string, values: unknown[] = []) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    await client.query(sql, values);
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}
const sale = (state: CheckoutState) => {
  if (state.kind !== 'sale') throw new Error(`no sale on screen: ${state.kind}`);
  return state;
};
async function tiles(call: Awaited<ReturnType<typeof person>>['call']): Promise<TilesResponse> {
  const read = readTiles(await call('GET', `/v1/shops/${DEMO_SHOP}/program-tiles`), DEMO_SHOP);
  if (!read) throw new Error('unusable tiles');
  return read;
}
/** A cashier whose purchase form knows every program of the shop, as the app does. */
async function till() {
  const who = await person('synthetic-cashier-b');
  await who.call('POST', `/v1/shops/${DEMO_SHOP}/shift`, { 'idempotency-key': newId() });
  const shop = await tiles(who.call);
  const id = (name: string) => shop.tiles.find((tile) => tile.name === name)?.programId as string;
  const flow = createCheckoutFlow({
    call: who.call,
    shopId: DEMO_SHOP,
    programs: shop.tiles.map(({ programId, input }) => ({ programId, input }) as TillProgram),
    locale: () => 'en',
    newId,
    sleep: () => new Promise(() => undefined),
  });
  return { ...who, flow, shop, id };
}
/** Everything a preview must leave as it was. */
const everything = async () =>
  Promise.all(
    ['sales', 'qr_tokens', 'ledger_entries', 'redemptions', 'idempotency_records', 'audit_events'].map(
      (table) => count(`select count(*) from ${table}`),
    ),
  );

describe('the review', () => {
  it('every mechanic and the exclusive choice: the server’s answer is read, writes nothing, and the sale agrees', async () => {
    const { flow, id } = await till();
    flow.open(id('Harbor coffee card'));
    flow.addProgram(id('Harbor visits'));
    flow.addProgram(id('Harbor points'));
    flow.setField((fields) => ({
      ...fields,
      programs: { [id('Harbor coffee card')]: '2', [id('Harbor points')]: '7.50' },
      transactionSpend: { USD: '9' },
    }));
    const before = await everything();
    await flow.review();
    expect(await everything()).toEqual(before);
    const reviewed = flow.getState();
    if (reviewed.kind !== 'form' || reviewed.preview?.status !== 'ready') throw new Error('no preview');
    const facts = (options: { kind: string; programs: { programId: string; quantity: number }[] }[]) =>
      options.map(({ kind, programs }) => ({
        kind,
        programs: programs.map(({ programId, quantity }) => `${programId} ${quantity}`).sort(),
      }));
    const preview = facts(reviewed.preview.value.options);
    expect(preview).toEqual([
      {
        kind: 'sharing_set',
        programs: [`${id('Harbor coffee card')} 2`, `${id('Harbor visits')} 1`].sort(),
      },
      { kind: 'exclusive', programs: [`${id('Harbor points')} 7`] },
    ]);
    await flow.submit();
    expect(facts(sale(flow.getState()).sale.selection?.options ?? [])).toEqual(preview);
    flow.close();
  });

  it('a total below the minimum is explained, never counted', async () => {
    const { flow, id } = await till();
    flow.open(id('Harbor visits'));
    flow.setField((fields) => ({ ...fields, transactionSpend: { USD: '4.99' } }));
    await flow.review();
    expect(flow.getState()).toMatchObject({
      preview: { status: 'ready', value: { options: [] } },
    });
    const state = flow.getState();
    const excluded =
      state.kind === 'form' && state.preview?.status === 'ready' ? state.preview.value.excluded : [];
    expect(excluded.find(({ programId }) => programId === id('Harbor visits'))?.reason).toBe(
      'below_minimum_spend',
    );
    flow.close();
  });

  it.each([true, false])(
    'an offer that earns loyalty: %s — the app is told so, and the credit follows it',
    async (earns) => {
      await arrange('update offers set earns_loyalty = $2 where id = $1', [offerId, earns]);
      const customer = await person(earns ? 'synthetic-customer-1' : 'synthetic-customer-2');
      const { flow } = await till();
      flow.open(coffee);
      await waitFor(async () => {
        const state = flow.getState();
        return state.kind === 'form' && state.offers.length > 0 ? true : undefined;
      });
      const state = flow.getState();
      const offer = state.kind === 'form' ? state.offers.find(({ id }) => id === offerId) : undefined;
      expect(offer).toMatchObject({ earnsLoyalty: earns, kind: 'capped' });
      flow.setField((fields) => ({ ...fields, programs: { [coffee]: '2' }, offerId }));
      await flow.submit();
      expect(sale(flow.getState()).sale.offer).toMatchObject({ earnsLoyalty: earns });
      await claim(customer, flow.getState());
      flow.pause();
      flow.resumeVisible();
      await waitFor(async () => (sale(flow.getState()).sale.status === 'approved' ? true : undefined));
      await flow.confirmPaid(`R-L-${earns}`, '');
      expect((await recorded()).credits).toEqual(earns ? [2] : []);
      await arrange('update offers set earns_loyalty = true where id = $1', [offerId]);
      flow.close();
    },
  );
});

describe('the customer will not scan', () => {
  const issued = async (receipt = '') => {
    const who = await cashier();
    who.flow.open(coffee);
    who.type('2');
    who.flow.setField((fields) => ({ ...fields, receiptReference: receipt }));
    await who.flow.submit();
    return { ...who, shown: sale(who.flow.getState()) };
  };
  const trail = async (saleId: string) =>
    (
      await pool.query(`select action from audit_events where details->>'saleId' = $1 order by occurred_at`, [
        saleId,
      ])
    ).rows.map(({ action }) => action as string);

  it('the sale stays as being corrected, unscanned: nothing voided, paid or credited; its receipt can be used again', async () => {
    const first = await issued('D89-0001');
    await first.flow.decline();
    const saleId = first.shown.sale.id;
    expect(first.flow.getState()).toMatchObject({ kind: 'closed', last: { saleId, outcome: 'unscanned' } });
    const row = (await pool.query('select status, void_reason from sales where id = $1', [saleId])).rows[0];
    expect(row).toEqual({ status: 'editing', void_reason: null });
    expect(await trail(saleId)).toEqual(['sale.created', 'sale.edited']);
    await expect(claim(await person('synthetic-customer-1'), first.shown)).rejects.toMatchObject({
      status: expect.any(Number),
    });
    expect((await recorded()).credits).toEqual([]);

    // The bill is rung up once more, for a customer who does scan.
    const second = await issued('D89-0001');
    await claim(await person('synthetic-customer-1'), second.shown);
    expect(await recorded()).toMatchObject({ credits: [2], offerUses: [] });
    // It is not among the sales a manager must still resolve at the end of the shift.
    const manager = await person('synthetic-manager-b');
    const open = await manager.call<{ sales: { id: string }[] }>(
      'GET',
      `/v1/shops/${DEMO_SHOP}/sales?scope=reconciliation`,
    );
    expect(open.sales.map(({ id }) => id)).not.toContain(saleId);
    first.flow.close();
    second.flow.close();
  });

  it('opened again, it gets a fresh QR and is credited once', async () => {
    const { flow, shown } = await issued();
    await flow.decline();
    await flow.show(shown.sale.id);
    await flow.edit();
    await flow.submit();
    await claim(await person('synthetic-customer-2'), flow.getState());
    expect(await recorded()).toMatchObject({ sales: ['claimed'], credits: [2] });
    flow.close();
  });

  it.each(['before', 'after'] as const)(
    'its answer lost %s it was recorded: one request identity, one edit',
    async (when) => {
      const { flow, shown, lose, requests } = await issued();
      lose('/edit', when);
      await flow.decline();
      if (when === 'before') {
        expect(flow.getState()).toMatchObject({
          kind: 'sale',
          leaving: true,
          uncertain: { command: 'edit' },
        });
        await flow.decline();
        flow.leave();
        flow.back();
        expect(flow.getState().kind).toBe('sale');
        await flow.retry();
      }
      expect(flow.getState()).toMatchObject({ kind: 'closed', last: { outcome: 'unscanned' } });
      expect(requests('/edit')).toMatchObject({ sent: when === 'before' ? 2 : 1, keys: 1 });
      expect(await trail(shown.sale.id)).toEqual(['sale.created', 'sale.edited']);
      flow.close();
    },
  );

  it('a scan at the same moment: exactly one of the two wins, and the app says which', async () => {
    const customer = await person('synthetic-customer-1');
    for (let round = 0; round < 6; round += 1) {
      const { flow, shown } = await issued();
      const [scan] = await Promise.allSettled([claim(customer, shown), flow.decline()]);
      const { status } = (await pool.query('select status from sales where id = $1', [shown.sale.id]))
        .rows[0];
      const state = flow.getState();
      if (scan.status === 'fulfilled') {
        expect(['scanned', 'claimed']).toContain(status);
        expect(state).toMatchObject({
          kind: 'closed',
          last: { outcome: expect.stringMatching(/scanned|claimed/) },
        });
        expect(state.kind === 'closed' && state.last?.outcome).not.toBe('unscanned');
      } else {
        expect(status).toBe('editing');
        expect(state).toMatchObject({ kind: 'closed', last: { outcome: 'unscanned' } });
      }
      flow.close();
    }
  });
});

describe('a reward when nothing can be earned', () => {
  // A program gives each customer one reward, so each test has its own customer.
  const collect = async (persona: Persona, code: string, rewardId: string) => {
    const staff = await person('synthetic-cashier-b');
    const shopper = await person(persona);
    const shop = await tiles(staff.call);
    const flow = createCollectionFlow({
      call: staff.call,
      shopId: DEMO_SHOP,
      newId,
      setTimer: () => 0,
      clearTimer: () => undefined,
    });
    flow.open();
    flow.setCode(code);
    await flow.verify();
    await flow.issueQr();
    const state = flow.getState();
    if (state.kind !== 'attempt' || !state.qr) throw new Error(`no collection QR: ${JSON.stringify(state)}`);
    const token = new URL(state.qr.url).hash.replace(/^#t=/, '');
    await shopper.call('POST', '/v1/collections/confirm', { 'idempotency-key': newId() }, { token });
    flow.dispose();
    const { status } = (await pool.query('select status from program_rewards where id = $1', [rewardId]))
      .rows[0];
    return { shop, status };
  };
  const earn = async (persona: Persona) => {
    const shopper = await person(persona);
    const have = async () =>
      count(`select count(*) from program_rewards where status = 'earned' and customer_id = $1`, [
        SYNTHETIC_PERSONAS[persona].userId,
      ]);
    if ((await have()) === 0) {
      const who = await cashier();
      who.flow.open(coffee);
      who.type('10');
      await who.flow.submit();
      await claim(shopper, who.flow.getState());
      who.flow.close();
    }
    return earnedReward(persona, shopper);
  };

  it('a frozen shop: no program is available, and the reward is still handed over', async () => {
    const { rewardId, code } = await earn('synthetic-customer-1');
    await arrange(
      `update subscriptions set status = 'frozen', frozen_at = now(), freeze_reason = 'renewal_failed'
       where retailer_id = (select retailer_id from shops where id = $1)`,
      [DEMO_SHOP],
    );
    const { shop, status } = await collect('synthetic-customer-1', code, rewardId);
    expect(shop.operationalStatus).toBe('frozen');
    expect(shop.tiles.some((tile) => tile.status === 'available')).toBe(false);
    expect(status).toBe('collected');
    await arrange(
      `update subscriptions set status = 'active', frozen_at = null, freeze_reason = null
       where retailer_id = (select retailer_id from shops where id = $1)`,
      [DEMO_SHOP],
    );
  });

  it('a pickup extended past the end of every program: no tile at all, and the reward is handed over (D88-F01)', async () => {
    const { rewardId, code } = await earn('synthetic-customer-2');
    await arrange(
      `update program_rewards set individual_collect_until = now() + interval '7 days' where id = $1`,
      [rewardId],
    );
    await arrange(`update programs set ends_at = now() - interval '1 hour'`);
    const { shop, status } = await collect('synthetic-customer-2', code, rewardId);
    expect(shop.tiles).toEqual([]);
    expect(status).toBe('collected');
  });
});
