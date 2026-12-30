import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYNTHETIC_PHONES } from '@tornaki/db';
import { isDeletionAnswer, isDeletionChallenge, isDeletionProof, isDeletionStatus } from '@tornaki/domain';
import {
  api,
  freePort,
  latestCode,
  operationKey,
  resetTestDatabase,
  startNode,
  TEST_CODE_KEYS,
  testDatabaseUrl,
  testPool,
  waitFor,
  type RunningProcess,
} from '../../../tests/support/integration.js';

/**
 * Owner decision 75, D8: the deletion request over HTTP, through the built API with its local fakes. What each route
 * accepts, refuses and answers; the rules behind it are in deletion-proof.int.test.ts. Synthetic people only.
 */
const ORIGIN = 'http://localhost:4173';
const REQUEST = '/v1/me/deletion-request';
const PROOF = `${REQUEST}/proof`;
const PHONE = SYNTHETIC_PHONES.phoneCustomer.e164;
const pool = testPool();
let running: RunningProcess;
let base: string;
let sink: string;

beforeAll(async () => {
  await resetTestDatabase(pool);
  sink = await mkdtemp(join(tmpdir(), 'tornaki-d75-codes-'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  running = startNode('apps/api/dist/main.js', {
    APP_ENV: 'test',
    PORT: String(port),
    DATABASE_URL: testDatabaseUrl(),
    AUTH_MODE: 'fake',
    MFA_MODE: 'fake',
    WHATSAPP_MODE: 'fake',
    LOCAL_CODE_SINK_DIR: sink,
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    CORS_ORIGINS: ORIGIN,
    TRUST_PROXY_HOPS: '1',
  });
  await waitFor(
    () =>
      fetch(`${base}/v1/health/ready`).then(
        (it) => it.ok || undefined,
        () => undefined,
      ),
    {
      what: 'the API',
    },
  );
});
afterAll(async () => {
  await running?.stop();
  await pool.end();
});

const credential = (persona: string) => ['fake', persona].join('-');
type Session = { sessionId: string; accessToken: string };
async function signIn(persona: string): Promise<Session> {
  const { status, body } = await api<Session>(base, 'POST', '/v1/auth/sessions', {
    body: { credential: credential(persona), client: 'mobile' },
  });
  expect(status).toBe(201);
  return body;
}
async function signInByPhone(): Promise<Session> {
  const sent = await api<{ challengeId: string }>(base, 'POST', '/v1/auth/phone/challenges', {
    body: { phone: PHONE, locale: 'en' },
  });
  const answer = await api<Session>(
    base,
    'POST',
    `/v1/auth/phone/challenges/${sent.body.challengeId}/verify`,
    { body: { code: await latestCode(sink, PHONE), client: 'mobile' } },
  );
  expect(answer.status).toBe(200);
  // The minute between two codes for one number has passed.
  await pool.query(`DELETE FROM rate_limit_counters WHERE bucket LIKE 'send:phone:%:1m'`);
  return answer.body;
}
/** The sign-in was longer ago than it was. */
const age = (session: Session) =>
  pool.query(
    `UPDATE sessions SET authenticated_at = authenticated_at - interval '11 minutes' WHERE id = $1`,
    [session.sessionId],
  );
const send = (token: string, body: unknown = { confirm: true, channel: 'app' }) =>
  api(base, 'POST', REQUEST, { token, body, headers: operationKey() });

describe('the deletion request over HTTP', () => {
  it('nobody without a session, and nothing by asking', async () => {
    for (const [method, path] of [
      ['GET', REQUEST],
      ['POST', REQUEST],
      ['POST', PROOF],
      ['POST', `${PROOF}/phone`],
      ['POST', `${PROOF}/phone/verify`],
    ] as const)
      expect(await api(base, method, path, method === 'POST' ? { body: {} } : {})).toMatchObject({
        status: 401,
        body: { code: 'unauthenticated' },
      });
  });

  it('by WhatsApp: refused, code, wrong code, confirmed, recorded; no number is taken from the app', async () => {
    const session = await signInByPhone();
    const token = session.accessToken;
    await age(session);
    const before = await api(base, 'GET', REQUEST, { token });
    expect(isDeletionStatus(before.body)).toBe(true);
    expect(before.body).toMatchObject({ request: null, recentlyAuthenticated: false });
    expect(await send(token)).toMatchObject({ status: 403, body: { code: 'reauthentication_required' } });

    for (const body of [{ phone: '+12025550102' }, { locale: 'fr' }, { locale: 'en', e164: PHONE }])
      expect(await api(base, 'POST', `${PROOF}/phone`, { token, body })).toMatchObject({ status: 400 });
    const sent = await api<{ challengeId: string }>(base, 'POST', `${PROOF}/phone`, {
      token,
      body: { locale: 'en' },
    });
    expect(sent.status).toBe(201);
    expect(isDeletionChallenge(sent.body)).toBe(true);
    const challengeId = sent.body.challengeId;
    const right = await latestCode(sink, PHONE);
    const wrong = right === '000000' ? '111111' : '000000';
    const verify = (code: string) =>
      api(base, 'POST', `${PROOF}/phone/verify`, { token, body: { challengeId, code } });
    expect(await verify(wrong)).toMatchObject({
      status: 400,
      body: { code: 'invalid_code', attemptsRemaining: 4 },
    });
    const proof = await verify(right);
    expect(proof.status).toBe(200);
    expect(isDeletionProof(proof.body)).toBe(true);
    expect(await verify(right)).toMatchObject({ status: 410, body: { code: 'challenge_expired' } });
    expect((await pool.query('SELECT 1 FROM deletion_requests')).rowCount).toBe(0);

    // Neither the earlier contract nor anything stricter: the body is what it was.
    expect(await send(token, { confirm: false, channel: 'app' })).toMatchObject({ status: 400 });
    expect(await send(token, { confirm: true, channel: 'app', proof: 'x' })).toMatchObject({ status: 400 });
    const done = await send(token);
    expect(done.status).toBe(200);
    expect(isDeletionAnswer(done.body)).toBe(true);
    const all = JSON.stringify([before.body, sent.body, proof.body, done.body]);
    expect(all).not.toContain(PHONE);
    expect(all).not.toContain(right);
    // Signed in, and everything as usable as before.
    expect(await api(base, 'GET', '/v1/me/wallet', { token })).toMatchObject({ status: 200 });
  });

  it('by a provider: another account’s method and one of nobody get the same answer', async () => {
    const session = await signIn('synthetic-customer-1');
    const token = session.accessToken;
    await age(session);
    const prove = (persona: string) =>
      api(base, 'POST', PROOF, { token, body: { credential: credential(persona) } });
    const foreign = await prove('synthetic-customer-2');
    expect(foreign).toMatchObject({ status: 403, body: { code: 'identity_not_linked' } });
    expect((await prove('synthetic-spare-apple')).body).toEqual(foreign.body);
    expect(await prove('nobody')).toMatchObject({ status: 401, body: { code: 'invalid_credential' } });
    expect(await api(base, 'POST', `${PROOF}/phone`, { token, body: {} })).toMatchObject({
      status: 403,
      body: { code: 'identity_not_linked' },
    });
    const proof = await prove('synthetic-customer-1');
    expect(proof).toMatchObject({ status: 200, body: { method: 'google' } });
    // The same confirmation again gets the same answer: its end does not move (C4.2-01).
    expect(await prove('synthetic-customer-1')).toMatchObject({ status: 200, body: proof.body });
    // The proof is for this only.
    for (const [method, path, body] of [
      ['POST', '/v1/me/identities', { credential: credential('synthetic-spare-apple') }],
      ['DELETE', '/v1/me/phone', undefined],
    ] as const)
      expect(await api(base, method, path, { token, body })).toMatchObject({
        status: 401,
        body: { code: 'reauthentication_required' },
      });
    expect(isDeletionAnswer((await send(token)).body)).toBe(true);
    expect(await prove('synthetic-customer-1')).toMatchObject({
      status: 403,
      body: { code: 'stale_credential' },
    });
    expect(await prove(`synthetic-customer-1.${randomUUID()}`)).toMatchObject({ status: 200 });
  });

  it('on the web: the proof needs the CSRF token like every change', async () => {
    const response = await fetch(`${base}/v1/auth/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-forwarded-for': '198.51.100.9' },
      body: JSON.stringify({ credential: credential('synthetic-customer-2'), client: 'web' }),
    });
    const cookie = response.headers
      .getSetCookie()
      .map((entry) => entry.split(';')[0])
      .join('; ');
    const { csrfToken } = (await response.json()) as { csrfToken: string };
    const prove = (headers: Record<string, string>) =>
      api(base, 'POST', PROOF, {
        headers: { cookie, origin: ORIGIN, ...headers },
        body: { credential: credential('synthetic-customer-2') },
      });
    expect((await prove({})).status).toBe(403);
    expect(await prove({ 'x-csrf-token': csrfToken })).toMatchObject({
      status: 200,
      body: { method: 'apple' },
    });
  });
});
