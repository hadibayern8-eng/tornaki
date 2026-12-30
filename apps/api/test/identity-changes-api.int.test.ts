import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { identityProofResponse, identityProofStatusResponse, meResponse } from '@tornaki/contracts';
import { SYNTHETIC_PHONES } from '@tornaki/db';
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

/**
 * Owner decision 77, Stage C4.3.1, through the built API: addresses, statuses and codes, strict requests, answers as
 * their schemas say, and the limits. An old sign-in is staged on the `sessions` row. Synthetic people only.
 */
const pool = testPool();
const PROOF = '/v1/me/identities/proof';
let process_: RunningProcess;
let base: string;
let sink: string;

beforeAll(async () => {
  await resetTestDatabase(pool);
  sink = await mkdtemp(join(tmpdir(), 'tornaki-sink-'));
  const port = await freePort();
  process_ = startNode('apps/api/dist/main.js', {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'fake',
    MFA_MODE: 'fake',
    LOCAL_CODE_SINK_DIR: sink,
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    TRUST_PROXY_HOPS: '1',
    DATABASE_URL: testDatabaseUrl(),
  });
  base = `http://127.0.0.1:${port}`;
  await waitFor(async () => ((await fetch(`${base}/v1/health/ready`)).ok ? true : undefined), {
    what: `API ready. Output:\n${process_.output()}`,
  });
});
afterAll(async () => {
  await process_?.stop();
  await pool.end();
});

const credential = (persona: string) => ['fake', `${persona}.${randomUUID()}`].join('-');
interface Session {
  sessionId: string;
  accessToken: string;
}
const age = (sessionId: string) =>
  pool.query("UPDATE sessions SET authenticated_at = now() - interval '1 day' WHERE id = $1", [sessionId]);
async function signIn(persona: string, old = true) {
  const { status, body } = await api<Session>(base, 'POST', '/v1/auth/sessions', {
    body: { credential: credential(persona), client: 'mobile' },
  });
  expect(status).toBe(201);
  if (old) await age(body.sessionId);
  return body.accessToken;
}
const add = (method: string) => ({ operation: 'add', method });
const answer = ({ status, body }: { status: number; body: unknown }) => [
  status,
  (body as { code?: string }).code,
];

describe('changing sign-in methods through the API', () => {
  it('an old sign-in: refused, confirmed for one change, added, read, removed', async () => {
    const token = await signIn('synthetic-customer-1');
    const link = (persona: string) =>
      api(base, 'POST', '/v1/me/identities', { token, body: { credential: credential(persona) } });
    expect(answer(await link('synthetic-spare-apple'))).toEqual([401, 'reauthentication_required']);
    // The session is still there: that refusal was about the change.
    expect((await api(base, 'GET', '/v1/session', { token })).status).toBe(200);

    const proof = await api(base, 'POST', PROOF, {
      token,
      body: { change: add('apple'), credential: credential('synthetic-customer-1') },
    });
    expect(proof.status).toBe(200);
    expect(identityProofResponse.strict().parse(proof.body)).toMatchObject({
      method: 'google',
      change: add('apple'),
    });
    const status = await api(base, 'GET', PROOF, { token });
    expect(identityProofStatusResponse.strict().parse(status.body)).toMatchObject({
      methods: [{ method: 'google' }],
      recentlyAuthenticated: false,
      proof: proof.body,
    });
    expect((await link('synthetic-spare-apple')).status).toBe(201);

    const me = meResponse.strict().parse((await api(base, 'GET', '/v1/me', { token })).body);
    expect(me.identities.map(({ method, current }) => [method, current])).toEqual([
      ['google', true],
      ['apple', false],
    ]);
    const apple = me.identities[1]?.id ?? '';
    const path = `/v1/me/identities/${apple}`;
    expect(answer(await api(base, 'DELETE', path, { token }))).toEqual([401, 'reauthentication_required']);
    // An identifier in capitals is the same method.
    const removal = { operation: 'remove', identityId: apple.toUpperCase() };
    expect(
      (
        await api(base, 'POST', PROOF, {
          token,
          body: { change: removal, credential: credential('synthetic-spare-apple') },
        })
      ).status,
    ).toBe(200);
    expect((await api(base, 'DELETE', path, { token })).status).toBe(204);
    expect(answer(await api(base, 'DELETE', path, { token }))).toEqual([404, 'identity_not_found']);
  });

  it('by WhatsApp: the answer to the code names the change', async () => {
    const { e164 } = SYNTHETIC_PHONES.phoneCustomer;
    const started = await api<{ challengeId: string }>(base, 'POST', '/v1/auth/phone/challenges', {
      body: { phone: e164, locale: 'en' },
    });
    const session = await api<Session>(
      base,
      'POST',
      `/v1/auth/phone/challenges/${started.body.challengeId}/verify`,
      { body: { code: await latestCode(sink, e164), client: 'mobile' } },
    );
    const token = session.body.accessToken;
    await age(session.body.sessionId);
    // The minute between two codes is over.
    await pool.query("DELETE FROM rate_limit_counters WHERE bucket LIKE 'send:%'");
    const sent = await api<{ challengeId: string; maskedPhone: string }>(base, 'POST', `${PROOF}/phone`, {
      token,
      body: { change: add('facebook'), locale: 'ar' },
    });
    expect(sent.status).toBe(201);
    expect(JSON.stringify(sent.body)).not.toContain(e164.slice(4, 10));
    const { challengeId } = sent.body;
    const verify = (code: string) =>
      api(base, 'POST', `${PROOF}/phone/verify`, { token, body: { challengeId, code } });
    expect(answer(await verify('x'))).toEqual([400, 'invalid_code']);
    const proved = await verify(await latestCode(sink, e164));
    expect(proved).toMatchObject({ status: 200, body: { method: 'phone', change: add('facebook') } });
  });

  it('refuses with one code each, and says nothing about other accounts', async () => {
    const token = await signIn('synthetic-customer-2');
    const prove = async (body: unknown) => answer(await api(base, 'POST', PROOF, { token, body }));
    const own = credential('synthetic-customer-2');
    expect(await prove({ change: add('google'), credential: credential('synthetic-manager-a') })).toEqual([
      403,
      'identity_not_linked',
    ]);
    expect(await prove({ change: add('apple'), credential: own })).toEqual([409, 'provider_already_linked']);
    expect(await prove({ change: add('google'), credential: 'nobody' })).toEqual([401, 'invalid_credential']);
    // Strict: no method that cannot be added, no number, no missing or additional field.
    for (const body of [
      { change: add('phone'), credential: own },
      { change: { ...add('google'), identityId: randomUUID() }, credential: own },
      { credential: own },
      { change: add('google'), credential: own, phone: '+12025550101' },
    ])
      expect(await prove(body)).toEqual([400, 'invalid_request']);
    expect(
      answer(
        await api(base, 'POST', `${PROOF}/phone`, { token, body: { change: add('google'), phone: '+1' } }),
      ),
    ).toEqual([400, 'invalid_request']);
    for (const [method, path] of [
      ['GET', PROOF],
      ['POST', PROOF],
      ['POST', `${PROOF}/phone`],
      ['POST', `${PROOF}/phone/verify`],
    ] as const)
      expect(answer(await api(base, method, path, { body: method === 'POST' ? {} : undefined }))).toEqual([
        401,
        'unauthenticated',
      ]);
  });

  it('limits changes: ten a time for adding and, on its own, for removing (C43-F06)', async () => {
    const token = await signIn('synthetic-manager-b', false);
    const link = async () =>
      answer(await api(base, 'POST', '/v1/me/identities', { token, body: { credential: 'nobody' } }));
    const unlink = async () =>
      answer(await api(base, 'DELETE', `/v1/me/identities/${randomUUID()}`, { token }));
    for (let n = 0; n < 10; n += 1) expect(await link()).toEqual([401, 'invalid_credential']);
    expect(await link()).toEqual([429, 'rate_limited']);
    for (let n = 0; n < 10; n += 1) expect(await unlink()).toEqual([404, 'identity_not_found']);
    expect(await unlink()).toEqual([429, 'rate_limited']);
  });

  it('keeps no credential, code, number or subject in the audit records', async () => {
    const { rows } = await pool.query<{ details: Record<string, unknown> }>(
      "SELECT details FROM audit_events WHERE action LIKE 'identity.%'",
    );
    expect(rows.length).toBeGreaterThan(4);
    expect(JSON.stringify(rows)).not.toMatch(/fake|synthetic|\+1202|credential"/);
  });
});
