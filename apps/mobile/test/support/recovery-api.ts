import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { createDb, SYNTHETIC_PERSONAS } from '@tornaki/db';
import { DEMO_SHOP, prepareCheckoutDemo } from '../../../api/src/demo/checkout-demo.js';
import {
  freePort,
  resetTestDatabase,
  startNode,
  TEST_CODE_KEYS,
  testDatabaseUrl,
  testPool,
  waitFor,
  type RunningProcess,
} from '../../../../tests/support/integration.js';
import { createCheckoutFlow, type CheckoutCall, type CheckoutState } from '../../src/checkout-flow';
import { createTransport } from '../../src/transport';
import type { Spoil } from './wire';

/**
 * The real API process and PostgreSQL for the recovery tests (owner decisions 65A and 65B): the app's own
 * flows and transport, an answer lost or spoiled on its way, and what the database holds afterwards. The
 * customer's part is done through the API, as their own app would. Synthetic data only.
 */
export type Persona = keyof typeof SYNTHETIC_PERSONAS;
type Lost = 'before' | 'after';
export const pool = testPool();
let api: RunningProcess;
let base = '';
/** The demonstration's stamp card and offer. */
export let coffee = '';
export let offerId = '';
/** Sales, attempts and entries recorded before a test are not its own; sales can never be deleted. */
let since = new Date(0);
let id = 0;
export const newId = () => `recovery-${process.pid}-${(id += 1)}`;

/** Answers to spoil on their way, after the server committed what they report. */
const spoils: { end: string; method: string; spoil: Spoil }[] = [];
const network = globalThis.fetch;
/** The next `times` successful answers to `method` at an address that ends with `end`. */
export function spoil(end: string, change: Spoil, { method = 'POST', times = 1 } = {}) {
  for (let n = 0; n < times; n += 1) spoils.push({ end, method, spoil: change });
}
export const spoilsLeft = () => spoils.length;

/** Successful answers kept at the app's door, as the server sent them, until the test lets them in. */
const holds: {
  end: string;
  method: string;
  answers: string[];
  opened: Promise<void>;
  release: () => void;
}[] = [];
/**
 * Hold the answers to requests sent from now on to `method` at an address that ends with `end`. The server
 * is really asked and really answers; the test decides when the app hears it. A test that fails or stops
 * early leaves nothing held: every hold ends with its test.
 */
export function hold(end: string, { method = 'GET' } = {}) {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => (release = resolve));
  const held = { end, method, answers: [] as string[], opened, release };
  holds.push(held);
  return {
    /** The first answer that waits at the door. */
    waiting: () => waitFor(async () => held.answers[0], { what: `an answer from ${end}`, intervalMs: 20 }),
    release,
  };
}

/** The built API on a new database, for the file that calls this. */
export function useRecoveryApi() {
  beforeAll(async () => {
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      const held = holds.find(({ end, method }) => method === init?.method && path.endsWith(end));
      const answer = await network(input, init);
      if (held && answer.ok) {
        const text = await answer.text();
        held.answers.push(text);
        await held.opened;
        return new Response(text, { status: answer.status });
      }
      const at = spoils.findIndex(({ end, method }) => method === init?.method && path.endsWith(end));
      if (at < 0 || !answer.ok) return answer;
      const [{ spoil: change }] = spoils.splice(at, 1) as [(typeof spoils)[number]];
      return new Response(change(await answer.text()), { status: answer.status });
    };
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
    globalThis.fetch = network;
    await api?.stop();
    await pool.end();
  });
  beforeEach(async () => {
    since = (await pool.query('select clock_timestamp() as now')).rows[0].now as Date;
  });
  afterEach(() => {
    for (const { release } of holds.splice(0)) release();
  });
}

/** One sign-in for each person and file: the API limits how often one address may sign in. */
const sessions: Partial<Record<Persona, Promise<{ accessToken: string }>>> = {};

/** A signed-in person whose answers can be lost on the way. */
export async function person(persona: Persona) {
  const transport = createTransport(base);
  const session = await (sessions[persona] ??= transport.call<{ accessToken: string }>(
    'POST',
    '/v1/auth/sessions',
    { credential: `fake-${persona}`, client: 'mobile' },
  ));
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
export type Person = Awaited<ReturnType<typeof person>>;

export async function cashier() {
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
export async function claim(customer: Person, state: CheckoutState) {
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
export const count = async (sql: string, values: unknown[] = []) =>
  Number((await pool.query(sql, values)).rows[0].count);
/** What the test's own purchases left in the database. */
export const recorded = async () => ({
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
export const offersLeft = () =>
  count('select global_remaining as count from offers where id = $1', [offerId]);

/** The reward this customer earned last, with a fresh collection code. */
export async function earnedReward(persona: Persona, customer: Person) {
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
  return { rewardId, code, attempts };
}
