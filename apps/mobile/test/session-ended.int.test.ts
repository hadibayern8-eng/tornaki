import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  freePort,
  resetTestDatabase,
  startNode,
  TEST_CODE_KEYS,
  testDatabaseUrl,
  testPool,
  waitFor,
  type RunningProcess,
} from '../../../tests/support/integration.js';
import { createSessionRefresher } from '../src/refresh';
import { createSignInFlow, type Persona } from '../src/sign-in-flow';
import { createTransport } from '../src/transport';
import { ControlledStorage } from './support/controls';

/**
 * A session ended on another device, seen by the app's own transport, credential owner and sign-in flow against the
 * built API on real PostgreSQL (owner decision 77, C43-F02). Synthetic personas only.
 */
const pool = testPool();
let apiProcess: RunningProcess;
let base: string;

beforeAll(async () => {
  await resetTestDatabase(pool);
  const port = await freePort();
  apiProcess = startNode('apps/api/dist/main.js', {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'disabled',
    MFA_MODE: 'fake',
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

/** A phone with somebody signed in. */
async function phone(id: string, method: 'google' | 'apple' | 'facebook') {
  const storage = new ControlledStorage();
  const transport = createTransport(base);
  const refresher = createSessionRefresher({ http: transport.http, storage });
  const flow = createSignInFlow({ call: transport.call, refresher });
  await flow.start();
  await flow.choose(method);
  await flow.signInAs({ id, method, displayName: '', hasAccount: true } satisfies Persona);
  const { step } = flow.getState();
  if (step.kind !== 'done') throw new Error(JSON.stringify(flow.getState().error));
  return { flow, storage, token: step.session.accessToken };
}
const attempt = (
  flow: Awaited<ReturnType<typeof phone>>['flow'],
  method: string,
  path: string,
  body?: unknown,
) =>
  flow.authed(method, path, undefined, body).then(
    () => 'done',
    (failure: { code?: string }) => failure.code,
  );
const credential = (persona: string) => ['fake', `${persona}.${randomUUID()}`].join('-');

describe('a session that ended elsewhere', () => {
  it('sign out everywhere: the other phone goes to the sign-in page at its next request, and can sign in again', async () => {
    const [here, there] = [
      await phone('synthetic-customer-1', 'google'),
      await phone('synthetic-customer-1', 'google'),
    ];
    const other = await phone('synthetic-customer-2', 'apple');
    expect((await api(base, 'POST', '/v1/me/sessions/revoke-all', { token: here.token })).status).toBe(200);
    expect(await attempt(there.flow, 'GET', '/v1/me')).toBe('unauthenticated');
    expect(there.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain' });
    expect(there.storage.value).toBeNull();
    expect(await attempt(other.flow, 'GET', '/v1/me')).toBe('done');
    await there.flow.choose('google');
    await there.flow.signInAs({
      id: 'synthetic-customer-1',
      method: 'google',
      displayName: '',
      hasAccount: true,
    });
    expect(await attempt(there.flow, 'GET', '/v1/me')).toBe('done');
  });

  it('its method was removed on another phone: only the phones signed in with it notice', async () => {
    const google = await phone('synthetic-customer-1', 'google');
    expect(
      await attempt(google.flow, 'POST', '/v1/me/identities', {
        credential: credential('synthetic-spare-apple'),
      }),
    ).toBe('done');
    const apple = await phone('synthetic-spare-apple', 'apple');
    const me = await google.flow.authed<{ identities: { id: string; method: string; current: boolean }[] }>(
      'GET',
      '/v1/me',
    );
    expect(me.identities.map(({ method, current }) => [method, current])).toEqual([
      ['google', true],
      ['apple', false],
    ]);
    expect(await attempt(google.flow, 'DELETE', `/v1/me/identities/${me.identities[1]?.id}`)).toBe('done');
    expect(await attempt(apple.flow, 'GET', '/v1/me')).toBe('unauthenticated');
    expect(apple.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain' });
    expect(apple.storage.value).toBeNull();
    expect(google.flow.getState().step.kind).toBe('done');
  });

  it('a refused operation keeps the phone signed in', async () => {
    const { flow, storage } = await phone('synthetic-customer-2', 'apple');
    await pool.query("UPDATE sessions SET authenticated_at = now() - interval '1 hour' WHERE id = $1", [
      storage.value?.sessionId,
    ]);
    const add = (by: string) => attempt(flow, 'POST', '/v1/me/identities', { credential: by });
    expect(await add(credential('synthetic-spare-facebook'))).toBe('reauthentication_required');
    expect(await add('nobody')).toBe('invalid_credential');
    expect(flow.getState()).toMatchObject({ step: { kind: 'done' }, notice: null });
    expect(await attempt(flow, 'GET', '/v1/me')).toBe('done');
  });
});
