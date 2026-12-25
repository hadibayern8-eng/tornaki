import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, SYNTHETIC_PERSONAS } from '@tornaki/db';
import { DEMO_SHOP, prepareCheckoutDemo } from '../../api/src/demo/checkout-demo.js';
import {
  freePort,
  resetTestDatabase,
  startNode,
  TEST_CODE_KEYS,
  testDatabaseUrl,
  testPool,
  waitFor,
  type RunningProcess,
} from '../../../tests/support/integration.js';
import { createCheckoutFlow, type CheckoutCall, type CheckoutState } from '../src/checkout-flow';
import { createCollectionFlow } from '../src/collection-flow';
import { createTransport } from '../src/transport';

/**
 * Owner decision 65A against the real API process and PostgreSQL: the app's own flows and transport, with
 * one answer lost on the way, before the request arrives or after the server committed it. While it is
 * unanswered every action that could leave, edit or replace it is tried; then Try again, and the purchase
 * or collection is finished legitimately. What counts is read from the database. The customer's part is
 * done through the API, as their own app would.
 */
type Persona = keyof typeof SYNTHETIC_PERSONAS;
type Lost = 'before' | 'after';
interface Attempt {
  attemptId: string;
}
const pool = testPool();
let api: RunningProcess;
let base = '';
let coffee = '';
let offerId = '';
/** Sales, attempts and entries recorded before a test are not its own; sales can never be deleted. */
let since = new Date(0);
let id = 0;
const newId = () => `recovery-${process.pid}-${(id += 1)}`;

beforeAll(async () => {
  await resetTestDatabase(pool);
  const demo = await prepareCheckoutDemo(createDb(pool));
  coffee = demo.programs.find(({ name }) => name === 'Harbor coffee card')?.id as string;
  offerId = demo.offerId;
  for (const [persona, e164] of [
    ['synthetic-customer-1', '+12025550151'],
    ['synthetic-customer-2', '+12025550152'],
  ] as const)
    await pool.query(
      `insert into verified_phones (user_id, e164, verified_via, verified_at)
       values ($1, $2, 'whatsapp_code', now()) on conflict do nothing`,
      [SYNTHETIC_PERSONAS[persona].userId, e164],
    );
  const port = await freePort();
  api = startNode('apps/api/dist/main.js', {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'disabled',
    MFA_MODE: 'fake',
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    DATABASE_URL: testDatabaseUrl(),
  });
  base = `http://127.0.0.1:${port}`;
  await waitFor(async () => ((await fetch(`${base}/v1/health/ready`)).ok ? true : undefined), {
    what: 'the API',
  });
});
afterAll(async () => {
  await api?.stop();
  await pool.end();
});
beforeEach(async () => {
  since = (await pool.query('select clock_timestamp() as now')).rows[0].now as Date;
});

/** A signed-in person whose answers can be lost on the way. */
async function person(persona: Persona) {
  const transport = createTransport(base);
  const session = await transport.call<{ accessToken: string }>('POST', '/v1/auth/sessions', {
    credential: `fake-${persona}`,
    client: 'mobile',
  });
  const losses: { end: string; when: Lost }[] = [];
  const sent: { path: string; key?: string; body: unknown }[] = [];
  const call: CheckoutCall = async (method, path, headers, body, signal) => {
    if (method === 'POST') sent.push({ path, key: headers?.['idempotency-key'], body });
    const at = losses.findIndex(({ end }) => method === 'POST' && path.endsWith(end));
    const loss = at < 0 ? undefined : losses.splice(at, 1)[0];
    if (loss?.when === 'before') throw { code: 'network' };
    const answer = await transport.call(method, path, body, session.accessToken, headers, signal);
    if (loss) throw { code: 'network' };
    return answer as never;
  };
  const requests = (end: string) => {
    const matching = sent.filter(({ path }) => path.endsWith(end));
    return { sent: matching.length, keys: new Set(matching.map(({ key }) => key)).size, all: matching };
  };
  return { call, requests, lose: (end: string, when: Lost) => void losses.push({ end, when }) };
}
type Person = Awaited<ReturnType<typeof person>>;

async function cashier() {
  const who = await person('synthetic-cashier-b');
  await who.call('POST', `/v1/shops/${DEMO_SHOP}/shift`, { 'idempotency-key': newId() });
  const flow = createCheckoutFlow({
    call: who.call,
    shopId: DEMO_SHOP,
    programs: [{ programId: coffee, input: { kind: 'item_quantity', reuseKey: 'item' } }] as never,
    locale: () => 'en',
    newId,
    sleep: () => new Promise(() => undefined),
  });
  return {
    ...who,
    flow,
    type: (cups: string) => flow.setField((fields) => ({ ...fields, programs: { [coffee]: cups } })),
    /** Everything the screen, or a control that forgot to be disabled, could do instead of Try again. */
    everyWayOut: async () => {
      flow.back();
      flow.leave();
      flow.done();
      flow.setField((fields) => ({ ...fields, programs: { [coffee]: '9' }, offerId: null }));
      flow.open(coffee);
      await Promise.all([flow.openParked(), flow.edit(), flow.regenerate(), flow.voidSale('bill_cancelled')]);
      flow.pause();
      flow.resumeVisible();
    },
  };
}
/** The customer scans the QR and keeps the purchase, as the web page or their app does. */
async function claim(customer: Person, state: CheckoutState) {
  if (state.kind !== 'sale' || !state.qr) throw new Error('no QR on screen');
  const scan = await customer.call<{ pendingToken: string }>(
    'POST',
    '/v1/claims/scan',
    {},
    {
      qrToken: state.qr.token,
    },
  );
  await customer.call(
    'POST',
    '/v1/claims',
    { 'idempotency-key': newId() },
    { pendingToken: scan.pendingToken },
  );
}
const count = async (sql: string, values: unknown[] = []) =>
  Number((await pool.query(sql, values)).rows[0].count);
/** What the test's own purchases left in the database. */
const recorded = async () => ({
  sales: (await pool.query('select status from sales where created_at > $1', [since])).rows.map(
    ({ status }) => status as string,
  ),
  credits: (
    await pool.query(
      `select quantity::int from ledger_entries where entry_kind = 'earn' and recorded_at > $1`,
      [since],
    )
  ).rows.map(({ quantity }) => quantity as number),
  offerUses: (await pool.query('select status from redemptions where approved_at > $1', [since])).rows.map(
    ({ status }) => status as string,
  ),
});
const offersLeft = () => count('select global_remaining as count from offers where id = $1', [offerId]);

describe('a purchase whose answer is lost', () => {
  it.each([
    ['after', 'synthetic-customer-1'],
    ['before', 'synthetic-customer-2'],
  ] as const)('%s it was committed: one purchase, one offer use, one credit', async (when, persona) => {
    const { call: _, flow, type, everyWayOut, lose, requests } = await cashier();
    const left = await offersLeft();
    flow.open(coffee);
    type('2');
    flow.setField((fields) => ({ ...fields, offerId }));
    lose('/sales', when);
    await flow.submit();
    const lost = flow.getState();
    expect(lost).toMatchObject({ kind: 'form', unconfirmed: true });
    expect((await recorded()).sales).toEqual(when === 'after' ? ['issued'] : []);
    await everyWayOut();
    expect(flow.getState()).toEqual(lost);

    await flow.submit();
    const purchase = requests('/sales');
    expect(purchase).toMatchObject({ sent: 2, keys: 1 });
    expect(purchase.all[1]).toEqual(purchase.all[0]);
    expect((await recorded()).sales).toEqual(['issued']);

    // On to a legitimate end, with the payment's answer lost in the same way.
    await claim(await person(persona), flow.getState());
    flow.pause();
    flow.resumeVisible();
    await waitFor(async () => {
      const state = flow.getState();
      return state.kind === 'sale' && state.sale.status === 'approved' ? true : undefined;
    });
    lose('/confirm-paid', when);
    await flow.confirmPaid(`R-${when}`, '');
    if (when === 'before') {
      expect(flow.getState()).toMatchObject({ uncertain: { command: 'confirm-paid' } });
      await everyWayOut();
      await flow.retry();
      expect(requests('/confirm-paid')).toMatchObject({ sent: 2, keys: 1 });
    }
    expect(flow.getState()).toMatchObject({ sale: { status: 'settled' }, uncertain: null });
    expect(await recorded()).toEqual({ sales: ['settled'], credits: [2], offerUses: ['settled'] });
    expect(await offersLeft()).toBe(left - 1);
    flow.done();
    expect(flow.getState().kind).toBe('closed');
    flow.close();
  });
});

describe('a correction whose answer is lost', () => {
  it.each(['after', 'before'] as const)(
    '%s it was committed: the same purchase, corrected once',
    async (when) => {
      const { flow, type, everyWayOut, lose, requests } = await cashier();
      flow.open(coffee);
      type('2');
      await flow.submit();
      lose('/edit', when);
      await flow.edit();
      // The server may have opened it already: Edit then needs no second request.
      await flow.edit();
      expect(requests('/edit')).toMatchObject({ sent: when === 'after' ? 1 : 2, keys: 1 });
      type('4');
      lose('/qr', when);
      await flow.submit();
      const lost = flow.getState();
      expect(lost).toMatchObject({ kind: 'form', unconfirmed: true });
      await everyWayOut();
      expect(flow.getState()).toEqual(lost);
      await flow.submit();
      const [first, second] = requests('/qr').all;
      expect(second).toEqual(first);
      await claim(await person('synthetic-customer-2'), flow.getState());
      expect(await recorded()).toEqual({ sales: ['claimed'], credits: [4], offerUses: [] });
      flow.close();
    },
  );
});

describe('a reward verification whose answer is lost', () => {
  it.each([
    ['after', 'synthetic-customer-1'],
    ['before', 'synthetic-customer-2'],
  ] as const)('%s it was committed: one reservation and one collection', async (when, persona) => {
    const { call, requests, lose, flow: checkout, type } = await cashier();
    const customer = await person(persona);
    checkout.open(coffee);
    type('10');
    await checkout.submit();
    await claim(customer, checkout.getState());
    checkout.close();
    const rewardId = (
      await pool.query(
        `select id from program_rewards where customer_id = $1 and status = 'earned' order by earned_at desc`,
        [SYNTHETIC_PERSONAS[persona].userId],
      )
    ).rows[0].id as string;
    const { code } = await customer.call<{ code: string }>('POST', `/v1/me/rewards/${rewardId}/code`, {
      'idempotency-key': newId(),
    });
    const attempts = async () =>
      (
        await pool.query('select status from reward_collection_attempts where reward_id = $1', [rewardId])
      ).rows.map(({ status }) => status as string);

    let poll: (() => void) | null = null;
    const flow = createCollectionFlow({
      call,
      shopId: DEMO_SHOP,
      newId,
      setTimer: (run) => (poll = run),
      clearTimer: () => (poll = null),
    });
    const everyWayOut = () => {
      flow.back();
      flow.close();
      flow.open(coffee);
      flow.setCode('ZZZZZZ');
    };
    flow.open(coffee);
    flow.setCode(code);
    lose('/reward-collections', when);
    await flow.verify();
    const lost = flow.getState();
    expect(lost).toMatchObject({ kind: 'entry', unconfirmed: true });
    expect(await attempts()).toEqual(when === 'after' ? ['reserved'] : []);
    everyWayOut();
    expect(flow.getState()).toEqual(lost);
    await flow.retry();
    const verification = requests('/reward-collections');
    expect(verification).toMatchObject({ sent: 2, keys: 1 });
    expect(verification.all[1]).toEqual(verification.all[0]);
    const { attemptId } = (flow.getState() as { attempt: Attempt }).attempt;
    expect(await attempts()).toEqual(['reserved']);
    everyWayOut();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', attempt: { attemptId, status: 'reserved' } });

    lose('/qr', when);
    await flow.issueQr();
    everyWayOut();
    await flow.cancel();
    expect(flow.getState()).toMatchObject({ unconfirmed: 'qr' });
    await flow.retry();
    // A QR whose answer was lost cannot be shown again: a fresh one replaces it.
    if (when === 'after') await flow.issueQr();
    const state = flow.getState();
    if (state.kind !== 'attempt' || !state.qr) throw new Error('no collection QR on screen');
    await customer.call(
      'POST',
      '/v1/collections/confirm',
      { 'idempotency-key': newId() },
      {
        token: state.qr.url.split('#t=')[1],
      },
    );
    (poll as (() => void) | null)?.();
    await waitFor(async () => {
      const now = flow.getState();
      return now.kind === 'attempt' && now.attempt.status === 'confirmed' ? true : undefined;
    });
    flow.back();
    expect(flow.getState().kind).toBe('closed');
    expect(await attempts()).toEqual(['confirmed']);
    expect(requests('/cancel').sent).toBe(0);
    expect(
      await count(`select count(*) from program_rewards where id = $1 and status = 'collected'`, [rewardId]),
    ).toBe(1);
    flow.dispose();
  });
});
