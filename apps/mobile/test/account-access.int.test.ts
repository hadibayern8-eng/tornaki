import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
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
import { createAccountAccess, type AccountAccessState } from '../src/profile/account-access';
import { createTransport } from '../src/transport';

/**
 * *Account access* against the built API on real PostgreSQL (owner decisions 73, C4.1, and 78): the app's own transport
 * and reader show the methods and the masked number the server keeps for whoever is signed in, and change nothing.
 * Methods are linked here through the API; the app's own way is in methods-flow.int.test.ts. Synthetic people only.
 */
const pool = testPool();
let apiProcess: RunningProcess;
let base: string;
let sinkDir: string;

beforeAll(async () => {
  await resetTestDatabase(pool);
  sinkDir = await mkdtemp(join(tmpdir(), 'tornaki-sink-'));
  const port = await freePort();
  apiProcess = startNode('apps/api/dist/main.js', {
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
  base = `http://127.0.0.1:${port}`;
  await waitFor(async () => ((await fetch(`${base}/v1/health/ready`)).ok ? true : undefined), {
    what: `API ready. Output:\n${apiProcess.output()}`,
  });
});
afterAll(async () => {
  await apiProcess?.stop();
  await pool.end();
});

interface Session {
  sessionId: string;
  accessToken: string;
  user: { id: string };
}
/** "fake-<persona>": the local fake provider's credential format. */
const credentialFor = (persona: string) => ['fake', persona].join('-');

async function signIn(persona: string): Promise<Session> {
  const { status, body } = await api<Session>(base, 'POST', '/v1/auth/sessions', {
    body: { credential: credentialFor(persona), client: 'mobile' },
  });
  expect(status).toBe(201);
  return body;
}
/** Asks for a code for the number and answers it, signed in or to sign in. */
async function verifyNumber<T>(path: string, e164: string, token?: string): Promise<T> {
  const asked = await api<{ challengeId: string }>(base, 'POST', path, { token, body: { phone: e164 } });
  expect(asked.status).toBe(201);
  const answer = await api<T>(base, 'POST', `${path}/${asked.body.challengeId}/verify`, {
    token,
    body: { code: await latestCode(sinkDir, e164), ...(token ? {} : { client: 'mobile' }) },
  });
  expect(answer.status).toBeLessThan(300);
  return answer.body;
}

/** One visit to the page by whoever holds this session. */
async function visit({ accessToken }: Session): Promise<AccountAccessState> {
  const { call } = createTransport(base);
  const access = createAccountAccess(((method, path, headers, body, signal) =>
    call(method, path, body, accessToken, headers, signal)) as CheckoutCall);
  await access.read();
  return access.getState();
}
async function shown(session: Session) {
  const state = await visit(session);
  if (state.status !== 'ready') throw new Error(`not shown: ${JSON.stringify(state)}`);
  return { ...state.value, methods: state.value.methods.map(({ method }) => method).sort() };
}

describe('what the server tells about the account', () => {
  it('shows each linked method, also one linked later, and the one in use', async () => {
    const customer = await signIn('synthetic-customer-2');
    expect((await shown(customer)).methods).toEqual(['apple']);
    const linked = await api(base, 'POST', '/v1/me/identities', {
      token: customer.accessToken,
      body: { credential: credentialFor('synthetic-spare-facebook') },
    });
    expect(linked.status).toBe(201);
    expect((await shown(customer)).methods).toEqual(['apple', 'facebook']);
    // Two of one provider: an account that has them since before decision 77 shows both.
    await pool.query(
      `INSERT INTO linked_identities (user_id, method, issuer, subject)
       SELECT user_id, method, issuer, 'synthetic-second-apple' FROM linked_identities WHERE subject = $1`,
      ['synthetic-customer-2'],
    );
    expect((await shown(customer)).methods).toEqual(['apple', 'apple', 'facebook']);
    const state = await visit(customer);
    const read = state.status === 'ready' ? state.value.methods : [];
    // The server names the method of this session, and each by an identifier of its own (decision 78).
    expect(read.filter(({ current }) => current).map(({ method }) => method)).toEqual(['apple']);
    expect(new Set(read.map(({ id }) => id)).size).toBe(3);
    expect(JSON.stringify(state)).not.toContain(customer.user.id);
  });

  it('a number verified for contact is masked and is no way to sign in', async () => {
    const customer = await signIn('synthetic-customer-1');
    await verifyNumber('/v1/me/phone/challenges', '+12025550161', customer.accessToken);
    const view = await shown(customer);
    expect(view.methods).toEqual(['google']);
    expect(view.phone).toMatchObject({ masked: '+120••••••61', signsIn: false });
    expect(JSON.stringify(view)).not.toContain('5550161');
  });

  it('a number that signs in is both a method and the verified number', async () => {
    const customer = await verifyNumber<Session>('/v1/auth/phone/challenges', '+12025550162');
    const view = await shown(customer);
    expect(view.methods).toEqual(['phone']);
    expect(view.phone).toMatchObject({ masked: '+120••••••62', signsIn: true });
  });

  it('a number that signs in cannot be given up, so its method never stands without it (decision 73A)', async () => {
    const customer = await verifyNumber<Session>('/v1/auth/phone/challenges', '+12025550163');
    const linked = await api(base, 'POST', '/v1/me/identities', {
      token: customer.accessToken,
      body: { credential: credentialFor('synthetic-newcomer-1') },
    });
    expect(linked.status).toBe(201);
    const released = await api(base, 'DELETE', '/v1/me/phone', { token: customer.accessToken });
    expect(released).toMatchObject({ status: 409, body: { code: 'phone_is_sign_in_identity' } });
    const view = await shown(customer);
    expect(view.methods).toEqual(['google', 'phone']);
    expect(view.phone).toMatchObject({ masked: '+120••••••63', signsIn: true });
  });

  it('each customer sees only their own', async () => {
    const [first, second] = [await signIn('synthetic-customer-1'), await signIn('synthetic-customer-2')];
    const [one, two] = await Promise.all([shown(first), shown(second)]);
    expect(first.user.id).not.toBe(second.user.id);
    expect(one.methods).toEqual(['google']);
    expect(two.methods).not.toContain('google');
    expect(two.phone?.masked).not.toBe(one.phone?.masked);
  });

  it('nothing is shown for a session that ended or whose access ran out', async () => {
    const ended = await signIn('synthetic-customer-1');
    await api(base, 'DELETE', '/v1/session', { token: ended.accessToken });
    expect(await visit(ended)).toEqual({ status: 'failed', error: { code: 'unauthenticated' } });

    const old = await signIn('synthetic-customer-1');
    await pool.query("UPDATE sessions SET access_expires_at = now() - interval '1 minute' WHERE id = $1", [
      old.sessionId,
    ]);
    expect(await visit(old)).toEqual({ status: 'failed', error: { code: 'session_expired' } });
  });

  it('reading changes no method, number or record', async () => {
    const customer = await signIn('synthetic-customer-1');
    const kept = async () =>
      (
        await pool.query<{ kept: unknown }>(
          `SELECT json_build_object(
             'identities', (SELECT json_agg(i ORDER BY i.id) FROM linked_identities i WHERE i.user_id = $1),
             'phones', (SELECT json_agg(p ORDER BY p.id) FROM verified_phones p WHERE p.user_id = $1),
             'audit', (SELECT count(*) FROM audit_events)) AS kept`,
          [customer.user.id],
        )
      ).rows[0]?.kept;
    const before = await kept();
    expect(before).toMatchObject({ identities: [{}], phones: [{}] });
    await visit(customer);
    await visit(customer);
    expect(await kept()).toEqual(before);
  });
});
