import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { createSessionRefresher, type StoredSession } from '../src/refresh';
import { createSignInFlow } from '../src/sign-in-flow';
import { createTransport } from '../src/transport';

/**
 * Mobile sign-out against the built API on real PostgreSQL (owner decision 31): the app's own
 * transport, credential owner and sign-in flow, with in-memory storage in place of secure storage.
 * The outcome is read from the `sessions` row, not from the screen. Access-token expiry is staged
 * by moving that row's `access_expires_at` into the past (the API runs on the system clock), so
 * no production lifetime changes. Synthetic personas only; no token is printed.
 */
const API = 'apps/api/dist/main.js';
const pool = testPool();
const PERSONA = 'synthetic-customer-1';

let apiProcess: RunningProcess;
let base: string;

beforeAll(async () => {
  await resetTestDatabase(pool);
  const port = await freePort();
  apiProcess = startNode(API, {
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
    what: `API ready. Output:\n${apiProcess.output()}`,
  });
});

afterAll(async () => {
  await apiProcess?.stop();
  await pool.end();
});

/** One device: the app's modules over `apiBase`, with its own storage. */
function device(apiBase: string, initial: StoredSession | null = null) {
  let stored = initial;
  const { http, call } = createTransport(apiBase);
  const refresher = createSessionRefresher({
    http,
    load: async () => stored,
    save: async (session) => {
      stored = session;
    },
    clear: async () => {
      stored = null;
    },
  });
  const flow = createSignInFlow({ call, refresher });
  return { flow, refresher, stored: () => stored };
}

async function signIn(flow: ReturnType<typeof device>['flow']) {
  await flow.choose('google');
  const step = flow.getState().step;
  const persona =
    step.kind === 'personas' ? step.personas.find((candidate) => candidate.id === PERSONA) : undefined;
  if (!persona) throw new Error(`persona ${PERSONA} not offered: ${JSON.stringify(step)}`);
  await flow.signInAs(persona);
  const done = flow.getState().step;
  if (done.kind !== 'done') throw new Error(`not signed in: ${JSON.stringify(flow.getState().error)}`);
  return done.session;
}

async function signedInDevice() {
  const phone = device(base);
  await phone.flow.start();
  const session = await signIn(phone.flow);
  return { ...phone, session };
}

async function row(sessionId: string) {
  const { rows } = await pool.query<{ revoked: boolean; reason: string | null; refreshes: number }>(
    `SELECT revoked_at IS NOT NULL AS revoked, revoke_reason AS reason, refresh_count AS refreshes
       FROM sessions WHERE id = $1`,
    [sessionId],
  );
  if (!rows[0]) throw new Error('session row missing');
  return rows[0];
}

/** Stage an expired access token (15 minutes passed) without touching the session lifetimes. */
async function expireAccess(sessionId: string) {
  await pool.query('UPDATE sessions SET access_expires_at = $2 WHERE id = $1', [
    sessionId,
    new Date(Date.now() - 60_000),
  ]);
}

describe('mobile sign-out against the API (decision 31)', () => {
  it('online, with a valid access token: the server session is revoked and the screen says nothing extra', async () => {
    const phone = await signedInDevice();
    await phone.flow.signOut();
    expect(await row(phone.session.sessionId)).toEqual({ revoked: true, reason: 'sign_out', refreshes: 0 });
    expect(phone.stored()).toBeNull();
    expect(phone.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null });
  });

  it('after the access token expired: one refresh, then the server session is revoked', async () => {
    const phone = await signedInDevice();
    await expireAccess(phone.session.sessionId);
    const { status } = await fetch(`${base}/v1/session`, {
      headers: { authorization: `Bearer ${phone.session.accessToken}` },
    });
    expect(status).toBe(401); // `session_expired`: the state the old sign-out could not end
    await phone.flow.signOut();
    expect(await row(phone.session.sessionId)).toEqual({ revoked: true, reason: 'sign_out', refreshes: 1 });
    expect(phone.stored()).toBeNull();
    expect(phone.flow.getState().notice).toBeNull();
  });

  it('an authenticated call and sign-out at the same moment send no competing refresh', async () => {
    const phone = await signedInDevice();
    await expireAccess(phone.session.sessionId);
    const call = phone.flow.authed('GET', '/v1/session').catch((failure: unknown) => failure);
    await phone.flow.signOut();
    await call;
    // A second use of one refresh token would have revoked the session as `refresh_reuse`.
    const after = await row(phone.session.sessionId);
    expect(after).toMatchObject({ revoked: true, reason: 'sign_out' });
    expect(after.refreshes).toBeLessThanOrEqual(1);
    expect(phone.flow.getState().step).toEqual({ kind: 'start' });
  });

  it('an access token rotated away by a refresh the device never received: ended, not reported as confirmed', async () => {
    const phone = await signedInDevice();
    // The server rotates; the response never reaches the device.
    const lost = await fetch(`${base}/v1/auth/sessions/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: phone.session.refreshToken }),
    });
    expect(lost.status).toBe(200);
    await phone.flow.signOut();
    // DELETE answered `unauthenticated`; the deliberate replay revoked the orphaned session.
    expect(await row(phone.session.sessionId)).toMatchObject({ revoked: true, reason: 'refresh_reuse' });
    expect(phone.stored()).toBeNull();
    expect(phone.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'sessionEnded' });
  });

  it('offline: the tokens are deleted, the server session stays open, and the screen says it is unconfirmed', async () => {
    const online = await signedInDevice();
    const unreachable = `http://127.0.0.1:${await freePort()}`; // nothing listens there
    const phone = device(unreachable, online.stored());
    await phone.flow.start();
    expect(phone.flow.getState().step.kind).toBe('done');
    await phone.flow.signOut();
    expect(phone.stored()).toBeNull();
    expect(phone.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signedOutUnconfirmed' });
    expect(await row(online.session.sessionId)).toMatchObject({ revoked: false });
  });

  it('signing in again after sign-out works, and the old tokens stay dead', async () => {
    const phone = await signedInDevice();
    await phone.flow.signOut();
    const next = await signIn(phone.flow);
    expect(next.sessionId).not.toBe(phone.session.sessionId);
    expect(await phone.flow.authed<{ sessionId: string }>('GET', '/v1/session')).toMatchObject({
      sessionId: next.sessionId,
    });
    const old = await fetch(`${base}/v1/session`, {
      headers: { authorization: `Bearer ${phone.session.accessToken}` },
    });
    expect(old.status).toBe(401);
    expect(await row(next.sessionId)).toMatchObject({ revoked: false });
  });
});
