import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, SYNTHETIC_PERSONAS } from '@tornaki/db';
import { DEMO_SHOP, prepareCheckoutDemo, type DemoSummary } from '../src/demo/checkout-demo.js';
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

/**
 * Phase 04 checkout through the built API (docs/decisions/0017): the real routes, JSON validation,
 * error bodies and long polling. Two API processes share the database, so a change committed
 * through one wakes a long poll held by the other (one LISTEN connection each). A response lost in
 * transit is replayed with the same operation key, and no bearer token ever reaches a log line.
 * Data: the phase 04 demonstration (Synthetic Retailer B, Harbor Pages Shop 1).
 */
const API = 'apps/api/dist/main.js';
const pool = testPool();
const db = createDb(testPool(4));
let one: RunningProcess;
let two: RunningProcess;
let baseOne: string;
let baseTwo: string;
let demo: DemoSummary;
const tokens = new Map<string, string>();
let counter = 0;
const key = () => ({ 'idempotency-key': `api-test-${process.pid}-${(counter += 1)}` });

async function start(port: number, evidenceDir: string) {
  const running = startNode(API, {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'disabled',
    MFA_MODE: 'fake',
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    TRUST_PROXY_HOPS: '1',
    DATABASE_URL: testDatabaseUrl(),
    EVIDENCE_STORE_MODE: 'local',
    LOCAL_EVIDENCE_DIR: evidenceDir,
    MALWARE_SCAN_MODE: 'fake',
    PUBLIC_WEB_BASE_URL: 'http://localhost:4173',
  });
  const base = `http://127.0.0.1:${port}`;
  await waitFor(async () => ((await fetch(`${base}/v1/health/ready`)).ok ? true : undefined), {
    what: `API ready. Output:\n${running.output()}`,
  });
  return { running, base };
}

async function as(persona: string): Promise<string> {
  const cached = tokens.get(persona);
  if (cached) return cached;
  const signIn = await api<{ accessToken: string }>(baseOne, 'POST', '/v1/auth/sessions', {
    body: { credential: ['fake', persona].join('-'), client: 'mobile' },
  });
  expect(signIn.status, JSON.stringify(signIn.body)).toBe(201);
  tokens.set(persona, signIn.body.accessToken);
  return signIn.body.accessToken;
}

beforeAll(async () => {
  await resetTestDatabase(pool);
  demo = await prepareCheckoutDemo(db);
  const evidenceDir = await mkdtemp(join(tmpdir(), 'tornaki-p04-api-evidence-'));
  ({ running: one, base: baseOne } = await start(await freePort(), evidenceDir));
  ({ running: two, base: baseTwo } = await start(await freePort(), evidenceDir));
});

afterAll(async () => {
  await one?.stop();
  await two?.stop();
  await db.destroy();
  await pool.end();
});

describe('checkout over HTTP', () => {
  it('issues, scans, claims and replays; another process wakes the cashier long poll; no token in any log', async () => {
    const cashier = await as('synthetic-cashier-b');
    expect(
      (await api(baseOne, 'POST', `/v1/shops/${DEMO_SHOP}/shift`, { token: cashier, headers: key() })).status,
    ).toBe(200);
    const coffee = demo.programs.find((program) => program.name === 'Harbor coffee card')?.id as string;
    const createKey = key();
    const created = await api<{
      sale: { id: string; version: number; status: string };
      qr: { token: string; claimUrl: string };
    }>(baseOne, 'POST', `/v1/shops/${DEMO_SHOP}/sales`, {
      token: cashier,
      headers: createKey,
      body: { programs: [{ programId: coffee, itemCount: 2 }] },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.qr.claimUrl).toMatch(/^http:\/\/localhost:4173\/c\/#t=tq_/);
    expect(created.headers.get('cache-control')).toBe('no-store');
    // The lost creation answer: replayed without the token.
    const replay = await api<{ sale: { id: string }; qr: null; replayed: boolean }>(
      baseOne,
      'POST',
      `/v1/shops/${DEMO_SHOP}/sales`,
      {
        token: cashier,
        headers: createKey,
        body: { programs: [{ programId: coffee, itemCount: 2 }] },
      },
    );
    expect(replay.body).toMatchObject({ qr: null, replayed: true, sale: { id: created.body.sale.id } });
    expect(JSON.stringify(replay.body)).not.toContain(created.body.qr.token);

    // The cashier long-polls on process two; the shopper's first scan goes to process one.
    const polling = api<{ sale: { status: string; version: number; releasesCashier: boolean } }>(
      baseTwo,
      'GET',
      `/v1/sales/${created.body.sale.id}/status?since=${created.body.sale.version}`,
      { token: cashier },
    );
    await waitFor(
      async () => {
        const { rows } = await pool.query<{ n: string }>(
          `SELECT count(*) AS n FROM pg_stat_activity WHERE application_name = 'tornaki-api-listen' AND query LIKE 'LISTEN%'`,
        );
        return Number(rows[0]?.n) >= 2 ? true : undefined;
      },
      { what: 'two listener connections' },
    );
    const started = Date.now();
    const scanned = await api<{ pendingToken: string; claim: { status: string } }>(
      baseOne,
      'POST',
      '/v1/claims/scan',
      {
        body: { qrToken: created.body.qr.token },
      },
    );
    expect(scanned.status, JSON.stringify(scanned.body)).toBe(200);
    const woke = await polling;
    expect(woke.body.sale).toMatchObject({ status: 'scanned', releasesCashier: true });
    expect(Date.now() - started).toBeLessThan(5_000);

    // The shopper claims; the response is lost; the same operation returns the same receipt.
    const shopper = await as('synthetic-customer-1');
    const claimKey = key();
    const claim = () =>
      api<{ receipt: { transactionId: string; credits: { quantity: number; balance: number }[] } }>(
        baseOne,
        'POST',
        '/v1/claims',
        {
          token: shopper,
          headers: claimKey,
          body: { pendingToken: scanned.body.pendingToken },
        },
      );
    const first = await claim();
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const second = await claim();
    expect(second.body.receipt).toEqual(first.body.receipt);
    expect(first.body.receipt.credits).toMatchObject([{ quantity: 2, balance: 2 }]);
    // A second shopper re-reading the QR gets nothing about the claimant.
    const stranger = await as('synthetic-customer-2');
    const refused = await api(baseOne, 'POST', '/v1/claims/lookup', {
      token: stranger,
      body: { qrToken: created.body.qr.token },
    });
    expect(refused).toMatchObject({
      status: 409,
      body: { code: 'already_processed', message: 'This purchase was already scanned or claimed' },
    });
    const anonymous = await api(baseOne, 'POST', '/v1/claims/scan', {
      body: { qrToken: created.body.qr.token },
    });
    expect(anonymous).toMatchObject({ status: 409, body: { code: 'already_processed' } });

    // Malformed bodies and keys are refused before anything runs; a token never sits in a URL.
    expect((await api(baseOne, 'POST', '/v1/claims/scan', { body: { qrToken: 'not-a-token' } })).status).toBe(
      400,
    );
    expect(
      (
        await api(baseOne, 'POST', '/v1/claims', {
          token: shopper,
          body: { pendingToken: scanned.body.pendingToken },
        })
      ).status,
    ).toBe(400);
    const logs = `${one.output()}\n${two.output()}`;
    expect(logs).not.toContain(created.body.qr.token);
    expect(logs).not.toContain(scanned.body.pendingToken);
  });

  it('a promotional sale: verified shopper approval, receipt required, Confirm paid once over HTTP', async () => {
    const cashier = await as('synthetic-cashier-b');
    await api(baseOne, 'POST', `/v1/shops/${DEMO_SHOP}/shift`, { token: cashier, headers: key() });
    const coffee = demo.programs.find((program) => program.name === 'Harbor coffee card')?.id as string;
    const offers = await api<{ offers: { id: string; remainingAtShop: number }[] }>(
      baseOne,
      'GET',
      `/v1/shops/${DEMO_SHOP}/offers`,
      {
        token: cashier,
      },
    );
    expect(offers.body.offers).toMatchObject([{ id: demo.offerId }]);
    const created = await api<{ sale: { id: string }; qr: { token: string } }>(
      baseOne,
      'POST',
      `/v1/shops/${DEMO_SHOP}/sales`,
      {
        token: cashier,
        headers: key(),
        body: { programs: [{ programId: coffee, itemCount: 1 }], offerId: demo.offerId },
      },
    );
    // The shop's setting decides parking; a request that states it is refused (owner decision 42).
    const override = await api(baseOne, 'POST', `/v1/shops/${DEMO_SHOP}/sales`, {
      token: cashier,
      headers: key(),
      body: { programs: [{ programId: coffee, itemCount: 1 }], offerId: demo.offerId, posCanPark: true },
    });
    expect(override).toMatchObject({ status: 400, body: { code: 'invalid_request' } });
    expect(created.body.sale).toMatchObject({ posCanPark: true });
    const scanned = await api<{ pendingToken: string }>(baseOne, 'POST', '/v1/claims/scan', {
      body: { qrToken: created.body.qr.token },
    });
    const verified = await as('synthetic-customer-2');
    const approved = await api(baseOne, 'POST', '/v1/claims', {
      token: verified,
      headers: key(),
      body: { pendingToken: scanned.body.pendingToken },
    });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const state = await api<{ sale: { status: string; version: number; receiptRequired: boolean } }>(
      baseOne,
      'GET',
      `/v1/sales/${created.body.sale.id}`,
      {
        token: cashier,
      },
    );
    expect(state.body.sale).toMatchObject({ status: 'approved', receiptRequired: true });
    const missing = await api(baseOne, 'POST', `/v1/sales/${created.body.sale.id}/confirm-paid`, {
      token: cashier,
      headers: key(),
      body: { expectedVersion: state.body.sale.version },
    });
    expect(missing).toMatchObject({ status: 422, body: { code: 'receipt_required' } });
    const confirmKey = key();
    const confirm = () =>
      api<{ sale: { status: string } }>(baseOne, 'POST', `/v1/sales/${created.body.sale.id}/confirm-paid`, {
        token: cashier,
        headers: confirmKey,
        body: { expectedVersion: state.body.sale.version, receiptReference: '000123', tillId: '1' },
      });
    expect((await confirm()).body.sale.status).toBe('settled');
    expect((await confirm()).body.sale.status).toBe('settled');
    const { rows } = await pool.query(
      `SELECT count(*)::int AS entries FROM ledger_entries WHERE source_ref = $1`,
      [created.body.sale.id],
    );
    expect(rows[0]).toEqual({ entries: 1 });
    // Page parameters are validated, and the manager lists refuse a cashier.
    const list = (path: string, token: string) =>
      api(baseOne, 'GET', `/v1/shops/${DEMO_SHOP}/${path}`, { token });
    const manager = await as('synthetic-manager-b');
    for (const path of ['sales?limit=0', 'sales?limit=51', 'sales?cursor=x', 'outage-claims?view=all'])
      expect((await list(path, manager)).status, path).toBe(400);
    expect((await list(`sales?scope=reconciliation&cursor=${demo.offerId}`, manager)).status).toBe(400);
    expect((await list('sales?scope=reconciliation&limit=50', manager)).body).toEqual({
      sales: [],
      nextCursor: null,
    });
    expect((await list('outage-claims', manager)).body).toMatchObject({ view: 'pending', nextCursor: null });
    expect((await list('sales?scope=reconciliation', cashier)).status).toBe(403);
    expect((await list('outage-claims?view=history', cashier)).status).toBe(403);
    // A foreign cashier and an unauthenticated caller learn nothing.
    const foreign = await as('synthetic-cashier-a');
    expect(
      (await api(baseOne, 'GET', `/v1/sales/${created.body.sale.id}`, { token: foreign })).body,
    ).toMatchObject({ code: 'forbidden' });
    expect((await api(baseOne, 'GET', `/v1/sales/${created.body.sale.id}`)).status).toBe(401);
    expect(SYNTHETIC_PERSONAS['synthetic-manager-b'].userId).toBeTruthy();
  });

  it('a proof is served, and audited, only to the same-shop manager the request names (P04-16)', async () => {
    await pool.query(
      `INSERT INTO service_outages (started_at, restored_at, note, is_synthetic, created_at)
       VALUES (now() - interval '10 minutes', now() - interval '1 second', 'Synthetic outage', true, now())`,
    );
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const submitted = await api<{ claim: { id: string } }>(baseOne, 'POST', '/v1/outage-claims', {
      token: await as('synthetic-customer-2'),
      headers: key(),
      body: {
        shopId: DEMO_SHOP,
        purchasedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        receiptReference: 'P04-16',
        evidence: { contentType: 'image/png', dataBase64: png },
      },
    });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);
    const manager = await as('synthetic-manager-b');
    const id = submitted.body.claim.id;
    await api(baseOne, 'GET', `/v1/shops/${DEMO_SHOP}/outage-claims`, { token: manager });
    const own = SYNTHETIC_PERSONAS['synthetic-manager-b'].userId;
    const read = async (persona: Parameters<typeof as>[0], account?: string) =>
      fetch(`${baseOne}/v1/shops/${DEMO_SHOP}/outage-claims/${id}/evidence`, {
        headers: {
          authorization: `Bearer ${await as(persona)}`,
          ...(account === undefined ? {} : { 'x-tornaki-account': account }),
        },
      });
    const audited = async () =>
      (
        await pool.query<{ actor: string }>(
          `SELECT actor_user_id AS actor FROM audit_events
            WHERE action = 'outage_evidence.accessed' AND details->>'outageClaimId' = $1`,
          [id],
        )
      ).rows.map((row) => row.actor);

    const refusals = [
      ['synthetic-manager-b', SYNTHETIC_PERSONAS['synthetic-manager-a'].userId, 'account_changed'],
      ['synthetic-manager-b', '', 'account_changed'],
      ['synthetic-manager-a', SYNTHETIC_PERSONAS['synthetic-manager-a'].userId, 'forbidden'],
      ['synthetic-cashier-b', SYNTHETIC_PERSONAS['synthetic-cashier-b'].userId, 'forbidden'],
      ['synthetic-customer-2', SYNTHETIC_PERSONAS['synthetic-customer-2'].userId, 'forbidden'],
    ] as const;
    for (const [persona, account, expected] of refusals) {
      const refused = await read(persona, account);
      expect([refused.status, await refused.json()]).toMatchObject([403, { code: expected }]);
    }
    expect(await audited()).toEqual([]);

    const file = await read('synthetic-manager-b', own);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer()).toString('base64')).toBe(png);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('content-disposition')).toBe('attachment; filename="proof-of-purchase"');
    expect(file.headers.get('cache-control')).toBe('no-store');
    expect(await audited()).toEqual([own]);
    // A client that does not name its account, such as the app, is served as before.
    expect((await read('synthetic-manager-b')).status).toBe(200);
    expect(await audited()).toEqual([own, own]);
  });
});
