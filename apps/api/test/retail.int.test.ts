import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  FakeAccountingSink,
  FakeBillingNoticeSender,
  FakePaymentGateway,
  LogAlertSink,
  dispatchOutbox,
  processWebhookEvents,
  type BillingDeps,
} from '@tornaki/billing';
import { createDb, SYNTHETIC_TENANTS } from '@tornaki/db';
import { EICAR_TEST_STRING, InMemoryMailbox, SystemClock } from '@tornaki/platform';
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
 * Phase 02 acceptance through the API's normal entry points: the built API, real PostgreSQL and
 * the local fakes (identity, MFA, gateway, evidence store, malware scanner). Synthetic data only.
 * Callbacks are stored by the API and processed by the worker's code, run here in-process.
 */
const API = 'apps/api/dist/main.js';
const SECRET = 'synthetic-test-only-webhook-secret-0001';
const pool = testPool();
const db = createDb(testPool(4));
const A = SYNTHETIC_TENANTS.retailerA;
const B = SYNTHETIC_TENANTS.retailerB;
const CEDAR1 = A.brands.cedarCup.shops.one.id;
const CEDAR2 = A.brands.cedarCup.shops.two.id;
const HARBOR1 = B.brands.harborPages.shops.one.id;
const ASSIGN = {
  ownerA: '00000000-0000-4000-8000-0000000e0001',
  managerA: '00000000-0000-4000-8000-0000000e0002',
  cashierCedar1: '00000000-0000-4000-8000-0000000e0003',
  cashierCedar2: '00000000-0000-4000-8000-0000000e0004',
  cashierHarbor: '00000000-0000-4000-8000-0000000e0006',
};

const PDF = Buffer.from('%PDF-1.4\n% synthetic test document, no real identity data\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const b64 = (buffer: Buffer) => buffer.toString('base64');

let apiProcess: RunningProcess;
let base: string;
let deps: BillingDeps;
let gatewayDir: string;
let sinks: Parameters<typeof dispatchOutbox>[1];

type Session = { accessToken: string; user: { id: string } };
const sessions = new Map<string, Session>();
const credential = (persona: string) => ['fake', persona].join('-');
const code = (result: ApiResult) => (result.body as { code?: string }).code;

async function as(persona: string, mfa = true): Promise<string> {
  const key = `${persona}:${mfa}`;
  const cached = sessions.get(key);
  if (cached) return cached.accessToken;
  const signIn = await api<Session>(base, 'POST', '/v1/auth/sessions', {
    body: { credential: credential(persona), client: 'mobile' },
  });
  expect(signIn.status, JSON.stringify(signIn.body)).toBe(201);
  if (mfa) {
    const verified = await api(base, 'POST', '/v1/auth/mfa/verify', {
      token: signIn.body.accessToken,
      body: { code: '000000' },
    });
    expect(verified.status).toBe(200);
  }
  sessions.set(key, signIn.body);
  return signIn.body.accessToken;
}

let keyCounter = 0;
const idem = () => ({ 'idempotency-key': `test-key-${Date.now()}-${(keyCounter += 1)}` });

async function upload(
  token: string,
  retailerId: string,
  caseId: string,
  requirementCode: string,
  bytes = PDF,
  type = 'application/pdf',
) {
  return api<{ evidenceId: string; scanStatus: string }>(
    base,
    'POST',
    `/v1/retailers/${retailerId}/cases/${caseId}/evidence`,
    {
      token,
      body: { requirementCode, contentType: type, dataBase64: b64(bytes) },
    },
  );
}

async function reviewerDecides(
  caseId: string,
  decision: 'approve' | 'request_info' | 'reject',
  reason?: string,
  reviewer = 'synthetic-reviewer',
) {
  const token = await as(reviewer);
  const claim = await api(base, 'POST', `/v1/platform/verification/cases/${caseId}/claim`, { token });
  expect([204, 409]).toContain(claim.status);
  const result = await api(base, 'POST', `/v1/platform/verification/cases/${caseId}/decision`, {
    token,
    body: { decision, reason },
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}

type Overview = {
  business: { id: string; status: string };
  brands: { id: string; verification: { id: string } }[];
  shops: { id: string; lifecycle: string; verification: { id: string; status: string } }[];
  subscription: { status: string } | null;
};

async function overview(token: string, retailerId: string): Promise<Overview> {
  const result = await api<Overview>(base, 'GET', `/v1/retailers/${retailerId}/overview`, { token });
  expect(result.status).toBe(200);
  return result.body;
}

async function settleCallbacks() {
  await processWebhookEvents(deps);
  await dispatchOutbox(deps, sinks);
}

beforeAll(async () => {
  await resetTestDatabase(pool);
  gatewayDir = await mkdtemp(join(tmpdir(), 'tornaki-api-gw-'));
  const port = await freePort();
  apiProcess = startNode(API, {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'disabled',
    MFA_MODE: 'fake',
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    TRUST_PROXY_HOPS: '1',
    DATABASE_URL: testDatabaseUrl(),
    PAYMENT_GATEWAY_MODE: 'fake',
    LOCAL_GATEWAY_DIR: gatewayDir,
    PAYMENT_WEBHOOK_SECRET: SECRET,
    AUTO_RENEWAL: 'enabled',
    EVIDENCE_STORE_MODE: 'local',
    LOCAL_EVIDENCE_DIR: await mkdtemp(join(tmpdir(), 'tornaki-evidence-')),
    MALWARE_SCAN_MODE: 'fake',
  });
  base = `http://127.0.0.1:${port}`;
  await waitFor(async () => ((await fetch(`${base}/v1/health/ready`)).ok ? true : undefined), {
    what: `API ready. Output:\n${apiProcess.output()}`,
  });
  const clock = new SystemClock();
  deps = {
    db,
    clock,
    gateway: new FakePaymentGateway(gatewayDir, clock, 'test', SECRET),
    settings: { ...DEFAULT_SETTINGS, autoRenewalEnabled: true },
  };
  sinks = {
    email: new InMemoryMailbox(clock, 'test'),
    whatsapp: new FakeBillingNoticeSender(join(gatewayDir, 'notices'), 'test'),
    accounting: new FakeAccountingSink(join(gatewayDir, 'odoo'), 'test'),
    alerts: new LogAlertSink(),
  };
});

afterAll(async () => {
  await apiProcess?.stop();
  await db.destroy();
  await pool.end();
});

let retailerId = '';
let firstShop = '';
let brandId = '';

describe('first approval → payment → activation', () => {
  it('shows market eligibility before any document request', async () => {
    const lebanon = await api<{
      billingSupported: boolean;
      activationSupported: boolean;
      verificationPolicy: { legalStatus: string };
    }>(base, 'GET', '/v1/markets/LB');
    expect(lebanon.body).toMatchObject({
      billingSupported: true,
      activationSupported: true,
      verificationPolicy: { legalStatus: 'pending_legal_validation' },
    });
    const elsewhere = await api<{
      signupEnabled: boolean;
      billingSupported: boolean;
      verificationPolicy: unknown;
    }>(base, 'GET', '/v1/markets/FR');
    expect(elsewhere.body).toMatchObject({
      signupEnabled: true,
      billingSupported: false,
      verificationPolicy: null,
    });
    const catalog = await api<{ status: string; plans: { code: string; baseMonthlyMinor: number }[] }>(
      base,
      'GET',
      '/v1/catalog',
    );
    expect(catalog.body.status).toBe('provisional');
    expect(catalog.body.plans.map((plan) => plan.baseMonthlyMinor)).toEqual([1000, 2000, 3000]);
  });

  it('registers, verifies, starts billing at approval and activates only on a confirmed payment', async () => {
    const plain = await as('synthetic-applicant-1', false);
    const registered = await api<{ retailerId: string }>(base, 'POST', '/v1/retailers', {
      token: plain,
      body: {
        legalName: 'Synthetic Retail SAL',
        countryCode: 'LB',
        billingEmail: 'billing@retailer.example.invalid',
        taxRegistered: false,
      },
    });
    expect(registered.status).toBe(201);
    retailerId = registered.body.retailerId;
    // Owner writes need MFA.
    const noMfa = await api(base, 'POST', `/v1/retailers/${retailerId}/subscription/plan`, {
      token: plain,
      body: { plan: 'basic', term: 12, renewalMode: 'automatic' },
    });
    expect(code(noMfa)).toBe('mfa_required');
    const owner = await as('synthetic-applicant-1');
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${retailerId}/subscription/plan`, {
          token: owner,
          body: { plan: 'basic', term: 12, renewalMode: 'automatic' },
        })
      ).status,
    ).toBe(204);

    let view = await overview(owner, retailerId);
    for (const requirement of ['commercial_registration', 'authority_to_represent', 'representative_id']) {
      const uploaded = await upload(owner, retailerId, view.business.id, requirement);
      expect(uploaded.body.scanStatus).toBe('clean');
    }
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${retailerId}/cases/${view.business.id}/submit`, {
          token: owner,
        })
      ).status,
    ).toBe(200);

    const brand = await api<{ brandId: string; caseId: string }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/brands`,
      {
        token: owner,
        body: { name: 'Synthetic Bakery', thirdPartyBrand: false },
      },
    );
    brandId = brand.body.brandId;
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${retailerId}/cases/${brand.body.caseId}/submit`, {
          token: owner,
        })
      ).status,
    ).toBe(200);

    // Owner decision 40 (MI-05): the API's coordinate contract is unchanged. Missing, non-numeric
    // and out-of-range pins are refused before anything is written; only the owner with MFA writes.
    const shopBody = {
      brandId,
      name: 'Synthetic Bakery · Hamra',
      timeZone: 'Asia/Beirut',
      addressLine: '1 Synthetic Street',
      city: 'Beirut',
      countryCode: 'LB',
      latitude: 33.8938,
      longitude: 35.5018,
      floorUnit: 'Ground floor',
    };
    const shopsOf = async () =>
      Number(
        (await pool.query('SELECT count(*) AS n FROM shops WHERE retailer_id = $1', [retailerId])).rows[0].n,
      );
    const without = (key: string) =>
      Object.fromEntries(Object.entries(shopBody).filter(([name]) => name !== key));
    for (const body of [
      without('latitude'),
      without('longitude'),
      { ...shopBody, latitude: null },
      { ...shopBody, latitude: '' },
      { ...shopBody, latitude: '33.8938' },
      { ...shopBody, longitude: '1e1' },
      { ...shopBody, latitude: 90.000001 },
      { ...shopBody, latitude: -90.000001 },
      { ...shopBody, longitude: 180.000001 },
      { ...shopBody, longitude: -180.000001 },
      { ...shopBody, latitude: 3389 },
    ]) {
      const refused = await api(base, 'POST', `/v1/retailers/${retailerId}/shops`, { token: owner, body });
      expect(refused.status, JSON.stringify(body)).toBe(400);
      expect(code(refused)).toBe('invalid_request');
    }
    const withoutMfa = await api(base, 'POST', `/v1/retailers/${retailerId}/shops`, {
      token: plain,
      body: shopBody,
    });
    expect(code(withoutMfa)).toBe('mfa_required');
    const otherOwner = await api(base, 'POST', `/v1/retailers/${retailerId}/shops`, {
      token: await as('synthetic-owner-a'),
      body: shopBody,
    });
    expect(otherOwner.status).toBe(403);
    expect(await shopsOf()).toBe(0);

    const shop = await api<{ shopId: string; caseId: string }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/shops`,
      { token: owner, body: shopBody },
    );
    expect(shop.status, JSON.stringify(shop.body)).toBe(201);
    firstShop = shop.body.shopId;
    // Stored exactly, at the column's six decimal places.
    const pin = await pool.query(
      'SELECT latitude::text AS lat, longitude::text AS lng FROM shops WHERE id = $1',
      [firstShop],
    );
    expect(pin.rows[0]).toEqual({ lat: '33.893800', lng: '35.501800' });
    expect(await shopsOf()).toBe(1);
    // Owner decision 42: the POS parking setting is unknown until the owner, with MFA, confirms it.
    const parking = (token: string, body: unknown, target = firstShop) =>
      api(base, 'POST', `/v1/retailers/${retailerId}/shops/${target}/pos-parking`, { token, body });
    const setting = async () =>
      (await pool.query('SELECT pos_parking FROM shops WHERE id = $1', [firstShop])).rows[0].pos_parking;
    expect(await setting()).toBe('unknown');
    expect(code(await parking(plain, { posParking: 'supported' }))).toBe('mfa_required');
    expect((await parking(await as('synthetic-owner-a'), { posParking: 'supported' })).status).toBe(403);
    expect((await parking(await as('synthetic-manager-a'), { posParking: 'supported' })).status).toBe(403);
    expect((await parking(owner, { posParking: 'sometimes' })).status).toBe(400);
    // Another retailer's shop is not reachable through one's own retailer.
    expect(
      code(
        await parking(
          owner,
          { posParking: 'supported' },
          SYNTHETIC_TENANTS.retailerA.brands.cedarCup.shops.one.id,
        ),
      ),
    ).toBe('shop_not_found');
    expect(await setting()).toBe('unknown');
    expect((await parking(owner, { posParking: 'supported' })).body).toEqual({ posParking: 'supported' });
    expect((await parking(owner, { posParking: 'supported' })).status).toBe(200);
    expect(await setting()).toBe('supported');
    const changes = await pool.query(
      `SELECT details FROM audit_events WHERE action = 'shop.pos_parking_changed' AND shop_id = $1`,
      [firstShop],
    );
    expect(changes.rows).toEqual([{ details: { from: 'unknown', to: 'supported' } }]);
    expect(
      ((await overview(owner, retailerId)) as unknown as { shops: { posParking: string }[] }).shops[0]
        ?.posParking,
    ).toBe('supported');

    // A second shop needs a paid additional-shop slot first.
    const noSlot = await api(base, 'POST', `/v1/retailers/${retailerId}/shops`, {
      token: owner,
      body: {
        brandId,
        name: 'Second',
        timeZone: 'Asia/Beirut',
        addressLine: 'x',
        city: 'Beirut',
        countryCode: 'LB',
        latitude: 33.9,
        longitude: 35.5,
      },
    });
    expect(code(noSlot)).toBe('shop_slot_required');
    const missing = await api(base, 'POST', `/v1/retailers/${retailerId}/cases/${shop.body.caseId}/submit`, {
      token: owner,
    });
    expect(code(missing)).toBe('evidence_missing');
    await upload(owner, retailerId, shop.body.caseId, 'shop_link_document');
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${retailerId}/cases/${shop.body.caseId}/submit`, {
          token: owner,
        })
      ).status,
    ).toBe(200);

    view = await overview(owner, retailerId);
    await reviewerDecides(view.shops[0]?.verification.id as string, 'approve');
    // The shop waits for the business and brand decisions.
    expect((await overview(owner, retailerId)).shops[0]?.lifecycle).toBe('pending_verification');
    await reviewerDecides(view.brands[0]?.verification.id as string, 'approve');
    await reviewerDecides(view.business.id, 'approve');
    view = await overview(owner, retailerId);
    expect(view.shops[0]?.lifecycle).toBe('active');
    expect(view.subscription?.status).toBe('awaiting_initial_payment');
    // R5: approval makes the payment due; no term has started yet.
    expect((view as unknown as { checklist: { paid: boolean } }).checklist.paid).toBe(false);
    const due = await api<{ subscription: { termStartedAt: string | null; paidThrough: string | null } }>(
      base,
      'GET',
      `/v1/retailers/${retailerId}/subscription`,
      { token: owner },
    );
    expect(due.body.subscription).toMatchObject({ termStartedAt: null, paidThrough: null });

    const sub = await api<{ invoices: { id: string; kind: string; totalMinor: number; status: string }[] }>(
      base,
      'GET',
      `/v1/retailers/${retailerId}/subscription`,
      { token: owner },
    );
    const initial = sub.body.invoices.find((invoice) => invoice.kind === 'initial');
    expect(initial).toMatchObject({ totalMinor: 10_000, status: 'open' });

    // Pay through hosted checkout. A replay with the same Idempotency-Key returns the same attempt.
    const headers = idem();
    const start = await api<{ attemptId: string; redirectUrl: string }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/invoices/${initial?.id}/pay`,
      {
        token: owner,
        headers,
      },
    );
    const replay = await api<{ attemptId: string }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/invoices/${initial?.id}/pay`,
      {
        token: owner,
        headers,
      },
    );
    expect(replay.body.attemptId).toBe(start.body.attemptId);
    const page = await fetch(start.body.redirectUrl.replace('http://127.0.0.1:3000', base));
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Synthetic checkout');
    const reference = start.body.redirectUrl.split('/').at(-1) as string;
    await api(base, 'POST', `/v1/fake-gateway/checkout/${reference}/complete`, { body: { outcome: 'pay' } });
    // The callback is stored but not yet processed: nothing is activated by a redirect.
    expect((await overview(owner, retailerId)).subscription?.status).toBe('awaiting_initial_payment');
    await settleCallbacks();
    expect((await overview(owner, retailerId)).subscription?.status).toBe('active');
    const started = await db
      .selectFrom('subscriptions')
      .select(['term_started_at'])
      .where('retailer_id', '=', retailerId)
      .executeTakeFirstOrThrow();
    const captured = await db
      .selectFrom('payment_attempts')
      .select('captured_at')
      .where('id', '=', start.body.attemptId)
      .executeTakeFirstOrThrow();
    expect(started.term_started_at?.toISOString()).toBe(captured.captured_at?.toISOString());
  });

  it('accepts only signed callbacks and stores a redelivery once', async () => {
    const forged = await fetch(`${base}/v1/webhooks/fake`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fake-gateway-signature': 't=1,v1=00' },
      body: JSON.stringify({
        id: 'evt-forged',
        type: 'payment.succeeded',
        reference: 'fake_cs_00000000000000000000000000000000',
      }),
    });
    expect(forged.status).toBe(400);
    const attempt = await db
      .selectFrom('payment_attempts')
      .select('provider_reference')
      .where('retailer_id', '=', retailerId)
      .executeTakeFirstOrThrow();
    const event =
      deps.gateway instanceof FakePaymentGateway
        ? deps.gateway.signedEvent(attempt.provider_reference as string, 'payment.succeeded')
        : null;
    for (const expected of [false, true]) {
      const delivered = await fetch(`${base}/v1/webhooks/fake`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...event?.headers },
        body: event?.body,
      });
      expect(delivered.status).toBe(200);
      expect(((await delivered.json()) as { duplicate: boolean }).duplicate).toBe(expected);
    }
  });
});

describe('paid additional shop → resubmission → final rejection → refund', () => {
  it('requests more information, accepts a resubmission, rejects finally and refunds the add-on', async () => {
    const owner = await as('synthetic-applicant-1');
    const quote = await api<{ quoteId: string; totals: { totalMinor: number } }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/subscription/quotes`,
      {
        token: owner,
        body: { kind: 'addon', count: 1 },
      },
    );
    expect(quote.status).toBe(201);
    expect(quote.body.totals.totalMinor).toBeGreaterThan(4_990); // nearly a full $50 annual add-on
    const change = await api<{ invoiceId: string; redirectUrl: string }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/subscription/changes`,
      {
        token: owner,
        headers: idem(),
        body: { quoteId: quote.body.quoteId },
      },
    );
    expect(change.status, JSON.stringify(change.body)).toBe(201);
    const reference = change.body.redirectUrl.split('/').at(-1) as string;
    await api(base, 'POST', `/v1/fake-gateway/checkout/${reference}/complete`, { body: { outcome: 'pay' } });
    await settleCallbacks();

    const shop = await api<{ shopId: string; caseId: string }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/shops`,
      {
        token: owner,
        body: {
          brandId,
          name: 'Synthetic Bakery · Verdun',
          timeZone: 'Asia/Beirut',
          addressLine: '2 Synthetic Street',
          city: 'Beirut',
          countryCode: 'LB',
          latitude: 33.88,
          longitude: 35.48,
        },
      },
    );
    expect(shop.status).toBe(201);
    await upload(owner, retailerId, shop.body.caseId, 'shop_link_document');
    await api(base, 'POST', `/v1/retailers/${retailerId}/cases/${shop.body.caseId}/submit`, { token: owner });
    await reviewerDecides(
      shop.body.caseId,
      'request_info',
      'The document shows only the mall address. Add a storefront photo.',
    );
    let view = await overview(owner, retailerId);
    expect(view.shops.find((row) => row.id === shop.body.shopId)?.verification.status).toBe('info_requested');
    expect(
      (await upload(owner, retailerId, shop.body.caseId, 'storefront_photo', PNG, 'image/png')).body
        .scanStatus,
    ).toBe('clean');
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${retailerId}/cases/${shop.body.caseId}/submit`, {
          token: owner,
        })
      ).status,
    ).toBe(200);
    await reviewerDecides(shop.body.caseId, 'reject', 'The retailer could not show it operates this stand.');
    view = await overview(owner, retailerId);
    expect(view.shops.find((row) => row.id === shop.body.shopId)?.lifecycle).toBe('rejected');
    await settleCallbacks();
    const sub = await api<{
      refunds: {
        reason: string;
        status: string;
        amountMinor: number;
        reconciliation: { netMinor: number };
      }[];
    }>(base, 'GET', `/v1/retailers/${retailerId}/subscription`, { token: owner });
    const refund = sub.body.refunds.find((row) => row.reason === 'shop_rejected');
    expect(refund).toMatchObject({ status: 'succeeded', amountMinor: quote.body.totals.totalMinor });
    expect(refund?.reconciliation.netMinor).toBe(quote.body.totals.totalMinor);
  });
});

describe('server-side denial: cashiers and managers cannot publish programs or change plans', () => {
  it('denies cashier and manager, asks the owner for MFA, and blocks only on missing programs for an active owner', async () => {
    const program = '00000000-0000-4000-8000-00000000f00d';
    for (const persona of ['synthetic-cashier-a', 'synthetic-manager-a']) {
      const token = await as(persona);
      expect(
        (await api(base, 'POST', `/v1/retailers/${A.id}/programs/${program}/publish`, { token })).status,
      ).toBe(403);
      expect(
        (
          await api(base, 'POST', `/v1/retailers/${A.id}/subscription/quotes`, {
            token,
            body: { kind: 'addon' },
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await api(base, 'POST', `/v1/retailers/${A.id}/subscription/plan`, {
            token,
            body: { plan: 'platinum', term: 1, renewalMode: 'manual' },
          })
        ).status,
      ).toBe(403);
      expect((await api(base, 'GET', `/v1/retailers/${A.id}/subscription`, { token })).status).toBe(403);
    }
    expect(
      code(
        await api(base, 'POST', `/v1/retailers/${A.id}/programs/${program}/publish`, {
          token: await as('synthetic-owner-a', false),
        }),
      ),
    ).toBe('mfa_required');
    // Since phase 03 an unknown program is answered before any entitlement check (the stub of
    // phase 02 answered subscription_inactive first). Real publication refusals, including
    // subscription_frozen, are covered in programs.int.test.ts and programs-api.int.test.ts.
    expect(
      code(
        await api(base, 'POST', `/v1/retailers/${A.id}/programs/${program}/publish`, {
          token: await as('synthetic-owner-a'),
        }),
      ),
    ).toBe('program_not_found');
    expect(
      code(
        await api(base, 'POST', `/v1/retailers/${retailerId}/programs/${program}/publish`, {
          token: await as('synthetic-applicant-1'),
        }),
      ),
    ).toBe('program_not_found');
    // Spoofed role headers change nothing.
    const spoof = await api(base, 'POST', `/v1/retailers/${A.id}/subscription/quotes`, {
      token: await as('synthetic-cashier-a'),
      headers: { 'x-tornaki-role': 'owner', 'x-mfa-verified': 'true' },
      body: { kind: 'addon' },
    });
    expect(spoof.status).toBe(403);
  });

  it('keeps tenants apart', async () => {
    const ownerB = await as('synthetic-owner-b');
    expect((await api(base, 'GET', `/v1/retailers/${retailerId}/overview`, { token: ownerB })).status).toBe(
      403,
    );
    expect(
      (await api(base, 'GET', `/v1/retailers/${retailerId}/subscription`, { token: ownerB })).status,
    ).toBe(403);
    expect(
      (await api(base, 'POST', `/v1/retailers/${retailerId}/subscription/cancel`, { token: ownerB })).status,
    ).toBe(403);
    const invoice = await db
      .selectFrom('invoices')
      .select('id')
      .where('retailer_id', '=', retailerId)
      .executeTakeFirstOrThrow();
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${B.id}/invoices/${invoice.id}/pay`, {
          token: ownerB,
          headers: idem(),
        })
      ).status,
    ).toBe(404);
  });
});

describe('verification evidence authorization', () => {
  it('serves evidence only to the assigned reviewer of that case, audits every access, and rejects unsafe uploads', async () => {
    const owner = await as('synthetic-applicant-2');
    const created = await api<{ retailerId: string }>(base, 'POST', '/v1/retailers', {
      token: owner,
      body: {
        legalName: 'Synthetic Second SARL',
        countryCode: 'LB',
        billingEmail: 'second@retailer.example.invalid',
      },
    });
    const second = created.body.retailerId;
    const view = await overview(owner, second);
    // Type confusion, oversize and infected files never become usable evidence.
    expect(
      code(await upload(owner, second, view.business.id, 'commercial_registration', PNG, 'application/pdf')),
    ).toBe('evidence_type_mismatch');
    const infected = await upload(
      owner,
      second,
      view.business.id,
      'commercial_registration',
      Buffer.concat([PDF, Buffer.from(EICAR_TEST_STRING)]),
    );
    expect(infected.body.scanStatus).toBe('rejected');
    const big = await upload(
      owner,
      second,
      view.business.id,
      'commercial_registration',
      Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]),
    );
    expect(big.status).toBe(413);
    for (const requirement of ['commercial_registration', 'authority_to_represent', 'representative_id'])
      await upload(owner, second, view.business.id, requirement);
    await api(base, 'POST', `/v1/retailers/${second}/cases/${view.business.id}/submit`, { token: owner });

    const reviewer = await as('synthetic-reviewer');
    expect(
      (
        await api(base, 'POST', `/v1/platform/verification/cases/${view.business.id}/claim`, {
          token: reviewer,
        })
      ).status,
    ).toBe(204);
    const detail = await api<{ evidence: { id: string; requirementCode: string }[] }>(
      base,
      'GET',
      `/v1/platform/verification/cases/${view.business.id}`,
      {
        token: reviewer,
      },
    );
    expect(detail.body.evidence.map((item) => item.requirementCode).sort()).toEqual([
      'authority_to_represent',
      'commercial_registration',
      'representative_id',
    ]);
    const evidenceId = detail.body.evidence[0]?.id as string;
    const url = `/v1/platform/verification/cases/${view.business.id}/evidence/${evidenceId}`;
    // The console names its reviewer (SEC-01): under any other account nothing is looked for or served.
    const accountOf = (persona: string) => sessions.get(`${persona}:true`)?.user.id as string;
    await as('synthetic-reviewer-2');
    const mismatched = await fetch(`${base}${url}`, {
      headers: {
        authorization: `Bearer ${reviewer}`,
        'x-tornaki-account': accountOf('synthetic-reviewer-2'),
      },
    });
    expect(mismatched.status).toBe(403);
    expect(((await mismatched.json()) as { code: string }).code).toBe('account_changed');
    const ok = await fetch(`${base}${url}`, {
      headers: { authorization: `Bearer ${reviewer}`, 'x-tornaki-account': accountOf('synthetic-reviewer') },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-disposition')).toContain('attachment');
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await ok.arrayBuffer()).equals(PDF)).toBe(true);

    // Everyone else is refused: another reviewer, staff without the capability, the owner, and a
    // cross-case URL that pairs this evidence with another case.
    for (const persona of [
      'synthetic-reviewer-2',
      'synthetic-moderator',
      'synthetic-finance-operator',
      'synthetic-applicant-2',
      'synthetic-owner-a',
    ]) {
      expect((await api(base, 'GET', url, { token: await as(persona) })).status).toBe(403);
    }
    const otherCase = (await overview(await as('synthetic-applicant-1'), retailerId)).business.id;
    expect(
      (
        await api(base, 'GET', `/v1/platform/verification/cases/${otherCase}/evidence/${evidenceId}`, {
          token: reviewer,
        })
      ).status,
    ).toBe(403);
    expect(code(await api(base, 'GET', url, { token: await as('synthetic-reviewer', false) }))).toBe(
      'mfa_required',
    );
    // The second reviewer cannot take or decide a claimed case.
    expect(
      (
        await api(base, 'POST', `/v1/platform/verification/cases/${view.business.id}/claim`, {
          token: await as('synthetic-reviewer-2'),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await api(base, 'POST', `/v1/platform/verification/cases/${view.business.id}/decision`, {
          token: await as('synthetic-reviewer-2'),
          body: { decision: 'approve' },
        })
      ).status,
    ).toBe(409);
    const { rows } = await pool.query<{ action: string; n: number }>(
      `SELECT action, count(*)::int AS n FROM audit_events
       WHERE action IN ('evidence.accessed', 'evidence.access_denied', 'platform.access_denied') GROUP BY action`,
    );
    const counts = Object.fromEntries(rows.map((row) => [row.action, row.n]));
    expect(counts['evidence.accessed']).toBe(1);
    // Reviewers refused at the case (unassigned, cross-case) ...
    expect(counts['evidence.access_denied']).toBe(2);
    // ... and everyone without the evidence capability refused before any lookup.
    expect(counts['platform.access_denied']).toBeGreaterThanOrEqual(4);
    const accessed = await pool.query("SELECT details FROM audit_events WHERE action = 'evidence.accessed'");
    expect(JSON.stringify(accessed.rows)).not.toContain('PDF');
  });

  it('refuses a reviewer who holds a role at the retailer (conflict of interest), and keeps retailer roles out of the console', async () => {
    const reviewer = await as('synthetic-reviewer-2');
    const own = await api<{ retailerId: string }>(base, 'POST', '/v1/retailers', {
      token: reviewer,
      body: {
        legalName: 'Reviewer Own Shop SAL',
        countryCode: 'LB',
        billingEmail: 'own@retailer.example.invalid',
      },
    });
    const view = await overview(reviewer, own.body.retailerId);
    for (const requirement of ['commercial_registration', 'authority_to_represent', 'representative_id'])
      await upload(reviewer, own.body.retailerId, view.business.id, requirement);
    await api(base, 'POST', `/v1/retailers/${own.body.retailerId}/cases/${view.business.id}/submit`, {
      token: reviewer,
    });
    expect(
      code(
        await api(base, 'POST', `/v1/platform/verification/cases/${view.business.id}/claim`, {
          token: reviewer,
        }),
      ),
    ).toBe('conflict_of_interest');
    for (const persona of ['synthetic-owner-a', 'synthetic-manager-a', 'synthetic-cashier-a']) {
      expect(
        (await api(base, 'GET', '/v1/platform/verification/cases', { token: await as(persona) })).status,
      ).toBe(403);
      expect((await api(base, 'GET', '/v1/platform/finance', { token: await as(persona) })).status).toBe(403);
    }
  });
});

describe('platform staff and dual control', () => {
  it('lets only an administrator grant roles, never to themselves, and never both finance roles to one person', async () => {
    const admin = await as('synthetic-platform-admin');
    const operator = '00000000-0000-4000-8000-0000000d000c';
    expect(
      code(
        await api(base, 'POST', '/v1/platform/staff', {
          token: admin,
          body: { userId: operator, role: 'finance_approver' },
        }),
      ),
    ).toBe('dual_control_conflict');
    expect(
      code(
        await api(base, 'POST', '/v1/platform/staff', {
          token: admin,
          body: { userId: '00000000-0000-4000-8000-0000000d000e', role: 'finance_operator' },
        }),
      ),
    ).toBe('self_grant_forbidden');
    expect(
      (
        await api(base, 'POST', '/v1/platform/staff', {
          token: await as('synthetic-finance-approver'),
          body: { userId: operator, role: 'moderator' },
        })
      ).status,
    ).toBe(403);
    const finance = await api(base, 'GET', '/v1/platform/finance', {
      token: await as('synthetic-finance-operator'),
    });
    expect(finance.status).toBe(200);
    // Revoking a staff role takes effect on the next request of every session.
    const moderator = await as('synthetic-moderator');
    expect((await api(base, 'GET', '/v1/platform/moderation/shops', { token: moderator })).status).toBe(200);
    const staff = await api<{ staff: { id: string; role: string }[] }>(base, 'GET', '/v1/platform/staff', {
      token: admin,
    });
    const row = staff.body.staff.find((entry) => entry.role === 'moderator');
    const revoked = await api(base, 'POST', `/v1/platform/staff/${row?.id}/revoke`, {
      token: admin,
      body: { reason: 'Synthetic offboarding' },
    });
    expect(revoked.status).toBe(204);
    expect((await api(base, 'GET', '/v1/platform/moderation/shops', { token: moderator })).status).toBe(403);
    const audit = await pool.query(
      "SELECT count(*)::int AS n FROM audit_events WHERE action = 'platform_staff.revoked'",
    );
    expect(audit.rows[0].n).toBe(1);
  });
});

describe('finance dual control over the API (finding 4) and the extension choice (R9)', () => {
  it('needs a named proposer for a system-suggested refund, then a different approver', async () => {
    const attempt = await db
      .selectFrom('payment_attempts')
      .select(['id', 'invoice_id'])
      .where('retailer_id', '=', retailerId)
      .where('status', '=', 'succeeded')
      .executeTakeFirstOrThrow();
    const suggested = await db
      .insertInto('refunds')
      .values({
        retailer_id: retailerId,
        invoice_id: attempt.invoice_id,
        attempt_id: attempt.id,
        reason: 'adjustment',
        destination: 'original_method',
        amount_minor: 100,
        currency: 'USD',
        status: 'suggested',
        approval_basis: 'dual_control',
        root_kind: 'cash',
        source_key: 'synthetic:api-suggested',
        created_at: new Date(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const operator = await as('synthetic-finance-operator');
    const approver = await as('synthetic-finance-approver');
    const path = (step: string) => `/v1/platform/finance/refunds/${suggested.id}/${step}`;
    const queue = await api<{ refunds: { id: string; status: string }[] }>(
      base,
      'GET',
      '/v1/platform/finance',
      {
        token: operator,
      },
    );
    expect(queue.body.refunds.find((row) => row.id === suggested.id)?.status).toBe('suggested');
    expect(code(await api(base, 'POST', path('approve'), { token: approver, body: { approve: true } }))).toBe(
      'proposal_required',
    );
    // Retailer roles and the approver cannot propose.
    expect(
      (await api(base, 'POST', path('propose'), { token: await as('synthetic-owner-a'), body: {} })).status,
    ).toBe(403);
    expect((await api(base, 'POST', path('propose'), { token: approver, body: {} })).status).toBe(403);
    expect(
      (await api(base, 'POST', path('propose'), { token: operator, body: { note: 'Checked' } })).status,
    ).toBe(204);
    expect(
      (await api(base, 'POST', path('approve'), { token: operator, body: { approve: true } })).status,
    ).toBe(403);
    expect(
      (await api(base, 'POST', path('approve'), { token: approver, body: { approve: true } })).status,
    ).toBe(204);
    const row = await db
      .selectFrom('refunds')
      .selectAll()
      .where('id', '=', suggested.id)
      .executeTakeFirstOrThrow();
    expect(row.proposed_by).toBe('00000000-0000-4000-8000-0000000d000c');
    expect(row.approved_by).toBe('00000000-0000-4000-8000-0000000d000d');
  });

  it('asks for the removal choice with its facts before extending, and never decides it silently', async () => {
    const owner = await as('synthetic-applicant-1');
    const quote = await api<{ quoteId: string }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/subscription/quotes`,
      {
        token: owner,
        body: { kind: 'addon', count: 1 },
      },
    );
    const change = await api<{ redirectUrl: string }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/subscription/changes`,
      {
        token: owner,
        headers: idem(),
        body: { quoteId: quote.body.quoteId },
      },
    );
    const reference = change.body.redirectUrl.split('/').at(-1) as string;
    await api(base, 'POST', `/v1/fake-gateway/checkout/${reference}/complete`, { body: { outcome: 'pay' } });
    await settleCallbacks();
    const addon = await db
      .selectFrom('subscription_slots')
      .select('id')
      .where('retailer_id', '=', retailerId)
      .where('kind', '=', 'addon')
      .where('status', '=', 'active')
      .executeTakeFirstOrThrow();
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${retailerId}/subscription/slots/${addon.id}/remove`, {
          token: owner,
        })
      ).status,
    ).toBe(204);
    const asked = await api<{ code: string; details: { scheduledRemovals: { slotId: string }[] } }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/subscription/quotes`,
      { token: owner, body: { kind: 'extension', term: 3 } },
    );
    expect(asked.status).toBe(409);
    expect(asked.body.code).toBe('removal_choice_required');
    expect(asked.body.details.scheduledRemovals.map((row) => row.slotId)).toEqual([addon.id]);
    const confirmed = await api<{ coveredSlotIds: string[]; removalChoice: string }>(
      base,
      'POST',
      `/v1/retailers/${retailerId}/subscription/quotes`,
      { token: owner, body: { kind: 'extension', term: 3, keepScheduledRemovals: false } },
    );
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.removalChoice).toBe('confirm');
    expect(confirmed.body.coveredSlotIds).not.toContain(addon.id);
  });
});

describe('shop-manager cashier revocation (owner decision 7, revision R4)', () => {
  it('revokes a cashier at the manager’s own shop with a reason and audit; other assignments stay active', async () => {
    const manager = await as('synthetic-manager-a');
    const cashier = await as('synthetic-cashier-a');
    expect(
      (await api(base, 'POST', `/v1/shops/${CEDAR1}/shift`, { token: cashier, headers: operationKey() }))
        .status,
    ).toBe(200);
    expect(
      (
        await api(base, 'POST', `/v1/shops/${CEDAR1}/assignments/${ASSIGN.cashierCedar1}/revoke`, {
          token: manager,
          body: {},
        })
      ).status,
    ).toBe(400);
    const revoked = await api(
      base,
      'POST',
      `/v1/shops/${CEDAR1}/assignments/${ASSIGN.cashierCedar1}/revoke`,
      {
        token: manager,
        body: { reason: 'Synthetic offboarding by the shop manager' },
      },
    );
    expect(revoked.status).toBe(200);
    // Every device of the cashier loses the shop at the next protected request.
    expect(
      (await api(base, 'POST', `/v1/shops/${CEDAR1}/shift`, { token: cashier, headers: operationKey() }))
        .status,
    ).toBe(403);
    expect(
      (await api(base, 'POST', `/v1/shops/${CEDAR2}/shift`, { token: cashier, headers: operationKey() }))
        .status,
    ).toBe(200);
    const audit = await pool.query(
      "SELECT actor_user_id, details FROM audit_events WHERE action = 'assignment.revoked' ORDER BY id DESC LIMIT 1",
    );
    expect(audit.rows[0]?.details).toMatchObject({
      assignmentId: ASSIGN.cashierCedar1,
      role: 'cashier',
      actorRole: 'manager',
    });
    // History stays: the assignment row is kept with its reason.
    const row = await pool.query(
      'SELECT status, revoke_reason, user_id FROM role_assignments WHERE id = $1',
      [ASSIGN.cashierCedar1],
    );
    expect(row.rows[0]).toMatchObject({
      status: 'revoked',
      revoke_reason: 'Synthetic offboarding by the shop manager',
    });
  });

  it('denies other shops, other retailers, managers, owners and cashiers', async () => {
    const manager = await as('synthetic-manager-a');
    const reason = { reason: 'Synthetic attempt' };
    // Another shop of the same retailer, where the manager has no assignment.
    expect(
      (
        await api(base, 'POST', `/v1/shops/${CEDAR2}/assignments/${ASSIGN.cashierCedar2}/revoke`, {
          token: manager,
          body: reason,
        })
      ).status,
    ).toBe(403);
    // Another retailer, through the manager's own shop or the foreign shop.
    expect(
      (
        await api(base, 'POST', `/v1/shops/${CEDAR1}/assignments/${ASSIGN.cashierHarbor}/revoke`, {
          token: manager,
          body: reason,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await api(base, 'POST', `/v1/shops/${HARBOR1}/assignments/${ASSIGN.cashierHarbor}/revoke`, {
          token: manager,
          body: reason,
        })
      ).status,
    ).toBe(403);
    // Another manager (the manager's own assignment) and the owner.
    expect(
      code(
        await api(base, 'POST', `/v1/shops/${CEDAR1}/assignments/${ASSIGN.managerA}/revoke`, {
          token: manager,
          body: reason,
        }),
      ),
    ).toBe('revocation_not_permitted');
    expect(
      (
        await api(base, 'POST', `/v1/shops/${CEDAR1}/assignments/${ASSIGN.ownerA}/revoke`, {
          token: manager,
          body: reason,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${A.id}/assignments/${ASSIGN.cashierCedar2}/revoke`, {
          token: manager,
          body: reason,
        })
      ).status,
    ).toBe(403);
    // Cashiers cannot revoke at all.
    expect(
      (
        await api(base, 'POST', `/v1/shops/${CEDAR2}/assignments/${ASSIGN.cashierCedar2}/revoke`, {
          token: await as('synthetic-cashier-a'),
          body: reason,
        })
      ).status,
    ).toBe(403);
    expect(
      (await pool.query('SELECT status FROM role_assignments WHERE id = $1', [ASSIGN.managerA])).rows[0]
        ?.status,
    ).toBe('active');
  });

  it('does not let a write that waits on the assignment outrun a committed revocation', async () => {
    const cashier = await as('synthetic-cashier-b');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "UPDATE role_assignments SET status = 'revoked', revoked_at = now(), revoke_reason = 'Synthetic race' WHERE id = $1",
        [ASSIGN.cashierHarbor],
      );
      const pending = api(base, 'POST', `/v1/shops/${HARBOR1}/shift`, {
        token: cashier,
        headers: operationKey(),
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      await client.query('COMMIT');
      expect((await pending).status).toBe(403);
    } finally {
      client.release();
    }
  });
});

describe('staff invitations', () => {
  it('lets a manager invite a cashier to their own shop only; the invitee gains exactly that assignment', async () => {
    const manager = await as('synthetic-manager-a');
    expect(
      (
        await api(base, 'POST', `/v1/shops/${CEDAR1}/invitations`, {
          token: manager,
          body: { role: 'manager' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(base, 'POST', `/v1/shops/${CEDAR2}/invitations`, {
          token: manager,
          body: { role: 'cashier' },
        })
      ).status,
    ).toBe(403);
    const invite = await api<{ token: string }>(base, 'POST', `/v1/shops/${CEDAR1}/invitations`, {
      token: manager,
      body: { role: 'cashier' },
    });
    expect(invite.status).toBe(201);
    const newcomer = await as('synthetic-newcomer-1', false);
    const accepted = await api<{ shopId: string; role: string }>(base, 'POST', '/v1/invitations/accept', {
      token: newcomer,
      body: { token: invite.body.token },
    });
    expect(accepted.body).toMatchObject({ shopId: CEDAR1, role: 'cashier' });
    expect(
      (await api(base, 'POST', `/v1/shops/${CEDAR1}/shift`, { token: newcomer, headers: operationKey() }))
        .status,
    ).toBe(200);
    const context = await api<{ operationalStatus: string }>(
      base,
      'GET',
      `/v1/shops/${CEDAR1}/staff-context`,
      { token: newcomer },
    );
    expect(context.body.operationalStatus).toBe('inactive'); // Retailer A has no subscription
    // Used once.
    expect(
      code(
        await api(base, 'POST', '/v1/invitations/accept', {
          token: await as('synthetic-spare-apple', false),
          body: { token: invite.body.token },
        }),
      ),
    ).toBe('invitation_used');
  });

  it('lets only the named user accept an invitation by user ID', async () => {
    const owner = await as('synthetic-applicant-1');
    const named = '00000000-0000-4000-8000-0000000d0006'; // synthetic-customer-1
    const invite = await api<{ token: string }>(base, 'POST', `/v1/shops/${firstShop}/invitations`, {
      token: owner,
      body: { role: 'cashier', inviteeUserId: named },
    });
    expect(invite.status).toBe(201);
    expect(
      (
        await api(base, 'POST', '/v1/invitations/accept', {
          token: await as('synthetic-customer-2', false),
          body: { token: invite.body.token },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await api(base, 'POST', '/v1/invitations/accept', {
          token: await as('synthetic-customer-1', false),
          body: { token: invite.body.token },
        })
      ).status,
    ).toBe(200);
    const context = await api<{ operationalStatus: string }>(
      base,
      'GET',
      `/v1/shops/${firstShop}/staff-context`,
      { token: await as('synthetic-customer-1', false) },
    );
    expect(context.body.operationalStatus).toBe('active');
  });
});
