import { request as httpRequest } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Kysely, Transaction } from 'kysely';
import { createDb, SYNTHETIC_TENANTS, type Database } from '@tornaki/db';
import { FakeClock } from '@tornaki/platform';
import { FakeIdentityProvider } from '../src/auth/identity-provider.js';
import { SESSION_POLICY, SessionService, type Principal } from '../src/auth/session.service.js';
import { AuthorizationService } from '../src/authorization/authorization.service.js';
import { StaffService } from '../src/authorization/staff.service.js';
import { ApiError } from '../src/errors.js';
import { IdentityService } from '../src/identity/identity.service.js';
import {
  api,
  freePort,
  operationKey,
  resetTestDatabase,
  startNode,
  TEST_CODE_KEYS,
  testDatabaseUrl,
  testPool,
  waitFor,
  type ApiResult,
  type RunningProcess,
} from '../../../tests/support/integration.js';

/**
 * ST-04 (owner decision 37): one logical shift start is one operation key, and repeating it,
 * sequentially, concurrently or after a lost response, never repeats its effects. Replays keep
 * every current authorization and session check and cannot restore a shop the cashier has since
 * left. Against real PostgreSQL: the built API for the HTTP contract, and the service in process
 * for races staged with held row locks (never timing).
 */
const API = 'apps/api/dist/main.js';
const pool = testPool(12);
const db = createDb(pool);
const A = SYNTHETIC_TENANTS.retailerA;
const B = SYNTHETIC_TENANTS.retailerB;
const SHOP_A = A.brands.cedarCup.shops.one.id;
const SHOP_B = A.brands.cedarCup.shops.two.id;
const FOREIGN_SHOP = B.brands.harborPages.shops.one.id;
const CASHIER_SHOP_A_ASSIGNMENT = '00000000-0000-4000-8000-0000000e0003';

let apiProcess: RunningProcess;
let base: string;

type Session = { sessionId: string; accessToken: string; refreshToken: string; user: { id: string } };

const credentialFor = (persona: string) => ['fake', persona].join('-');
const code = (result: ApiResult) => (result.body as { code?: string }).code;

async function signIn(persona = 'synthetic-cashier-a'): Promise<Session> {
  const result = await api<Session>(base, 'POST', '/v1/auth/sessions', {
    body: { credential: credentialFor(persona), client: 'mobile' },
  });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  return result.body;
}

const shift = (session: Session, shopId: string, headers: Record<string, string>) =>
  api<{ shop: { id: string }; capabilities: string[] }>(base, 'POST', `/v1/shops/${shopId}/shift`, {
    token: session.accessToken,
    headers,
  });

/** `shift.started` audit entries written for one session. */
async function shiftEvents(sessionId: string): Promise<{ shop_id: string; actor_user_id: string }[]> {
  const { rows } = await pool.query<{ shop_id: string; actor_user_id: string }>(
    `SELECT shop_id, actor_user_id FROM audit_events
      WHERE action = 'shift.started' AND details->>'sessionId' = $1 ORDER BY id`,
    [sessionId],
  );
  return rows;
}

async function activeShop(sessionId: string) {
  const { rows } = await pool.query<{ active_retailer_id: string | null; active_shop_id: string | null }>(
    'SELECT active_retailer_id, active_shop_id FROM sessions WHERE id = $1',
    [sessionId],
  );
  return rows[0];
}

async function records(key: string) {
  const { rows } = await pool.query<{
    actor_user_id: string;
    command: string;
    response_status: number;
    response_body: unknown;
  }>(
    `SELECT actor_user_id, command, response_status, response_body FROM idempotency_records
      WHERE idempotency_key = $1`,
    [key],
  );
  return rows;
}

const keyOf = (headers: Record<string, string>) => headers['idempotency-key'] ?? '';

/** Resolve whether a promise is still pending after a short wait (it is blocked on a lock). */
async function stillPending(promise: Promise<unknown>, ms = 300): Promise<boolean> {
  let settled = false;
  promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  await new Promise((resolve) => setTimeout(resolve, ms));
  return !settled;
}

function outcome(promise: Promise<{ shop: { id: string } }>) {
  return promise.then(
    (context) => ({ ok: true as const, shop: context.shop.id }),
    (error: unknown) => {
      if (!(error instanceof ApiError)) throw error;
      return {
        ok: false as const,
        status: error.getStatus(),
        code: (error.getResponse() as { code: string }).code,
      };
    },
  );
}

beforeAll(async () => {
  await resetTestDatabase(pool);
  const sinkDir = await mkdtemp(join(tmpdir(), 'tornaki-sink-'));
  const port = await freePort();
  apiProcess = startNode(API, {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'fake',
    MFA_MODE: 'fake',
    LOCAL_CODE_SINK_DIR: sinkDir,
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    CORS_ORIGINS: 'http://localhost:4173',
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

describe('shift start operation key: HTTP contract', () => {
  it('refuses a missing or malformed key with 400 and no effect', async () => {
    const session = await signIn();
    const missing = await shift(session, SHOP_A, {});
    expect(missing.status).toBe(400);
    expect(code(missing)).toBe('invalid_request');
    for (const bad of ['short', 'has space in it', 'x'.repeat(129), 'semi;colon-key', 'dot.ted.key']) {
      const malformed = await shift(session, SHOP_A, { 'idempotency-key': bad });
      expect(malformed.status, bad).toBe(400);
      expect(code(malformed)).toBe('invalid_request');
    }
    expect(await shiftEvents(session.sessionId)).toEqual([]);
    expect(await activeShop(session.sessionId)).toEqual({ active_retailer_id: null, active_shop_id: null });
  });

  it('starts once for a new key; repeating the same request writes one audit event', async () => {
    const session = await signIn();
    const key = operationKey();
    const first = await shift(session, SHOP_A, key);
    expect(first.status).toBe(200);
    expect(first.body.shop.id).toBe(SHOP_A);
    for (let repeat = 0; repeat < 3; repeat += 1) {
      const again = await shift(session, SHOP_A, key);
      expect(again.status).toBe(200);
      // The present state, computed now (not a stored copy).
      expect(again.body).toEqual(first.body);
    }
    expect(await shiftEvents(session.sessionId)).toEqual([
      { shop_id: SHOP_A, actor_user_id: session.user.id },
    ]);
    expect(await activeShop(session.sessionId)).toEqual({ active_retailer_id: A.id, active_shop_id: SHOP_A });
    // One record, scoped to the actor and command, holding no token or credential.
    const stored = await records(keyOf(key));
    expect(stored).toEqual([
      {
        actor_user_id: session.user.id,
        command: 'shift.start',
        response_status: 200,
        response_body: { retailerId: A.id, shopId: SHOP_A },
      },
    ]);
    expect(JSON.stringify(stored)).not.toContain(session.accessToken);
    expect(JSON.stringify(stored)).not.toContain(session.sessionId);
  });

  it('a retry after a lost response returns the result without a second effect', async () => {
    const session = await signIn();
    const key = operationKey();
    // The request is fully sent, then the connection is destroyed: no response ever arrives.
    await new Promise<void>((resolve, reject) => {
      const url = new URL(`/v1/shops/${SHOP_A}/shift`, base);
      const req = httpRequest(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${session.accessToken}`,
          'x-forwarded-for': '198.51.100.9',
          ...key,
        },
      });
      req.on('error', () => resolve());
      req.on('response', () => reject(new Error('a response arrived')));
      req.end(() => {
        req.destroy();
        resolve();
      });
    });
    await waitFor(async () => ((await shiftEvents(session.sessionId)).length === 1 ? true : undefined), {
      what: 'the lost shift start to commit',
    });
    const retry = await shift(session, SHOP_A, key);
    expect(retry.status).toBe(200);
    expect(retry.body.shop.id).toBe(SHOP_A);
    expect(await shiftEvents(session.sessionId)).toHaveLength(1);
    expect(await records(keyOf(key))).toHaveLength(1);
  });

  it('rejects the same key for another shop, and a new key still starts', async () => {
    const session = await signIn();
    const key = operationKey();
    expect((await shift(session, SHOP_A, key)).status).toBe(200);
    const reused = await shift(session, SHOP_B, key);
    expect(reused.status).toBe(409);
    expect(code(reused)).toBe('idempotency_key_reused');
    expect(await activeShop(session.sessionId)).toMatchObject({ active_shop_id: SHOP_A });
    expect(await shiftEvents(session.sessionId)).toHaveLength(1);
    // A distinct legitimate operation, even for the same shop, is a new start.
    expect((await shift(session, SHOP_A, operationKey())).status).toBe(200);
    expect(await shiftEvents(session.sessionId)).toHaveLength(2);
  });

  it('A then B; replaying A cannot switch back; selecting A again with a new key can', async () => {
    const session = await signIn();
    const keyA = operationKey();
    expect((await shift(session, SHOP_A, keyA)).status).toBe(200);
    expect((await shift(session, SHOP_B, operationKey())).status).toBe(200);
    expect(await activeShop(session.sessionId)).toMatchObject({ active_shop_id: SHOP_B });

    const replay = await shift(session, SHOP_A, keyA);
    expect(replay.status).toBe(409);
    expect(code(replay)).toBe('shift_superseded');
    expect(await activeShop(session.sessionId)).toMatchObject({ active_shop_id: SHOP_B });
    expect((await shiftEvents(session.sessionId)).map((event) => event.shop_id)).toEqual([SHOP_A, SHOP_B]);

    const again = await shift(session, SHOP_A, operationKey());
    expect(again.status).toBe(200);
    expect(await activeShop(session.sessionId)).toMatchObject({ active_shop_id: SHOP_A });
    expect((await shiftEvents(session.sessionId)).map((event) => event.shop_id)).toEqual([
      SHOP_A,
      SHOP_B,
      SHOP_A,
    ]);
  });

  it("another session of the same cashier cannot use or disturb this session's operation", async () => {
    const phone = await signIn();
    const tablet = await signIn();
    const key = operationKey();
    expect((await shift(phone, SHOP_A, key)).status).toBe(200);
    const other = await shift(tablet, SHOP_A, key);
    expect(other.status).toBe(409);
    expect(code(other)).toBe('idempotency_key_reused');
    expect(await activeShop(tablet.sessionId)).toEqual({ active_retailer_id: null, active_shop_id: null });
    expect(await shiftEvents(tablet.sessionId)).toEqual([]);
    // The tablet's own selection changes neither the phone's shop nor its operation.
    expect((await shift(tablet, SHOP_B, operationKey())).status).toBe(200);
    expect(await activeShop(phone.sessionId)).toMatchObject({ active_shop_id: SHOP_A });
    expect((await shift(phone, SHOP_A, key)).status).toBe(200);
    expect(await shiftEvents(phone.sessionId)).toHaveLength(1);
  });

  it('a different user with the same key is independent', async () => {
    const cashierA = await signIn('synthetic-cashier-a');
    const cashierB = await signIn('synthetic-cashier-b');
    const key = operationKey();
    expect((await shift(cashierA, SHOP_A, key)).status).toBe(200);
    expect((await shift(cashierB, FOREIGN_SHOP, key)).status).toBe(200);
    expect(await shiftEvents(cashierA.sessionId)).toHaveLength(1);
    expect(await shiftEvents(cashierB.sessionId)).toHaveLength(1);
    expect(await records(keyOf(key))).toHaveLength(2);
  });

  it('a foreign shop stays inaccessible, with a new key or a used one', async () => {
    const session = await signIn();
    const key = operationKey();
    expect((await shift(session, SHOP_A, key)).status).toBe(200);
    for (const headers of [operationKey(), key]) {
      const foreign = await shift(session, FOREIGN_SHOP, headers);
      expect(foreign.status).toBe(403);
      expect(code(foreign)).toBe('forbidden');
    }
    expect(await activeShop(session.sessionId)).toMatchObject({ active_shop_id: SHOP_A });
    expect(await shiftEvents(session.sessionId)).toHaveLength(1);
  });

  it('a signed-out session cannot replay its operation', async () => {
    const session = await signIn();
    const key = operationKey();
    expect((await shift(session, SHOP_A, key)).status).toBe(200);
    expect((await api(base, 'DELETE', '/v1/session', { token: session.accessToken })).status).toBe(204);
    const replay = await shift(session, SHOP_A, key);
    expect(replay.status).toBe(401);
    expect(replay.body).not.toHaveProperty('capabilities');
    expect(await shiftEvents(session.sessionId)).toHaveLength(1);
  });
});

describe('shift start operation key: transactions and races (in process)', () => {
  let clock: FakeClock;
  let sessions: SessionService;
  let staff: StaffService;
  let identities: IdentityService;
  let provider: FakeIdentityProvider;

  beforeEach(async () => {
    // Undo the revocation test's change so each test starts from the fixture's assignments.
    await pool.query(
      "UPDATE role_assignments SET status = 'active', revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL WHERE id = $1",
      [CASHIER_SHOP_A_ASSIGNMENT],
    );
    clock = new FakeClock(new Date().toISOString());
    sessions = new SessionService(db, clock, 'fake');
    staff = new StaffService(db, clock, new AuthorizationService(db), sessions);
    identities = new IdentityService(db, clock, sessions);
    provider = new FakeIdentityProvider('test', clock);
  });

  async function signedIn(
    persona = 'synthetic-cashier-a',
  ): Promise<{ principal: Principal; refreshToken: string }> {
    const verified = await provider.verify(credentialFor(persona));
    if (!verified.ok) throw new Error(persona);
    const result = await identities.signIn(verified.identity, 'mobile');
    if (!result.ok) throw new Error(result.code);
    const authenticated = await sessions.authenticate(result.session.accessToken);
    if (!authenticated.ok) throw new Error(authenticated.code);
    return { principal: authenticated.principal, refreshToken: result.session.refreshToken };
  }

  async function principal(persona = 'synthetic-cashier-a'): Promise<Principal> {
    return (await signedIn(persona)).principal;
  }

  const newKey = () => keyOf(operationKey());

  /** Holds the session row FOR UPDATE, as a sign-out does, so a shift start waits at its session lock. */
  async function holdSession(sessionId: string) {
    const holder = await pool.connect();
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM sessions WHERE id = $1 FOR UPDATE', [sessionId]);
    return holder;
  }

  it('concurrent identical requests commit one effect; the others replay it', async () => {
    const actor = await principal();
    const key = newKey();
    const holder = await holdSession(actor.sessionId);
    let results;
    try {
      // The first claims the key, then waits at the held session lock with the claim uncommitted.
      const first = outcome(staff.startShift(actor, SHOP_A, key));
      expect(await stillPending(first)).toBe(true);
      // The duplicates now wait on the claimed key itself.
      const duplicates = Array.from({ length: 4 }, () => outcome(staff.startShift(actor, SHOP_A, key)));
      await waitFor(
        async () => {
          const { rows } = await pool.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE wait_event_type = 'Lock' AND query ILIKE 'insert into "idempotency_records"%'`,
          );
          return rows[0]?.n === 4 ? true : undefined;
        },
        { what: 'four duplicates waiting on the claimed key' },
      );
      expect(await stillPending(Promise.all(duplicates))).toBe(true);
      await holder.query('COMMIT');
      results = await Promise.all([first, ...duplicates]);
    } finally {
      holder.release();
    }
    expect(results).toEqual(Array.from({ length: 5 }, () => ({ ok: true, shop: SHOP_A })));
    expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
    expect(await records(key)).toHaveLength(1);
    expect(await activeShop(actor.sessionId)).toEqual({ active_retailer_id: A.id, active_shop_id: SHOP_A });
  });

  it('unstaged parallel duplicates also produce exactly one effect', async () => {
    const actor = await principal();
    const key = newKey();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => outcome(staff.startShift(actor, SHOP_A, key))),
    );
    expect(results.every((result) => result.ok)).toBe(true);
    expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
    expect(await records(key)).toHaveLength(1);
  });

  it('a failed transaction leaves no record, audit event or shop; the retry then succeeds once', async () => {
    const actor = await principal();
    const key = newKey();
    let failNext = true;
    class FailingSessions extends SessionService {
      override async setActiveShop(
        sessionId: string,
        retailerId: string,
        shopId: string,
        trx?: Kysely<Database> | Transaction<Database>,
      ): Promise<void> {
        await super.setActiveShop(sessionId, retailerId, shopId, trx);
        if (failNext) {
          failNext = false;
          throw new Error('synthetic failure after the active-shop update');
        }
      }
    }
    const failing = new StaffService(
      db,
      clock,
      new AuthorizationService(db),
      new FailingSessions(db, clock, 'fake'),
    );
    await expect(failing.startShift(actor, SHOP_A, key)).rejects.toThrow('synthetic failure');
    expect(await records(key)).toEqual([]);
    expect(await shiftEvents(actor.sessionId)).toEqual([]);
    expect(await activeShop(actor.sessionId)).toEqual({ active_retailer_id: null, active_shop_id: null });

    expect((await failing.startShift(actor, SHOP_A, key)).shop.id).toBe(SHOP_A);
    expect((await failing.startShift(actor, SHOP_A, key)).shop.id).toBe(SHOP_A);
    expect(await records(key)).toHaveLength(1);
    expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
  });

  it('a duplicate waiting on a claim that rolls back executes the operation itself, once', async () => {
    const actor = await principal();
    const key = newKey();
    let failNext = true;
    class FailingSessions extends SessionService {
      override async setActiveShop(
        sessionId: string,
        retailerId: string,
        shopId: string,
        trx?: Kysely<Database> | Transaction<Database>,
      ): Promise<void> {
        await super.setActiveShop(sessionId, retailerId, shopId, trx);
        if (failNext) {
          failNext = false;
          throw new Error('synthetic failure after the active-shop update');
        }
      }
    }
    const failing = new StaffService(
      db,
      clock,
      new AuthorizationService(db),
      new FailingSessions(db, clock, 'fake'),
    );
    const holder = await holdSession(actor.sessionId);
    let first;
    let second;
    try {
      // The failing request claims the key and waits at the session; the duplicate waits on the key.
      first = outcome(failing.startShift(actor, SHOP_A, key)).catch((error: Error) => error.message);
      expect(await stillPending(first)).toBe(true);
      second = outcome(staff.startShift(actor, SHOP_A, key));
      expect(await stillPending(second)).toBe(true);
      await holder.query('COMMIT');
      [first, second] = await Promise.all([first, second]);
    } finally {
      holder.release();
    }
    expect(first).toBe('synthetic failure after the active-shop update');
    expect(second).toEqual({ ok: true, shop: SHOP_A });
    expect(await records(key)).toHaveLength(1);
    expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
    expect(await activeShop(actor.sessionId)).toMatchObject({ active_shop_id: SHOP_A });
  });

  it('a new operation racing a sign-out is refused and leaves no record', async () => {
    const actor = await principal();
    const key = newKey();
    const signOut = await holdSession(actor.sessionId);
    let result;
    try {
      await signOut.query(
        "UPDATE sessions SET revoked_at = now(), revoke_reason = 'sign_out' WHERE id = $1",
        [actor.sessionId],
      );
      const pending = outcome(staff.startShift(actor, SHOP_A, key));
      expect(await stillPending(pending)).toBe(true);
      await signOut.query('COMMIT');
      result = await pending;
    } finally {
      signOut.release();
    }
    expect(result).toEqual({ ok: false, status: 401, code: 'unauthenticated' });
    expect(await records(key)).toEqual([]);
    expect(await shiftEvents(actor.sessionId)).toEqual([]);
  });

  it('a replay racing a sign-out is refused once the sign-out commits', async () => {
    const actor = await principal();
    const key = newKey();
    await staff.startShift(actor, SHOP_A, key);
    const signOut = await holdSession(actor.sessionId);
    let result;
    try {
      await signOut.query(
        "UPDATE sessions SET revoked_at = now(), revoke_reason = 'sign_out' WHERE id = $1",
        [actor.sessionId],
      );
      const replay = outcome(staff.startShift(actor, SHOP_A, key));
      expect(await stillPending(replay)).toBe(true);
      await signOut.query('COMMIT');
      result = await replay;
    } finally {
      signOut.release();
    }
    expect(result).toEqual({ ok: false, status: 401, code: 'unauthenticated' });
    expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
  });

  it('a replay racing an assignment revocation is denied once the revocation commits', async () => {
    const actor = await principal();
    const key = newKey();
    await staff.startShift(actor, SHOP_A, key);
    const revoker = await pool.connect();
    let result;
    try {
      await revoker.query('BEGIN');
      await revoker.query(
        "UPDATE role_assignments SET status = 'revoked', revoked_at = now(), revoke_reason = 'race test' WHERE id = $1",
        [CASHIER_SHOP_A_ASSIGNMENT],
      );
      await revoker.query(
        'UPDATE sessions SET active_retailer_id = NULL, active_shop_id = NULL WHERE user_id = $1 AND active_shop_id = $2',
        [actor.userId, SHOP_A],
      );
      const replay = outcome(staff.startShift(actor, SHOP_A, key));
      expect(await stillPending(replay)).toBe(true);
      await revoker.query('COMMIT');
      result = await replay;
    } finally {
      revoker.release();
    }
    expect(result).toEqual({ ok: false, status: 403, code: 'forbidden' });
    // Revoked stays revoked: the old key, or a new one, cannot regain the former shop.
    expect(await outcome(staff.startShift(actor, SHOP_A, key))).toMatchObject({ ok: false, status: 403 });
    expect(await outcome(staff.startShift(actor, SHOP_A, newKey()))).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(await activeShop(actor.sessionId)).toEqual({ active_retailer_id: null, active_shop_id: null });
    expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
  });

  it('an expired session cannot replay its operation', async () => {
    const actor = await principal();
    const key = newKey();
    await staff.startShift(actor, SHOP_A, key);
    clock.advance(SESSION_POLICY.absoluteMs + 1000);
    expect(await outcome(staff.startShift(actor, SHOP_A, key))).toEqual({
      ok: false,
      status: 401,
      code: 'unauthenticated',
    });
    expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
  });
});

/**
 * ST-07 (owner decision 38): different shift operations on one session are serialized at the
 * session lock instead of deadlocking when both upgrade a shared lock. Races are staged with a
 * hook inside the shift transaction (after the session lock, before the update) and observed in
 * pg_stat_activity, never by timing. On d4fe515 the first two tests fail with PostgreSQL's
 * `deadlock detected` (40P01).
 */
describe('different shift operations on one session (ST-07, in process)', () => {
  type Hook = (shift: { sessionId: string; shopId: string }) => Promise<void>;
  type Settled =
    { ok: true; shop: string } | { ok: false; status: number; code: string } | { ok: false; error: string };

  let clock: FakeClock;
  let sessions: SessionService;
  let staff: StaffService;
  let identities: IdentityService;
  let provider: FakeIdentityProvider;

  beforeEach(async () => {
    await pool.query(
      "UPDATE role_assignments SET status = 'active', revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL WHERE id = $1",
      [CASHIER_SHOP_A_ASSIGNMENT],
    );
    clock = new FakeClock(new Date().toISOString());
    sessions = new SessionService(db, clock, 'fake');
    staff = new StaffService(db, clock, new AuthorizationService(db), sessions);
    identities = new IdentityService(db, clock, sessions);
    provider = new FakeIdentityProvider('test', clock);
  });

  async function signedIn(persona = 'synthetic-cashier-a') {
    const verified = await provider.verify(credentialFor(persona));
    if (!verified.ok) throw new Error(persona);
    const result = await identities.signIn(verified.identity, 'mobile');
    if (!result.ok) throw new Error(result.code);
    const authenticated = await sessions.authenticate(result.session.accessToken);
    if (!authenticated.ok) throw new Error(authenticated.code);
    return { principal: authenticated.principal, refreshToken: result.session.refreshToken };
  }

  const newKey = () => keyOf(operationKey());
  const noHook: Hook = async () => {};

  /**
   * A SessionService that runs hooks inside the shift transaction: `beforeLock` after the claim
   * and before the session lock, `before` and `after` around the active-shop update.
   */
  class HookedSessions extends SessionService {
    readonly #before: Hook;
    readonly #after: Hook;
    readonly #beforeLock: (sessionId: string) => Promise<void>;
    constructor(before: Hook, after: Hook, beforeLock: (sessionId: string) => Promise<void>) {
      super(db, clock, 'fake');
      this.#before = before;
      this.#after = after;
      this.#beforeLock = beforeLock;
    }
    override async lockActiveForChange(
      trx: Transaction<Database>,
      sessionId: string,
    ): ReturnType<SessionService['lockActiveForChange']> {
      await this.#beforeLock(sessionId);
      return super.lockActiveForChange(trx, sessionId);
    }
    /** d4fe515's shift start took its session lock here; hooked alike for the negative control. */
    override async lockActive(trx: Transaction<Database>, sessionId: string): Promise<boolean> {
      await this.#beforeLock(sessionId);
      return super.lockActive(trx, sessionId);
    }
    override async setActiveShop(
      sessionId: string,
      retailerId: string,
      shopId: string,
      trx?: Kysely<Database> | Transaction<Database>,
    ): Promise<void> {
      await this.#before({ sessionId, shopId });
      await super.setActiveShop(sessionId, retailerId, shopId, trx);
      await this.#after({ sessionId, shopId });
    }
  }
  const hooked = (
    before: Hook,
    after: Hook = noHook,
    beforeLock: (sessionId: string) => Promise<void> = async () => {},
  ) =>
    new StaffService(db, clock, new AuthorizationService(db), new HookedSessions(before, after, beforeLock));

  function settle(promise: Promise<{ shop: { id: string } }>): Promise<Settled> {
    return promise.then(
      (context) => ({ ok: true as const, shop: context.shop.id }),
      (error: unknown) => {
        if (error instanceof ApiError) {
          return {
            ok: false as const,
            status: error.getStatus(),
            code: (error.getResponse() as { code: string }).code,
          };
        }
        const failure = error as { code?: string; message?: string };
        return { ok: false as const, error: failure.code ?? failure.message ?? String(error) };
      },
    );
  }

  /** The statement both session locks run (the shared one and the shift start's), and refresh's. */
  const SESSION_LOCK = 'select%from "sessions" inner join "users"%';

  /** Backends of this database waiting for a lock in a statement matching `pattern` (ILIKE; `|` separates alternatives). */
  async function lockWaiters(pattern: string): Promise<number[]> {
    const { rows } = await pool.query<{ pid: number }>(
      `SELECT pid FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE ANY ($1)`,
      [pattern.split('|')],
    );
    return rows.map((row) => row.pid);
  }

  /** The claim's insert (its foreign key share-locks the user row) or a session lock statement. */
  const CLAIM_OR_SESSION_LOCK = '%from "sessions" inner join "users"%|insert into "idempotency_records"%';

  const untilWaiting = (pattern: string, count = 1) =>
    waitFor(
      async () => {
        const pids = await lockWaiters(pattern);
        return pids.length >= count ? pids : undefined;
      },
      { intervalMs: 20, what: `${count} backend(s) waiting for a lock in ${pattern}` },
    );

  function deferred() {
    let resolve: () => void = () => undefined;
    const promise = new Promise<void>((done) => (resolve = done));
    return { promise, resolve };
  }

  /**
   * Holds each of `total` operations at its update until every one still to pass has either
   * reached the update too or is seen waiting at its session lock. On d4fe515 they all arrive,
   * each holding the session FOR SHARE (the lock-upgrade deadlock follows); corrected, the
   * others are seen queued at the session lock while one holds it.
   */
  function meetOrQueue(total: number) {
    let paused = 0;
    let passed = 0;
    let queued = 0;
    const order: string[] = [];
    const hook: Hook = async ({ shopId }) => {
      paused += 1;
      try {
        await waitFor(
          async () => {
            const remaining = total - passed;
            if (paused >= remaining) return true;
            if (paused + (await lockWaiters(SESSION_LOCK)).length >= remaining) {
              queued += 1;
              return true;
            }
            return undefined;
          },
          { intervalMs: 20, what: 'the other operations to arrive or queue' },
        );
      } finally {
        paused -= 1;
        passed += 1;
      }
      order.push(shopId);
    };
    return { hook, order, queued: () => queued };
  }

  /** Pauses a shift start just before its update, holding its locks, until released. */
  function pauseAtUpdate(sessionId?: string) {
    const arrived = deferred();
    const release = deferred();
    const hook: Hook = async (shift) => {
      if (sessionId && shift.sessionId !== sessionId) return;
      arrived.resolve();
      await release.promise;
    };
    return { hook, arrived: arrived.promise, release: release.resolve };
  }

  async function sessionRow(sessionId: string) {
    const { rows } = await pool.query<{
      active_retailer_id: string | null;
      active_shop_id: string | null;
      revoked_at: Date | null;
      refresh_count: number;
    }>('SELECT active_retailer_id, active_shop_id, revoked_at, refresh_count FROM sessions WHERE id = $1', [
      sessionId,
    ]);
    return rows[0];
  }

  async function shiftRecordCount(userId: string): Promise<number> {
    const { rows } = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM idempotency_records WHERE actor_user_id = $1 AND command = 'shift.start'`,
      [userId],
    );
    return rows[0]?.n ?? 0;
  }

  for (const [label, second] of [
    ['two different shops', SHOP_B],
    ['the same shop twice', SHOP_A],
  ] as const) {
    it(`two different operations for ${label} are serialized and each commits once`, async () => {
      const { principal: actor } = await signedIn();
      const keys = [newKey(), newKey()] as const;
      const gate = meetOrQueue(2);
      const gated = hooked(gate.hook);
      const results = await Promise.all([
        settle(gated.startShift(actor, SHOP_A, keys[0])),
        settle(gated.startShift(actor, second, keys[1])),
      ]);
      expect(results).toEqual([
        { ok: true, shop: SHOP_A },
        { ok: true, shop: second },
      ]);
      // The second operation was seen queued at the session lock while the first held it.
      expect(gate.queued()).toBe(1);
      const events = await shiftEvents(actor.sessionId);
      expect(events.map((event) => event.shop_id)).toEqual(gate.order);
      for (const key of keys) expect(await records(key)).toHaveLength(1);
      // The last committed selection is the active one.
      expect(await sessionRow(actor.sessionId)).toMatchObject({
        active_retailer_id: A.id,
        active_shop_id: gate.order[1],
        revoked_at: null,
      });
    });
  }

  it('five distinct concurrent operations: one audit event and one record each, the last one active', async () => {
    const { principal: actor } = await signedIn();
    const before = await shiftRecordCount(actor.userId);
    const shops = [SHOP_A, SHOP_B, SHOP_A, SHOP_B, SHOP_A];
    const keys = shops.map(() => newKey());
    const gate = meetOrQueue(shops.length);
    const gated = hooked(gate.hook);
    const results = await Promise.all(
      shops.map((shop, index) => settle(gated.startShift(actor, shop, keys[index] ?? ''))),
    );
    expect(results).toEqual(shops.map((shop) => ({ ok: true, shop })));
    expect(gate.queued()).toBe(shops.length - 1);
    const events = await shiftEvents(actor.sessionId);
    expect(events).toHaveLength(5);
    expect(events.map((event) => event.shop_id)).toEqual(gate.order);
    for (const key of keys) expect(await records(key)).toHaveLength(1);
    expect(await shiftRecordCount(actor.userId)).toBe(before + 5);
    expect((await sessionRow(actor.sessionId))?.active_shop_id).toBe(gate.order[4]);
  });

  it('identical keys among distinct operations still produce exactly one effect per key', async () => {
    const { principal: actor } = await signedIn();
    const repeated = newKey();
    const distinct = newKey();
    const gate = meetOrQueue(2);
    const gated = hooked(gate.hook);
    const results = await Promise.all([
      settle(gated.startShift(actor, SHOP_A, repeated)),
      settle(gated.startShift(actor, SHOP_A, distinct)),
      settle(gated.startShift(actor, SHOP_A, repeated)),
      settle(gated.startShift(actor, SHOP_A, repeated)),
    ]);
    expect(results).toEqual(Array.from({ length: 4 }, () => ({ ok: true, shop: SHOP_A })));
    expect(await shiftEvents(actor.sessionId)).toHaveLength(2);
    expect(await records(repeated)).toHaveLength(1);
    expect(await records(distinct)).toHaveLength(1);
  });

  it('a duplicate waiting on the claim holds no session lock while it waits', async () => {
    const { principal: actor } = await signedIn();
    const other = await signedIn();
    const key = newKey();
    const pause = pauseAtUpdate();
    const gated = hooked(pause.hook);
    const first = settle(gated.startShift(actor, SHOP_A, key));
    await pause.arrived;
    const duplicate = settle(gated.startShift(actor, SHOP_A, key));
    const [pid] = await untilWaiting('insert into "idempotency_records"%');
    // No lock of any kind on the sessions table: the duplicate has not touched it.
    const { rows } = await pool.query<{ mode: string }>(
      `SELECT mode FROM pg_locks WHERE pid = $1 AND relation = 'sessions'::regclass`,
      [pid],
    );
    expect(rows).toEqual([]);
    // Another session's lock is not blocked by either of them.
    expect(await db.transaction().execute((trx) => sessions.lockActive(trx, other.principal.sessionId))).toBe(
      true,
    );
    pause.release();
    expect(await Promise.all([first, duplicate])).toEqual([
      { ok: true, shop: SHOP_A },
      { ok: true, shop: SHOP_A },
    ]);
    expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
    expect(await records(key)).toHaveLength(1);
  });

  it('a rolled-back operation releases its claim and the queued one proceeds; the retry runs once', async () => {
    const { principal: actor } = await signedIn();
    const failingKey = newKey();
    const otherKey = newKey();
    const pause = pauseAtUpdate();
    let failNext = true;
    const gated = hooked(pause.hook, async ({ shopId }) => {
      if (failNext && shopId === SHOP_A) {
        failNext = false;
        throw new Error('synthetic failure after the active-shop update');
      }
    });
    const failing = settle(gated.startShift(actor, SHOP_A, failingKey));
    await pause.arrived;
    const other = settle(gated.startShift(actor, SHOP_B, otherKey));
    await untilWaiting(SESSION_LOCK);
    pause.release();
    expect(await Promise.all([failing, other])).toEqual([
      { ok: false, error: 'synthetic failure after the active-shop update' },
      { ok: true, shop: SHOP_B },
    ]);
    expect(await records(failingKey)).toEqual([]);
    expect((await shiftEvents(actor.sessionId)).map((event) => event.shop_id)).toEqual([SHOP_B]);
    expect((await sessionRow(actor.sessionId))?.active_shop_id).toBe(SHOP_B);
    // The failed operation's retry, with its own key, now runs once.
    expect(await settle(staff.startShift(actor, SHOP_A, failingKey))).toEqual({ ok: true, shop: SHOP_A });
    expect(await settle(staff.startShift(actor, SHOP_A, failingKey))).toEqual({ ok: true, shop: SHOP_A });
    expect((await shiftEvents(actor.sessionId)).map((event) => event.shop_id)).toEqual([SHOP_B, SHOP_A]);
    expect(await records(failingKey)).toHaveLength(1);
  });

  it("another session's operation is not delayed by this session's lock", async () => {
    const phone = await signedIn();
    const tablet = await signedIn();
    const pause = pauseAtUpdate(phone.principal.sessionId);
    const gated = hooked(pause.hook);
    const held = settle(gated.startShift(phone.principal, SHOP_A, newKey()));
    await pause.arrived;
    // The phone's transaction still holds its session; the tablet commits meanwhile.
    expect(await settle(gated.startShift(tablet.principal, SHOP_B, newKey()))).toEqual({
      ok: true,
      shop: SHOP_B,
    });
    expect(await shiftEvents(tablet.principal.sessionId)).toHaveLength(1);
    expect(await shiftEvents(phone.principal.sessionId)).toHaveLength(0);
    pause.release();
    expect(await held).toEqual({ ok: true, shop: SHOP_A });
    expect((await sessionRow(phone.principal.sessionId))?.active_shop_id).toBe(SHOP_A);
    expect((await sessionRow(tablet.principal.sessionId))?.active_shop_id).toBe(SHOP_B);
  });

  it('a delayed replay of shop A queued behind a new selection of B is superseded and changes nothing', async () => {
    const { principal: actor } = await signedIn();
    const keyA = newKey();
    expect(await settle(staff.startShift(actor, SHOP_A, keyA))).toEqual({ ok: true, shop: SHOP_A });
    const pause = pauseAtUpdate();
    const gated = hooked(pause.hook);
    const selectB = settle(gated.startShift(actor, SHOP_B, newKey()));
    await pause.arrived;
    const replayA = settle(gated.startShift(actor, SHOP_A, keyA));
    await untilWaiting(SESSION_LOCK);
    pause.release();
    expect(await Promise.all([selectB, replayA])).toEqual([
      { ok: true, shop: SHOP_B },
      { ok: false, status: 409, code: 'shift_superseded' },
    ]);
    expect((await sessionRow(actor.sessionId))?.active_shop_id).toBe(SHOP_B);
    expect((await shiftEvents(actor.sessionId)).map((event) => event.shop_id)).toEqual([SHOP_A, SHOP_B]);
    expect(await records(keyA)).toHaveLength(1);
  });

  it('replaying an older operation after a later return to the same shop has no effect', async () => {
    const { principal: actor } = await signedIn();
    const before = await shiftRecordCount(actor.userId);
    const first = newKey();
    await staff.startShift(actor, SHOP_A, first);
    await staff.startShift(actor, SHOP_B, newKey());
    await staff.startShift(actor, SHOP_A, newKey());
    // The documented contract: the replay answers with the present state, writing nothing.
    expect(await settle(staff.startShift(actor, SHOP_A, first))).toEqual({ ok: true, shop: SHOP_A });
    expect((await shiftEvents(actor.sessionId)).map((event) => event.shop_id)).toEqual([
      SHOP_A,
      SHOP_B,
      SHOP_A,
    ]);
    expect(await shiftRecordCount(actor.userId)).toBe(before + 3);
    expect((await sessionRow(actor.sessionId))?.active_shop_id).toBe(SHOP_A);
  });

  describe('against revocation, sign-out, refresh, user status and protected writes', () => {
    it('an assignment revocation waits for a shift start in progress, then clears its shop', async () => {
      const { principal: cashier } = await signedIn();
      const before = await shiftRecordCount(cashier.userId);
      const owner = await signedIn('synthetic-owner-a');
      await sessions.markMfaVerified(owner.principal.sessionId);
      const ownerPrincipal = { ...owner.principal, mfaVerified: true };
      const pause = pauseAtUpdate();
      const shift = settle(hooked(pause.hook).startShift(cashier, SHOP_A, newKey()));
      await pause.arrived;
      const revoke = staff.revoke(ownerPrincipal, A.id, CASHIER_SHOP_A_ASSIGNMENT, 'race test');
      await untilWaiting('select%from "role_assignments"%for update');
      pause.release();
      expect(await shift).toEqual({ ok: true, shop: SHOP_A });
      expect((await revoke).status).toBe('revoked');
      expect(await sessionRow(cashier.sessionId)).toMatchObject({
        active_retailer_id: null,
        active_shop_id: null,
        revoked_at: null,
      });
      expect(await shiftEvents(cashier.sessionId)).toHaveLength(1);
      expect(await settle(staff.startShift(cashier, SHOP_A, newKey()))).toEqual({
        ok: false,
        status: 403,
        code: 'forbidden',
      });
      expect(await shiftRecordCount(cashier.userId)).toBe(before + 1);
    });

    it('a sign-out waits for a shift start in progress; the session then stays revoked', async () => {
      const { principal: actor } = await signedIn();
      const before = await shiftRecordCount(actor.userId);
      const key = newKey();
      const pause = pauseAtUpdate();
      const shift = settle(hooked(pause.hook).startShift(actor, SHOP_A, key));
      await pause.arrived;
      const signOut = sessions.revoke(actor.sessionId, actor.userId, 'sign_out');
      await untilWaiting('update "sessions"%');
      pause.release();
      expect(await shift).toEqual({ ok: true, shop: SHOP_A });
      await signOut;
      const row = await sessionRow(actor.sessionId);
      expect(row?.revoked_at).not.toBeNull();
      expect(await settle(staff.startShift(actor, SHOP_A, key))).toEqual({
        ok: false,
        status: 401,
        code: 'unauthenticated',
      });
      expect(await settle(staff.startShift(actor, SHOP_B, newKey()))).toMatchObject({ status: 401 });
      expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
      expect(await shiftRecordCount(actor.userId)).toBe(before + 1);
    });

    it('a token refresh waits for a shift start in progress, and both commit', async () => {
      const { principal: actor, refreshToken } = await signedIn();
      const pause = pauseAtUpdate();
      const shift = settle(hooked(pause.hook).startShift(actor, SHOP_A, newKey()));
      await pause.arrived;
      const refreshed = sessions.refresh(refreshToken);
      await untilWaiting(SESSION_LOCK);
      pause.release();
      expect(await shift).toEqual({ ok: true, shop: SHOP_A });
      expect((await refreshed)?.issued.sessionId).toBe(actor.sessionId);
      expect(await sessionRow(actor.sessionId)).toMatchObject({
        active_shop_id: SHOP_A,
        revoked_at: null,
        refresh_count: 1,
      });
      expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
    });

    it('a token refresh racing a claimed shift start, before its session lock, does not deadlock', async () => {
      const { principal: actor, refreshToken } = await signedIn();
      const key = newKey();
      const claimed = deferred();
      const release = deferred();
      // Paused after its claim: it holds the assignment FOR SHARE and, through the claim's
      // foreign key, the user row FOR KEY SHARE, but no session lock yet.
      const shift = settle(
        hooked(noHook, noHook, async () => {
          claimed.resolve();
          await release.promise;
        }).startShift(actor, SHOP_A, key),
      );
      await claimed.promise;
      let refreshDone = false;
      const refreshed = sessions.refresh(refreshToken).then(
        (result) => {
          refreshDone = true;
          return { ok: true as const, sessionId: result?.issued.sessionId ?? null };
        },
        (error: { code?: string }) => {
          refreshDone = true;
          return { ok: false as const, error: error.code ?? String(error) };
        },
      );
      // Either the refresh completes, or it is seen waiting on the user row while holding the
      // session row (d4fe515: it then deadlocks with the shift's session lock).
      await waitFor(
        async () => (refreshDone || (await lockWaiters(SESSION_LOCK)).length > 0 ? true : undefined),
        {
          intervalMs: 20,
          what: 'the refresh to finish or wait',
        },
      );
      release.resolve();
      expect(await Promise.all([shift, refreshed])).toEqual([
        { ok: true, shop: SHOP_A },
        { ok: true, sessionId: actor.sessionId },
      ]);
      expect(await sessionRow(actor.sessionId)).toMatchObject({
        active_shop_id: SHOP_A,
        revoked_at: null,
        refresh_count: 1,
      });
      expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
      expect(await records(key)).toHaveLength(1);
    });

    it('a shift start waits for a refresh in progress, then commits on the refreshed session', async () => {
      const { principal: actor } = await signedIn();
      const key = newKey();
      const refresher = await pool.connect();
      let result;
      try {
        // The locks and update a refresh makes (session FOR UPDATE, user FOR SHARE).
        await refresher.query('BEGIN');
        await refresher.query(
          'SELECT s.id FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 FOR UPDATE OF s FOR SHARE OF u',
          [actor.sessionId],
        );
        await refresher.query('UPDATE sessions SET refresh_count = refresh_count + 1 WHERE id = $1', [
          actor.sessionId,
        ]);
        const shift = settle(staff.startShift(actor, SHOP_A, key));
        // It waits at the claim (its foreign key share-locks the user) or at the session lock.
        await untilWaiting(CLAIM_OR_SESSION_LOCK);
        await refresher.query('COMMIT');
        result = await shift;
      } finally {
        refresher.release();
      }
      expect(result).toEqual({ ok: true, shop: SHOP_A });
      expect(await sessionRow(actor.sessionId)).toMatchObject({
        active_shop_id: SHOP_A,
        revoked_at: null,
        refresh_count: 1,
      });
      expect(await records(key)).toHaveLength(1);
    });

    it('disabling the user first refuses the shift start with no record; a shift start first delays the disable', async () => {
      const { principal: actor } = await signedIn();
      const key = newKey();
      const disabler = await pool.connect();
      try {
        await disabler.query('BEGIN');
        await disabler.query("UPDATE users SET status = 'disabled', disabled_at = now() WHERE id = $1", [
          actor.userId,
        ]);
        const refused = settle(staff.startShift(actor, SHOP_A, key));
        await untilWaiting(SESSION_LOCK);
        await disabler.query('COMMIT');
        expect(await refused).toEqual({ ok: false, status: 401, code: 'unauthenticated' });
        expect(await records(key)).toEqual([]);
        expect(await shiftEvents(actor.sessionId)).toEqual([]);
        expect((await sessionRow(actor.sessionId))?.active_shop_id).toBeNull();

        await pool.query("UPDATE users SET status = 'active', disabled_at = NULL WHERE id = $1", [
          actor.userId,
        ]);
        const pause = pauseAtUpdate();
        const shift = settle(hooked(pause.hook).startShift(actor, SHOP_A, key));
        await pause.arrived;
        await disabler.query('BEGIN');
        const disable = disabler.query(
          "UPDATE users SET status = 'disabled', disabled_at = now() WHERE id = $1",
          [actor.userId],
        );
        await untilWaiting('UPDATE users SET status%');
        pause.release();
        expect(await shift).toEqual({ ok: true, shop: SHOP_A });
        await disable;
        await disabler.query('ROLLBACK');
      } finally {
        await pool.query("UPDATE users SET status = 'active', disabled_at = NULL WHERE id = $1", [
          actor.userId,
        ]);
        disabler.release();
      }
      expect(await shiftEvents(actor.sessionId)).toHaveLength(1);
      expect(await records(key)).toHaveLength(1);
    });

    it('a protected write holding the session FOR SHARE delays a shift start, and the reverse', async () => {
      const { principal: actor } = await signedIn();
      const writer = await pool.connect();
      let result;
      try {
        // The lock lockActive takes for a protected write (program, retail, invitation...).
        await writer.query('BEGIN');
        await writer.query(
          'SELECT s.id FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 FOR SHARE',
          [actor.sessionId],
        );
        const shift = settle(staff.startShift(actor, SHOP_A, newKey()));
        await untilWaiting(SESSION_LOCK);
        await writer.query('COMMIT');
        result = await shift;
      } finally {
        writer.release();
      }
      expect(result).toEqual({ ok: true, shop: SHOP_A });

      const pause = pauseAtUpdate();
      const shift = settle(hooked(pause.hook).startShift(actor, SHOP_B, newKey()));
      await pause.arrived;
      const write = db.transaction().execute((trx) => sessions.lockActive(trx, actor.sessionId));
      await untilWaiting(SESSION_LOCK);
      pause.release();
      expect(await shift).toEqual({ ok: true, shop: SHOP_B });
      expect(await write).toBe(true);
      expect((await shiftEvents(actor.sessionId)).map((event) => event.shop_id)).toEqual([SHOP_A, SHOP_B]);
    });

    it('protected writes keep sharing the session lock with each other', async () => {
      const { principal: actor } = await signedIn();
      const writer = await pool.connect();
      try {
        await writer.query('BEGIN');
        await writer.query(
          'SELECT s.id FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 FOR SHARE',
          [actor.sessionId],
        );
        // Completes while the other share lock is still held.
        expect(await db.transaction().execute((trx) => sessions.lockActive(trx, actor.sessionId))).toBe(true);
        await writer.query('COMMIT');
      } finally {
        writer.release();
      }
    });
  });
});
