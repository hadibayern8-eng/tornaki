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
import { createSessionRefresher, type Http, type StoredSession } from '../src/refresh';
import { createSignInFlow } from '../src/sign-in-flow';
import { createTransport } from '../src/transport';
import { ControlledStorage } from './support/controls';

/**
 * Mobile sign-out against the built API on real PostgreSQL (owner decisions 31 and 36): the app's
 * own transport, credential owner and sign-in flow, over a persistent simulated secure storage
 * (support/controls.ts) that outlives an app process, so a restart is a new set of modules over
 * the same storage. It models the storage contract, not the Keychain or Android Keystore. The
 * outcome is read from the `sessions` row, not from the screen. Access-token expiry is staged by
 * moving that row's `access_expires_at` into the past (the API runs on the system clock), so no
 * production lifetime changes. Synthetic personas only; no token is printed or logged: the request
 * log holds method, path and status.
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

/**
 * One app process on a device: the app's modules over `apiBase`. Pass the `storage` of an earlier
 * process to restart on the same device. `log` records what the credential owner sent.
 */
function device(apiBase: string, storage = new ControlledStorage(), initial: StoredSession | null = null) {
  if (initial) storage.value = initial;
  const transport = createTransport(apiBase);
  const log: string[] = [];
  const http: Http = async (method, path, options) => {
    try {
      const response = await transport.http(method, path, options);
      log.push(`${method} ${path} ${response.status}`);
      return response;
    } catch (failure) {
      log.push(`${method} ${path} network`);
      throw failure;
    }
  };
  const refresher = createSessionRefresher({ http, storage });
  const flow = createSignInFlow({ call: transport.call, refresher });
  return { flow, refresher, storage, log, stored: () => storage.value };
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

async function signedInDevice(storage?: ControlledStorage) {
  const phone = device(base, storage);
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

  it('an access token rotated away by a refresh the device never received: revoked by the replay, not reported as confirmed', async () => {
    const phone = await signedInDevice();
    // The server rotates; the response never reaches the device.
    const lost = await fetch(`${base}/v1/auth/sessions/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: phone.session.refreshToken }),
    });
    expect(lost.status).toBe(200);
    await phone.flow.signOut();
    // DELETE answered `unauthenticated`; the refresh with the retired token was refused, and the
    // server revoked the session under the replay rule. The device saw only the refusal (ST-05).
    expect(await row(phone.session.sessionId)).toMatchObject({ revoked: true, reason: 'refresh_reuse' });
    expect(phone.log).toEqual(['DELETE /v1/session 401', 'POST /v1/auth/sessions/refresh 401']);
    expect(phone.stored()).toBeNull();
    expect(phone.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signedOutUnconfirmed' });
  });

  it('offline: the tokens are deleted, the server session stays open, and the screen says it is unconfirmed', async () => {
    const online = await signedInDevice();
    const unreachable = `http://127.0.0.1:${await freePort()}`; // nothing listens there
    const phone = device(unreachable, new ControlledStorage(), online.stored());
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

/** `SESSION_POLICY.maxRefreshes` (apps/api/src/auth/session.service.ts; 0005, section 4). */
const MAX_REFRESHES = 10_000;

async function setRefreshCount(sessionId: string, count: number) {
  await pool.query('UPDATE sessions SET refresh_count = $2 WHERE id = $1', [sessionId, count]);
}

describe('ST-05: a refresh refused at the refresh limit is not a server-side end (decision 36)', () => {
  it('control: one refresh below the limit is accepted and rotates', async () => {
    const phone = await signedInDevice();
    await setRefreshCount(phone.session.sessionId, MAX_REFRESHES - 1);
    expect((await phone.refresher.refresh()).kind).toBe('ok');
    expect(await row(phone.session.sessionId)).toEqual({
      revoked: false,
      reason: null,
      refreshes: MAX_REFRESHES,
    });
  });

  it('sign-out at the limit: the refresh is refused, the row stays open, and the device does not claim otherwise', async () => {
    const phone = await signedInDevice();
    await setRefreshCount(phone.session.sessionId, MAX_REFRESHES);
    await expireAccess(phone.session.sessionId);
    const result = await phone.refresher.signOut();
    expect(result).toEqual({ server: 'refused', localCleared: true, durable: true });
    expect(phone.log).toEqual([
      'DELETE /v1/session 401', // session_expired
      'POST /v1/auth/sessions/refresh 401', // refused at the limit
    ]);
    // The database: not revoked by reaching the limit; the count unchanged.
    expect(await row(phone.session.sessionId)).toEqual({
      revoked: false,
      reason: null,
      refreshes: MAX_REFRESHES,
    });
    expect(phone.storage.entries.size).toBe(0);
  });

  it('the same sign-out through the screen shows the unconfirmed notice, never a confirmed end', async () => {
    const phone = await signedInDevice();
    await setRefreshCount(phone.session.sessionId, MAX_REFRESHES);
    await expireAccess(phone.session.sessionId);
    await phone.flow.signOut();
    expect(phone.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signedOutUnconfirmed' });
    expect(await row(phone.session.sessionId)).toMatchObject({ revoked: false });
  });

  it('signed in at the limit: the refused refresh asks to sign in again, the row stays open', async () => {
    const phone = await signedInDevice();
    await setRefreshCount(phone.session.sessionId, MAX_REFRESHES);
    await expireAccess(phone.session.sessionId);
    await expect(phone.flow.authed('GET', '/v1/session')).rejects.toMatchObject({ code: 'session_expired' });
    expect(phone.log).toEqual(['POST /v1/auth/sessions/refresh 401']);
    expect(phone.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain' });
    expect(await row(phone.session.sessionId)).toEqual({
      revoked: false,
      reason: null,
      refreshes: MAX_REFRESHES,
    });
    expect(phone.stored()).toBeNull();
  });
});

describe('ST-06: a local sign-out survives an app restart, against the API (decision 36)', () => {
  it('offline sign-out with a refused delete: the server session stays valid, and the restarted app does not restore it', async () => {
    const online = await signedInDevice();
    const storage = online.storage;
    const unreachable = `http://127.0.0.1:${await freePort()}`;
    const offline = device(unreachable, storage);
    await offline.flow.start();
    expect(offline.flow.getState().step.kind).toBe('done');
    storage.failClears = 1;
    await offline.flow.signOut();
    expect(offline.flow.getState().step).toEqual({
      kind: 'cleanup',
      cause: 'signOut',
      notice: 'signedOutUnconfirmed',
    });
    expect(storage.value?.sessionId).toBe(online.session.sessionId); // still on the device
    expect(storage.marker).toBe(JSON.stringify({ v: 1, sessionId: online.session.sessionId }));

    // The old tokens still work on the server.
    const still = await fetch(`${base}/v1/session`, {
      headers: { authorization: `Bearer ${online.session.accessToken}` },
    });
    expect(still.status).toBe(200);

    const restarted = device(base, storage); // the app is reopened, online
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(restarted.log).toEqual([]); // nothing was sent with the old tokens
    expect(storage.entries.size).toBe(0);
    expect(await row(online.session.sessionId)).toMatchObject({ revoked: false });
  });

  it('online sign-out with a refused delete: the row is revoked, and the restart finishes the local removal', async () => {
    const storage = new ControlledStorage();
    const phone = await signedInDevice(storage);
    storage.failClears = 1;
    await phone.flow.signOut();
    expect(phone.flow.getState().step).toEqual({ kind: 'cleanup', cause: 'signOut', notice: null });
    expect(await row(phone.session.sessionId)).toMatchObject({ revoked: true, reason: 'sign_out' });
    const restarted = device(base, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(storage.entries.size).toBe(0);
  });

  it('the delete still refused after the restart: recovery, then Try again, then a new sign-in', async () => {
    const storage = new ControlledStorage();
    const phone = await signedInDevice(storage);
    storage.failClears = 2;
    await phone.flow.signOut();
    const restarted = device(base, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'cleanup', cause: 'other', notice: null });
    await restarted.flow.retryCleanup();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    const next = await signIn(restarted.flow);
    expect(next.sessionId).not.toBe(phone.session.sessionId);
    expect(await restarted.flow.authed<{ sessionId: string }>('GET', '/v1/session')).toMatchObject({
      sessionId: next.sessionId,
    });
    const again = device(base, storage);
    await again.flow.start();
    expect(again.flow.getState().step).toMatchObject({
      kind: 'done',
      session: { sessionId: next.sessionId },
    });
  });

  it('a session stored by the earlier app version is restored and signs out normally', async () => {
    const phone = await signedInDevice();
    const storage = new ControlledStorage();
    storage.entries.set('tornaki.session.v1', JSON.stringify(phone.stored()));
    const restarted = device(base, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toMatchObject({
      kind: 'done',
      session: { sessionId: phone.session.sessionId },
    });
    await restarted.flow.signOut();
    expect(await row(phone.session.sessionId)).toMatchObject({ revoked: true, reason: 'sign_out' });
  });
});
