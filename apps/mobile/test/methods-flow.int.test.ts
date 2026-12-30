import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  freePort,
  latestCode,
  resetTestDatabase,
  startNode,
  TEST_CODE_KEYS,
  testDatabaseUrl,
  testPool,
  waitFor,
  type RunningProcess,
} from '../../../tests/support/integration.js';
import type { CheckoutCall } from '../src/checkout-flow';
import type { Provider } from '../src/confirmation/providers';
import { createMethodsFlow } from '../src/profile/methods-flow';
import { createSessionRefresher } from '../src/refresh';
import { createSignInFlow, type Persona } from '../src/sign-in-flow';
import { createTransport } from '../src/transport';
import { ControlledStorage } from './support/controls';

/**
 * Adding and removing sign-in methods by the app's own transport, credential owner and flows, against the built API on
 * real PostgreSQL (owner decision 78, Stage C4.3.2). The server's rules are in apps/api/test/identity-*.int.test.ts,
 * every refused or late answer in methods-flow.test.ts. Synthetic people and numbers only.
 */
const pool = testPool();
let running: RunningProcess;
let base: string;
let sinkDir: string;

beforeAll(async () => {
  sinkDir = await mkdtemp(join(tmpdir(), 'tornaki-sink-'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  await resetTestDatabase(pool);
  running = startNode('apps/api/dist/main.js', {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'fake',
    MFA_MODE: 'fake',
    LOCAL_CODE_SINK_DIR: sinkDir,
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    TRUST_PROXY_HOPS: '1',
    DATABASE_URL: testDatabaseUrl(),
  });
  await waitFor(async () => ((await fetch(`${base}/v1/health/ready`)).ok ? true : undefined), {
    what: `API ready. Output:\n${running.output()}`,
  });
});
beforeEach(() => resetTestDatabase(pool));
/**
 * The requests of all phones still on their way. The app reads the methods again after some answers without making
 * anybody wait; such a read must be over before the next test empties the database, or the two can deadlock.
 */
let onTheirWay = 0;
afterEach(async () => {
  await waitFor(async () => (onTheirWay === 0 ? true : undefined), { what: 'the last requests' });
});
afterAll(async () => {
  await running?.stop();
  await pool.end();
});

/** A phone with somebody signed in, on *Account access*. `lose` drops the next answer to a request of this kind. */
async function phone(id: string, method: Provider) {
  const storage = new ControlledStorage();
  const transport = createTransport(base);
  const refresher = createSessionRefresher({ http: transport.http, storage });
  const signIn = createSignInFlow({ call: transport.call, refresher });
  await signIn.start();
  await signIn.choose(method);
  await signIn.signInAs({ id, method, displayName: '', hasAccount: true } satisfies Persona);
  const { step } = signIn.getState();
  if (step.kind !== 'done') throw new Error(JSON.stringify(signIn.getState().error));
  const lost = new Set<string>();
  const sent: { key: string; body?: unknown }[] = [];
  const call = (async (verb, path, headers, body, signal) => {
    const key = `${verb} ${path.replace(/[0-9a-f-]{36}/, ':id')}`;
    sent.push({ key, body });
    onTheirWay += 1;
    const answer = await signIn.authed(verb, path, headers, body, signal).finally(() => (onTheirWay -= 1));
    if (lost.delete(key)) throw { code: 'network' };
    return answer;
  }) as CheckoutCall;
  const limit: { ms?: number } = {};
  const flow = createMethodsFlow({
    call,
    get deadlineMs() {
      return limit.ms;
    },
    session: { ended: (notice) => void signIn.endedByServer(notice), expect: signIn.expectEnd },
  });
  await flow.open();
  const { sessionId, accessToken } = step.session;
  return {
    signIn,
    storage,
    flow,
    sessionId,
    accessToken,
    sent,
    limit,
    lose: (key: string) => void lost.add(key),
    count: (key: string) => sent.filter((one) => one.key === key).length,
    methods() {
      const access = flow.access.getState();
      if (access.status !== 'ready') throw new Error(JSON.stringify(access));
      return access.value.methods;
    },
  };
}
type Phone = Awaited<ReturnType<typeof phone>>;
const LINK = 'POST /v1/me/identities';
const REMOVE = 'DELETE /v1/me/identities/:id';

/** The sign-in was long ago, so a change needs its own confirmation. */
const longAgo = ({ sessionId }: Phone) =>
  pool.query("UPDATE sessions SET authenticated_at = now() - interval '1 hour' WHERE id = $1", [sessionId]);
/** The flow has read what it needs. */
const settled = (flow: Phone['flow']) =>
  waitFor(
    async () => {
      const { proof, offer, page } = flow.getState();
      if (page === 'add') return offer === 'open' || undefined;
      return (proof.status === 'ready' && !proof.reading) || undefined;
    },
    { what: 'the page' },
  );
async function pick({ flow }: Phone, id: string) {
  const person = flow.getState().people.find((one) => one.id === id);
  if (!person) throw new Error(JSON.stringify(flow.getState()));
  await flow.pick(person);
}
async function beginAdding(device: Phone, method: Provider) {
  device.flow.link();
  await settled(device.flow);
  device.flow.add(method);
  await settled(device.flow);
}
async function add(device: Phone, method: Provider, person: string) {
  await beginAdding(device, method);
  await device.flow.confirmNew();
  await pick(device, person);
}
async function askToRemove(device: Phone, method: string) {
  const wanted = device.methods().find((entry) => entry.method === method);
  if (!wanted) throw new Error(`no ${method}`);
  device.flow.askToRemove(wanted.id);
  await settled(device.flow);
}
const users = async () => (await pool.query('SELECT 1 FROM users')).rowCount;
const owners = async (subject: string) =>
  (
    await pool.query<{ user_id: string }>(
      'SELECT user_id FROM linked_identities WHERE subject = $1 AND unlinked_at IS NULL',
      [subject],
    )
  ).rows;

describe('adding', () => {
  it('confirmed with the account, then with the provider: one account, and both sign in to it', async () => {
    const mine = await phone('synthetic-customer-1', 'google');
    const before = await users();
    await longAgo(mine);
    await beginAdding(mine, 'apple');
    expect(mine.flow.allowed()).toBe(false);
    await mine.flow.choose('google', 'en');
    await pick(mine, 'synthetic-customer-1');
    expect(mine.flow.allowed()).toBe(true);
    await mine.flow.confirmNew();
    await pick(mine, 'synthetic-spare-apple');
    expect(mine.flow.getState().outcome).toEqual({ kind: 'added', method: 'apple' });
    expect(mine.methods().map(({ method, current }) => [method, current])).toEqual([
      ['google', true],
      ['apple', false],
    ]);
    expect(await users()).toBe(before);
    const other = await phone('synthetic-spare-apple', 'apple');
    expect(other.methods().map(({ id }) => id)).toEqual(mine.methods().map(({ id }) => id));
    expect(await users()).toBe(before);
    // The confirmation was used up by this change.
    await beginAdding(mine, 'facebook');
    expect(mine.flow.allowed()).toBe(false);
  });

  it("somebody else's sign-in stays theirs", async () => {
    const mine = await phone('synthetic-customer-1', 'google');
    const theirs = await owners('synthetic-customer-2');
    await add(mine, 'apple', 'synthetic-customer-2');
    expect(mine.flow.getState()).toMatchObject({
      page: 'control',
      error: { code: 'identity_linked_to_another_account' },
    });
    expect(await owners('synthetic-customer-2')).toEqual(theirs);
    expect(mine.signIn.getState().step.kind).toBe('done');
  });

  it('its answer lost: found in the list, and linked once', async () => {
    const mine = await phone('synthetic-customer-1', 'google');
    mine.lose(LINK);
    await add(mine, 'apple', 'synthetic-spare-apple');
    await waitFor(async () => mine.flow.getState().outcome ?? undefined, { what: 'the outcome' });
    expect(mine.flow.getState().outcome).toEqual({ kind: 'present', method: 'apple' });
    expect(mine.count(LINK)).toBe(1);
    expect(await owners('synthetic-spare-apple')).toHaveLength(1);
  });
});

/** Decision 78A, C43.2-03: the transaction waits for the account's lock, held by the test, until the app has given up. */
describe('a change that the server makes after the app gave it up', () => {
  /** `act` sends the change. Answers with what lets the server go on, once the app has read the methods without it. */
  async function givenUp(mine: Phone, act: () => Promise<void>) {
    const [owner] = await owners('synthetic-customer-1');
    const blocker = await pool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `user-identities:${owner?.user_id}`,
    ]);
    const release = async () => {
      await blocker.query('COMMIT');
      blocker.release();
    };
    try {
      mine.limit.ms = 500;
      await act();
      mine.limit.ms = undefined;
      await waitFor(async () => (mine.flow.getState().operation === 'retry' ? true : undefined), {
        what: 'the methods, read without the change',
      });
    } catch (failure) {
      await release();
      throw failure;
    }
    return release;
  }

  it('adding: in doubt, not failed; found later; sent once and linked once', async () => {
    const mine = await phone('synthetic-customer-1', 'google');
    await beginAdding(mine, 'apple');
    await mine.flow.confirmNew();
    const release = await givenUp(mine, () => pick(mine, 'synthetic-spare-apple'));
    expect(mine.flow.getState()).toMatchObject({ outcome: null, doubt: { change: { method: 'apple' } } });
    expect(await owners('synthetic-spare-apple')).toEqual([]);
    await release();
    await waitFor(async () => (await owners('synthetic-spare-apple'))[0], { what: 'the late change' });
    await mine.flow.refresh();
    expect(mine.flow.getState()).toMatchObject({
      doubt: null,
      outcome: { kind: 'present', method: 'apple' },
    });
    expect(mine.count(LINK)).toBe(1);
  });

  it('removing, tried again while the first is still waiting: removed once, and no other method', async () => {
    const mine = await phone('synthetic-customer-1', 'google');
    await add(mine, 'apple', 'synthetic-spare-apple');
    await askToRemove(mine, 'apple');
    const release = await givenUp(mine, () => mine.flow.remove());
    await settled(mine.flow);
    const again = mine.flow.sendAgain();
    await release();
    await again;
    await waitFor(async () => mine.flow.getState().outcome ?? undefined, { what: 'the outcome' });
    expect(mine.flow.getState()).toMatchObject({ doubt: null, outcome: { kind: 'gone', method: 'apple' } });
    expect(mine.count(REMOVE)).toBe(2);
    expect(mine.methods().map(({ method }) => method)).toEqual(['google']);
    const audit = await pool.query("SELECT 1 FROM audit_events WHERE action = 'identity.unlinked'");
    expect(audit.rowCount).toBe(1);
  });
});

describe('removing', () => {
  it('another method, confirmed by a WhatsApp code: its phone notices, this one goes on', async () => {
    const mine = await phone('synthetic-customer-1', 'google');
    await add(mine, 'apple', 'synthetic-spare-apple');
    const e164 = '+12025550171';
    await pool.query(
      `INSERT INTO verified_phones (user_id, e164, verified_via, verified_at)
       SELECT user_id, $1, 'whatsapp_code', now() FROM linked_identities WHERE subject = 'synthetic-customer-1'`,
      [e164],
    );
    // A number for contact confirms nobody.
    await longAgo(mine);
    await askToRemove(mine, 'apple');
    const { proof } = mine.flow.getState();
    expect(proof.status === 'ready' && proof.value.methods.map(({ method }) => method).sort()).toEqual([
      'apple',
      'google',
    ]);
    await pool.query(
      `INSERT INTO linked_identities (user_id, method, issuer, subject)
       SELECT user_id, 'phone', 'tornaki-phone', e164 FROM verified_phones WHERE e164 = $1`,
      [e164],
    );
    await mine.flow.refresh();
    await settled(mine.flow);
    const theirs = await phone('synthetic-spare-apple', 'apple');
    mine.flow.verify();
    await mine.flow.choose('phone', 'ar');
    expect(mine.flow.getState()).toMatchObject({ view: 'code', error: null });
    mine.flow.setDigits(await latestCode(sinkDir, e164));
    await mine.flow.checkCode();
    expect(mine.flow.getState()).toMatchObject({ page: 'remove', error: null });
    await mine.flow.remove();
    expect(mine.flow.getState().outcome).toEqual({ kind: 'removed', method: 'apple' });
    expect(mine.methods().map(({ method }) => method)).toEqual(['google', 'phone']);
    await theirs.flow.refresh();
    expect(theirs.signIn.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain' });
    expect(theirs.storage.value).toBeNull();
    expect(mine.signIn.getState().step.kind).toBe('done');
  });

  it('the method of this session: signed out with the reason; the removed one opens a new account', async () => {
    const mine = await phone('synthetic-customer-1', 'google');
    await add(mine, 'apple', 'synthetic-spare-apple');
    const [account] = await owners('synthetic-customer-1');
    await askToRemove(mine, 'google');
    await mine.flow.remove();
    await waitFor(async () => (mine.signIn.getState().step.kind === 'start' ? true : undefined), {
      what: 'the sign-in page',
    });
    expect(mine.signIn.getState().notice).toBe('methodRemoved');
    expect([mine.storage.value, mine.storage.marker]).toEqual([null, null]);
    expect(mine.count(REMOVE)).toBe(1);
    expect(await owners('synthetic-spare-apple')).toEqual([account]);
    const before = await users();
    await phone('synthetic-spare-apple', 'apple');
    expect(await users()).toBe(before);
    await phone('synthetic-customer-1', 'google');
    const opened = await owners('synthetic-customer-1');
    expect(opened).toHaveLength(1);
    expect(opened).not.toEqual([account]);
    expect(await users()).toBe((before ?? 0) + 1);
  });

  it('the same, its answer lost: signed out, and only that nobody knows', async () => {
    const mine = await phone('synthetic-customer-1', 'google');
    await add(mine, 'apple', 'synthetic-spare-apple');
    await askToRemove(mine, 'google');
    mine.lose(REMOVE);
    await mine.flow.remove();
    await waitFor(async () => (mine.signIn.getState().step.kind === 'start' ? true : undefined), {
      what: 'the sign-in page',
    });
    expect(mine.signIn.getState().notice).toBe('removalUnknown');
    expect(mine.storage.value).toBeNull();
    expect(mine.count(REMOVE)).toBe(1);
  });

  it('two phones, each removing the method of the other: one way to sign in stays', async () => {
    const google = await phone('synthetic-customer-1', 'google');
    await add(google, 'apple', 'synthetic-spare-apple');
    const apple = await phone('synthetic-spare-apple', 'apple');
    await Promise.all([askToRemove(google, 'apple'), askToRemove(apple, 'google')]);
    await Promise.all([google.flow.remove(), apple.flow.remove()]);
    const signedIn = [google, apple].filter(({ signIn }) => signIn.getState().step.kind === 'done');
    expect(signedIn).toHaveLength(1);
    expect(signedIn[0]?.flow.getState().outcome).toMatchObject({ kind: 'removed' });
    expect(signedIn[0]?.methods().map(({ current }) => current)).toEqual([true]);
  });
});
