import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  FakePaymentGateway,
  commitQuote,
  createQuote,
  payInvoice,
  processWebhookEvents,
  receiveWebhook,
  selectPlan,
  startFirstTerm,
  type BillingDeps,
} from '@tornaki/billing';
import { createDb, SYNTHETIC_PERSONAS, SYNTHETIC_TENANTS } from '@tornaki/db';
import { addLocalDays, localDateOf } from '@tornaki/domain';
import { SystemClock } from '@tornaki/platform';
import {
  api,
  freePort,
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
 * Phase 03 through the API's normal entry points: the built API, real PostgreSQL, the fake
 * identity provider and MFA, and the local mailbox for the contact-email code. Clock-driven rules
 * (local cutoff, grace, expiry) are in programs.int.test.ts with a fake clock.
 */
const API = 'apps/api/dist/main.js';
const WEB_ORIGIN = 'http://localhost:4173';
const SECRET = 'synthetic-test-only-webhook-secret-p03h';
const BEIRUT = 'Asia/Beirut';
const pool = testPool();
const db = createDb(testPool(4));
const A = SYNTHETIC_TENANTS.retailerA;
const B = SYNTHETIC_TENANTS.retailerB;
const CEDAR = A.brands.cedarCup.id;
const CEDAR1 = A.brands.cedarCup.shops.one.id;
const CEDAR2 = A.brands.cedarCup.shops.two.id;
const OLIVE1 = A.brands.oliveCrumb.shops.one.id;
const OWNER_A = SYNTHETIC_PERSONAS['synthetic-owner-a'].userId;
const REVIEWER = SYNTHETIC_PERSONAS['synthetic-reviewer'].userId;

let apiProcess: RunningProcess;
let base: string;
let mailboxDir: string;
let deps: BillingDeps;
let gateway: FakePaymentGateway;
const today = localDateOf(new Date(), BEIRUT);

const tokens = new Map<string, string>();
const code = (result: ApiResult) => (result.body as { code?: string }).code;
const detailsOf = (result: ApiResult) => (result.body as { details?: Record<string, unknown> }).details;

async function as(persona: string, mfa = true): Promise<string> {
  const key = `${persona}:${mfa}`;
  const cached = tokens.get(key);
  if (cached) return cached;
  const signIn = await api<{ accessToken: string }>(base, 'POST', '/v1/auth/sessions', {
    body: { credential: ['fake', persona].join('-'), client: 'mobile' },
  });
  expect(signIn.status, JSON.stringify(signIn.body)).toBe(201);
  if (mfa) {
    const verified = await api(base, 'POST', '/v1/auth/mfa/verify', {
      token: signIn.body.accessToken,
      body: { code: '000000' },
    });
    expect(verified.status).toBe(200);
  }
  tokens.set(key, signIn.body.accessToken);
  return signIn.body.accessToken;
}

async function payByCard(invoiceId: string) {
  const start = await payInvoice(deps, { actorUserId: OWNER_A, retailerId: A.id, invoiceId });
  if (start.status === 'succeeded') return;
  const { provider_reference: reference } = await db
    .selectFrom('payment_attempts')
    .select('provider_reference')
    .where('id', '=', start.attemptId)
    .executeTakeFirstOrThrow();
  gateway.completeCheckout(reference as string, 'pay');
  const event = gateway.signedEvent(reference as string, 'payment.succeeded');
  await receiveWebhook(deps, Buffer.from(event.body), event.headers);
  await processWebhookEvents(deps);
}

/** Retailer A on a paid annual Basic plan with three paid shops, business and brands verified. */
async function paidRetailerA() {
  await db
    .updateTable('retailers')
    .set({ country_code: 'LB', billing_email: 'owner-a@example.invalid', registered_at: new Date() })
    .where('id', '=', A.id)
    .execute();
  await selectPlan(deps, {
    actorUserId: OWNER_A,
    retailerId: A.id,
    plan: 'basic',
    term: 12,
    renewalMode: 'manual',
  });
  await payByCard((await db.transaction().execute((trx) => startFirstTerm(trx, deps, A.id))) as string);
  const quote = await createQuote(deps, { actorUserId: OWNER_A, retailerId: A.id, kind: 'addon', count: 2 });
  await payByCard(
    (await commitQuote(deps, { actorUserId: OWNER_A, retailerId: A.id, quoteId: quote.quoteId })).invoiceId,
  );
  const slots = await db
    .selectFrom('subscription_slots')
    .select('id')
    .where('retailer_id', '=', A.id)
    .orderBy('kind', 'desc')
    .orderBy('created_at')
    .execute();
  for (const [index, shopId] of [CEDAR1, CEDAR2, OLIVE1].entries()) {
    await db
      .updateTable('subscription_slots')
      .set({ shop_id: shopId })
      .where('id', '=', slots[index]?.id as string)
      .execute();
  }
  for (const [subject, brandId] of [
    ['business', null],
    ['brand', CEDAR],
  ] as const) {
    await db
      .insertInto('verification_cases')
      .values({
        retailer_id: A.id,
        subject_kind: subject,
        brand_id: brandId,
        policy: 'LB-v1',
        status: 'approved',
        created_at: new Date(),
        decided_at: new Date(),
        decided_by: REVIEWER,
      })
      .execute();
  }
  await db
    .insertInto('verified_phones')
    .values({
      user_id: OWNER_A,
      e164: '+12025550111',
      verified_via: 'whatsapp_code',
      verified_at: new Date(),
    })
    .execute();
}

const draft = (overrides: Record<string, unknown> = {}) => ({
  brandId: CEDAR,
  shopIds: [CEDAR1, CEDAR2],
  name: 'Cedar stamps',
  description: 'Ten coffees, the next one on us.',
  emblem: 'cup',
  earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
  reward: { kind: 'item', description: 'Free coffee' },
  sharing: 'sharing',
  returnPolicy: 'honor_until_deadline',
  schedule: { timeZone: BEIRUT, startDate: today, endDate: addLocalDays(today, 30), endCutoff: '22:00' },
  ...overrides,
});

beforeAll(async () => {
  await resetTestDatabase(pool);
  const gatewayDir = await mkdtemp(join(tmpdir(), 'tornaki-p03-api-gw-'));
  mailboxDir = await mkdtemp(join(tmpdir(), 'tornaki-p03-mailbox-'));
  const port = await freePort();
  apiProcess = startNode(API, {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'disabled',
    MFA_MODE: 'fake',
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    CORS_ORIGINS: WEB_ORIGIN,
    TRUST_PROXY_HOPS: '1',
    DATABASE_URL: testDatabaseUrl(),
    PAYMENT_GATEWAY_MODE: 'fake',
    LOCAL_GATEWAY_DIR: gatewayDir,
    PAYMENT_WEBHOOK_SECRET: SECRET,
    EMAIL_MODE: 'local',
    LOCAL_MAILBOX_DIR: mailboxDir,
  });
  base = `http://127.0.0.1:${port}`;
  await waitFor(async () => ((await fetch(`${base}/v1/health/ready`)).ok ? true : undefined), {
    what: `API ready. Output:\n${apiProcess.output()}`,
  });
  const clock = new SystemClock();
  gateway = new FakePaymentGateway(gatewayDir, clock, 'test', SECRET);
  deps = { db, clock, gateway, settings: DEFAULT_SETTINGS };
  await paidRetailerA();
});

afterAll(async () => {
  await apiProcess?.stop();
  await db.destroy();
  await pool.end();
});

async function latestCode(): Promise<string> {
  const files = (await readdir(mailboxDir)).sort();
  const message = JSON.parse(await readFile(join(mailboxDir, files.at(-1) as string), 'utf8')) as {
    text: string;
  };
  return /\b(\d{6})\b/.exec(message.text)?.[1] as string;
}

describe('phase 03 through the API', () => {
  let programId: string;

  it('verifies the contact email by code, then the owner creates, publishes, corrects and extends', async () => {
    const owner = await as('synthetic-owner-a');
    const builder = await api<{
      contact: { emailVerified: boolean; mobileVerified: boolean };
      mechanics: string[];
      brands: { id: string }[];
    }>(base, 'GET', `/v1/retailers/${A.id}/program-builder`, { token: owner });
    expect(builder.status).toBe(200);
    expect(builder.body.contact).toMatchObject({ emailVerified: false, mobileVerified: true });
    // Every plan offers the three Basic templates (item stamp card, visit card, spend target).
    expect(builder.body.mechanics).toEqual(['stamps', 'visits', 'points']);

    const created = await api<{ program: { id: string; status: string } }>(
      base,
      'POST',
      `/v1/retailers/${A.id}/programs`,
      {
        token: owner,
        body: draft(),
      },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    programId = created.body.program.id;

    // Publication waits for the contact email.
    const blocked = await api(base, 'POST', `/v1/retailers/${A.id}/programs/${programId}/publish`, {
      token: owner,
    });
    expect(blocked.status).toBe(409);
    expect(code(blocked)).toBe('contact_verification_required');
    expect(detailsOf(blocked)).toEqual({ emailVerified: false, mobileVerified: true });

    const challenge = await api<{ sentTo: string }>(
      base,
      'POST',
      `/v1/retailers/${A.id}/contact-email/challenges`,
      { token: owner },
    );
    expect(challenge.status).toBe(201);
    expect(challenge.body.sentTo).toBe('o***@example.invalid');
    const verified = await api(base, 'POST', `/v1/retailers/${A.id}/contact-email/verify`, {
      token: owner,
      body: { code: await latestCode() },
    });
    expect(verified.status).toBe(200);
    const stored = await db.selectFrom('contact_email_challenges').select('code_digest').execute();
    expect(stored.every((row) => /^[0-9a-f]{64}$/.test(row.code_digest))).toBe(true);

    const published = await api<{ program: { status: string; currentVersion: number } }>(
      base,
      'POST',
      `/v1/retailers/${A.id}/programs/${programId}/publish`,
      { token: owner },
    );
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect(published.body.program).toMatchObject({ status: 'published', currentVersion: 1 });

    const corrected = await api<{ program: { terms: { name: string } } }>(
      base,
      'POST',
      `/v1/retailers/${A.id}/programs/${programId}/corrections`,
      { token: owner, body: { name: 'Cedar stamp card', reason: 'Clearer name' } },
    );
    expect(corrected.status).toBe(200);
    expect(corrected.body.program.terms.name).toBe('Cedar stamp card');

    const newEnd = addLocalDays(today, 60);
    const preview = await api<{ previousEndDate: string; newEndDate: string; outcome: string }>(
      base,
      'POST',
      `/v1/retailers/${A.id}/programs/${programId}/extension-preview`,
      { token: owner, body: { endDate: newEnd } },
    );
    expect(preview.body).toMatchObject({
      previousEndDate: addLocalDays(today, 30),
      newEndDate: newEnd,
      outcome: 'extend',
    });
    const extended = await api<{ extended: boolean; program: { currentVersion: number } }>(
      base,
      'POST',
      `/v1/retailers/${A.id}/programs/${programId}/extend`,
      { token: owner, body: { endDate: newEnd } },
    );
    expect(extended.body).toMatchObject({ extended: true, program: { currentVersion: 3 } });
    const shorter = await api(base, 'POST', `/v1/retailers/${A.id}/programs/${programId}/extend`, {
      token: owner,
      body: { endDate: addLocalDays(today, 45) },
    });
    expect([shorter.status, code(shorter)]).toEqual([422, 'shortening_not_allowed']);
    const beyond = await api(base, 'POST', `/v1/retailers/${A.id}/programs/${programId}/extend`, {
      token: owner,
      body: { endDate: addLocalDays(today, 500) },
    });
    expect([beyond.status, code(beyond)]).toEqual([409, 'beyond_paid_coverage']);
    expect(detailsOf(beyond)?.maxEndDate).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
  });

  it('refuses cross-brand shops with details, malformed bodies, and other retailers', async () => {
    const owner = await as('synthetic-owner-a');
    const crossBrand = await api(base, 'POST', `/v1/retailers/${A.id}/programs`, {
      token: owner,
      body: draft({ shopIds: [CEDAR1, OLIVE1] }),
    });
    expect([crossBrand.status, code(crossBrand), detailsOf(crossBrand)]).toEqual([
      422,
      'cross_brand_shops',
      { shopIds: [OLIVE1] },
    ]);
    const malformed = await api(base, 'POST', `/v1/retailers/${A.id}/programs`, {
      token: owner,
      body: draft({
        earning: { mechanic: 'stamps', threshold: 2.5, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
      }),
    });
    expect([malformed.status, code(malformed)]).toEqual([400, 'invalid_request']);
    const ownerB = await as('synthetic-owner-b');
    expect((await api(base, 'GET', `/v1/retailers/${A.id}/programs`, { token: ownerB })).status).toBe(403);
    expect(
      (await api(base, 'GET', `/v1/retailers/${A.id}/programs/${programId}`, { token: ownerB })).status,
    ).toBe(403);
    // The same 403 whether another retailer's program exists or not (no existence oracle).
    const missing = '00000000-0000-4000-8000-00000000f00d';
    for (const id of [programId, missing]) {
      const update = await api(base, 'PUT', `/v1/retailers/${A.id}/programs/${id}`, {
        token: ownerB,
        body: { ...draft(), draftRevision: 1 },
      });
      expect([update.status, code(update)]).toEqual([403, 'forbidden']);
    }
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${A.id}/programs/${programId}/extend`, {
          token: ownerB,
          body: { endDate: today },
        })
      ).status,
    ).toBe(403);
  });

  it('lets a manager draft at their own shop only, never publish; cashiers cannot draft', async () => {
    const manager = await as('synthetic-manager-a', false);
    const own = await api<{ program: { id: string } }>(base, 'POST', `/v1/retailers/${A.id}/programs`, {
      token: manager,
      body: draft({ shopIds: [CEDAR1], name: 'Manager draft' }),
    });
    expect(own.status).toBe(201);
    expect(
      (await api(base, 'POST', `/v1/retailers/${A.id}/programs`, { token: manager, body: draft() })).status,
    ).toBe(403);
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${A.id}/programs/${own.body.program.id}/publish`, {
          token: manager,
        })
      ).status,
    ).toBe(403);
    const cashier = await as('synthetic-cashier-a', false);
    expect(
      (
        await api(base, 'POST', `/v1/retailers/${A.id}/programs`, {
          token: cashier,
          body: draft({ shopIds: [CEDAR1] }),
        })
      ).status,
    ).toBe(403);
    expect((await api(base, 'GET', `/v1/retailers/${A.id}/programs`, { token: cashier })).status).toBe(403);
  });

  it('shows cashier tiles and the selection preview only at an assigned shop', async () => {
    const cashier = await as('synthetic-cashier-a', false);
    const tiles = await api<{
      tiles: { programId: string; status: string; name: string }[];
      operationalStatus: string;
    }>(base, 'GET', `/v1/shops/${CEDAR1}/program-tiles`, { token: cashier });
    expect(tiles.status).toBe(200);
    expect(tiles.body.operationalStatus).toBe('active');
    expect(tiles.body.tiles).toEqual([
      expect.objectContaining({ programId, status: 'available', name: 'Cedar stamp card' }),
    ]);
    expect((await api(base, 'GET', `/v1/shops/${OLIVE1}/program-tiles`, { token: cashier })).status).toBe(
      403,
    );
    expect(
      (
        await api(base, 'GET', `/v1/shops/${B.brands.harborPages.shops.one.id}/program-tiles`, {
          token: cashier,
        })
      ).status,
    ).toBe(403);
    // Owners are not cashiers.
    expect(
      (await api(base, 'GET', `/v1/shops/${CEDAR1}/program-tiles`, { token: await as('synthetic-owner-a') }))
        .status,
    ).toBe(403);
    const preview = await api<{
      automatic: boolean;
      options: { kind: string; programs: { programId: string; quantity: number }[] }[];
    }>(base, 'POST', `/v1/shops/${CEDAR1}/program-selection`, {
      token: cashier,
      body: { programs: [{ programId, itemCount: 3 }] },
    });
    expect(preview.status).toBe(200);
    expect(preview.body).toEqual(
      expect.objectContaining({
        automatic: true,
        options: [{ kind: 'sharing_set', programs: [expect.objectContaining({ programId, quantity: 3 })] }],
      }),
    );
    // The former shared item count is refused (400): it could credit unrelated programs.
    expect(
      (
        await api(base, 'POST', `/v1/shops/${CEDAR1}/program-selection`, {
          token: cashier,
          body: { itemCount: 3 },
        })
      ).status,
    ).toBe(400);
    // An input for a program that is not offered at this shop is refused as a whole (422).
    const unrelated = await api<{ code: string }>(base, 'POST', `/v1/shops/${CEDAR1}/program-selection`, {
      token: cashier,
      body: { programs: [{ programId: '00000000-0000-4000-8000-0000000000ff', itemCount: 3 }] },
    });
    expect(unrelated.status).toBe(422);
  });

  it('MI-01: lets the dashboard origin preflight PUT, and nothing else is loosened (decision 33)', async () => {
    const preflight = (method: string, origin: string) =>
      fetch(`${base}/v1/retailers/${A.id}/programs/${programId}`, {
        method: 'OPTIONS',
        headers: {
          origin,
          'access-control-request-method': method,
          'access-control-request-headers': 'content-type,x-csrf-token',
        },
      });
    // The dashboard origin may send every method the dashboard uses, PUT included (on 6be78ad the
    // allowed methods were GET, POST and DELETE, so the browser refused to send the draft edit).
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
      const response = await preflight(method, WEB_ORIGIN);
      expect(response.status, method).toBe(204);
      expect(response.headers.get('access-control-allow-origin')).toBe(WEB_ORIGIN);
      expect(response.headers.get('access-control-allow-credentials')).toBe('true');
      const methods = (response.headers.get('access-control-allow-methods') ?? '').split(',');
      expect(methods).toEqual(['GET', 'POST', 'PUT', 'DELETE']);
      expect(response.headers.get('access-control-allow-headers')).toBe(
        'content-type,authorization,x-csrf-token,x-tornaki-account,idempotency-key',
      );
    }
    // No wildcard: another origin gets no CORS grant, so its browser cannot read or send.
    for (const origin of ['https://attacker.invalid', 'http://localhost:4174', 'null']) {
      const response = await preflight('PUT', origin);
      expect(response.headers.get('access-control-allow-origin'), origin).toBeNull();
    }
  });

  it('MI-01: a cookie-session PUT still needs the CSRF token, an allowed origin, scope and the current revision', async () => {
    // A web (cookie) session for the owner, as the dashboard has.
    const signIn = await fetch(`${base}/v1/auth/sessions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: WEB_ORIGIN,
        'x-forwarded-for': '198.51.100.233',
      },
      body: JSON.stringify({ credential: ['fake', 'synthetic-owner-a'].join('-'), client: 'web' }),
    });
    expect(signIn.status).toBe(201);
    const { csrfToken } = (await signIn.json()) as { csrfToken: string };
    const cookie =
      signIn.headers
        .getSetCookie()
        .find((value) => value.startsWith('__Host-tornaki_access='))
        ?.split(';')[0] ?? '';
    const web = (extra: Record<string, string> = {}) => ({
      cookie,
      origin: WEB_ORIGIN,
      'x-csrf-token': csrfToken,
      ...extra,
    });
    expect(
      (await api(base, 'POST', '/v1/auth/mfa/verify', { headers: web(), body: { code: '000000' } })).status,
    ).toBe(200);

    // A stamp card with a fixed LBP 100,000 discount: the MI-02 configuration.
    const lbpReward = { kind: 'discount', description: 'LBP off', amountMinor: 100_000, currency: 'LBP' };
    const created = await api<{ program: { id: string; draftRevision: number } }>(
      base,
      'POST',
      `/v1/retailers/${A.id}/programs`,
      { headers: web(), body: draft({ name: 'Web edit', reward: lbpReward }) },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.program.id;
    const path = `/v1/retailers/${A.id}/programs/${id}`;
    const edit = { ...draft({ name: 'Web edit', reward: lbpReward }), draftRevision: 1 };

    // CSRF protection is unchanged for PUT: no token, a wrong token, or a foreign origin.
    const noCsrf = await api(base, 'PUT', path, { headers: { cookie, origin: WEB_ORIGIN }, body: edit });
    expect([noCsrf.status, code(noCsrf)]).toEqual([403, 'csrf_rejected']);
    const wrongCsrf = await api(base, 'PUT', path, {
      headers: web({ 'x-csrf-token': 'tkc_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }),
      body: edit,
    });
    expect([wrongCsrf.status, code(wrongCsrf)]).toEqual([403, 'csrf_rejected']);
    const foreign = await api(base, 'PUT', path, {
      headers: web({ origin: 'https://attacker.invalid' }),
      body: edit,
    });
    expect([foreign.status, code(foreign)]).toEqual([403, 'csrf_rejected']);
    // Body validation is unchanged.
    const invalid = await api(base, 'PUT', path, { headers: web(), body: { ...edit, draftRevision: 'one' } });
    expect([invalid.status, code(invalid)]).toEqual([400, 'invalid_request']);
    // Nothing above reached the draft.
    const unchanged = await db
      .selectFrom('programs')
      .select(['draft_revision', 'reward_amount_minor', 'reward_currency'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    expect(unchanged).toEqual({ draft_revision: 1, reward_amount_minor: '100000', reward_currency: 'LBP' });

    // The dashboard's request: accepted, with the CORS grant for its origin.
    const saved = await api<{ program: { draftRevision: number; terms: { reward: unknown } } }>(
      base,
      'PUT',
      path,
      { headers: web(), body: edit },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.headers.get('access-control-allow-origin')).toBe(WEB_ORIGIN);
    expect(saved.body.program.draftRevision).toBe(2);
    expect(saved.body.program.terms.reward).toEqual(lbpReward);

    // Concurrency is unchanged: the same revision again is stale.
    const stale = await api(base, 'PUT', path, { headers: web(), body: edit });
    expect([stale.status, code(stale), detailsOf(stale)]).toEqual([409, 'draft_stale', { draftRevision: 2 }]);

    // Authorization is unchanged: another retailer's owner and a cashier cannot edit it.
    for (const persona of ['synthetic-owner-b', 'synthetic-cashier-a']) {
      const denied = await api(base, 'PUT', path, {
        token: await as(persona, persona === 'synthetic-owner-b'),
        body: { ...edit, draftRevision: 2 },
      });
      expect([denied.status, code(denied)], persona).toEqual([403, 'forbidden']);
    }
    // A manager cannot move it to a shop outside their assignment.
    const manager = await api(base, 'PUT', path, {
      token: await as('synthetic-manager-a', false),
      body: { ...edit, draftRevision: 2 },
    });
    expect(manager.status).toBe(403);
    const persisted = await db
      .selectFrom('programs')
      .select(['draft_revision', 'reward_amount_minor', 'reward_currency'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    expect(persisted).toEqual({ draft_revision: 2, reward_amount_minor: '100000', reward_currency: 'LBP' });
  });

  it('MI-04: stores whole-number terms exactly at their limits on create and update; out-of-range values stay refused (decision 39)', async () => {
    const owner = await as('synthetic-owner-a');
    const columns = (id: string) =>
      db
        .selectFrom('programs')
        .select(['threshold', 'stamps_per_item', 'points_per_unit', 'reward_percent', 'draft_revision'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
    // What the builder sends for "١٠٠٠٠٠٠", "١٠" and "١٠٠" (apps/web/test/program-integers.test.ts).
    const stamps = await api<{ program: { id: string; draftRevision: number } }>(
      base,
      'POST',
      `/v1/retailers/${A.id}/programs`,
      {
        token: owner,
        body: draft({
          name: 'MI-04 stamps',
          earning: {
            mechanic: 'stamps',
            threshold: 1_000_000,
            stampsPerItem: 10,
            qualifyingItem: 'Coffee cup',
          },
          reward: { kind: 'discount', description: 'Off', percent: 100 },
        }),
      },
    );
    expect(stamps.status, JSON.stringify(stamps.body)).toBe(201);
    expect(await columns(stamps.body.program.id)).toEqual({
      threshold: 1_000_000,
      stamps_per_item: 10,
      points_per_unit: null,
      reward_percent: 100,
      draft_revision: 1,
    });
    const target = await api<{ program: { id: string } }>(base, 'POST', `/v1/retailers/${A.id}/programs`, {
      token: owner,
      body: draft({
        name: 'MI-04 target',
        earning: { mechanic: 'points', threshold: 1, currency: 'USD', unitMinor: 100, pointsPerUnit: 1_000 },
        reward: { kind: 'discount', description: 'Off', percent: 1 },
      }),
    });
    expect(target.status, JSON.stringify(target.body)).toBe(201);
    expect(await columns(target.body.program.id)).toMatchObject({
      threshold: 1,
      points_per_unit: 1_000,
      reward_percent: 1,
    });

    // An edit ("٧", "٢", "٢٠" typed in Arabic) is stored exactly too.
    const updated = await api(base, 'PUT', `/v1/retailers/${A.id}/programs/${stamps.body.program.id}`, {
      token: owner,
      body: {
        ...draft({
          name: 'MI-04 stamps',
          earning: { mechanic: 'stamps', threshold: 7, stampsPerItem: 2, qualifyingItem: 'Coffee cup' },
          reward: { kind: 'discount', description: 'Off', percent: 20 },
        }),
        draftRevision: 1,
      },
    });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(await columns(stamps.body.program.id)).toEqual({
      threshold: 7,
      stamps_per_item: 2,
      points_per_unit: null,
      reward_percent: 20,
      draft_revision: 2,
    });

    // The server still refuses everything outside the limits or not an integer, writing nothing.
    const before = await db
      .selectFrom('programs')
      .select((eb) => eb.fn.countAll().as('n'))
      .executeTakeFirstOrThrow();
    for (const [earning, reward] of [
      [{ mechanic: 'stamps', threshold: 1_000_001, stampsPerItem: 1, qualifyingItem: 'Cup' }, undefined],
      [{ mechanic: 'stamps', threshold: 0, stampsPerItem: 1, qualifyingItem: 'Cup' }, undefined],
      [{ mechanic: 'stamps', threshold: 10, stampsPerItem: 11, qualifyingItem: 'Cup' }, undefined],
      [{ mechanic: 'stamps', threshold: 10, stampsPerItem: 0, qualifyingItem: 'Cup' }, undefined],
      [{ mechanic: 'stamps', threshold: '10', stampsPerItem: 1, qualifyingItem: 'Cup' }, undefined],
      [{ mechanic: 'stamps', threshold: '١٠', stampsPerItem: 1, qualifyingItem: 'Cup' }, undefined],
      [
        { mechanic: 'points', threshold: 10, currency: 'USD', unitMinor: 100, pointsPerUnit: 1_001 },
        undefined,
      ],
      [undefined, { kind: 'discount', description: 'Off', percent: 101 }],
      [undefined, { kind: 'discount', description: 'Off', percent: 0 }],
      [undefined, { kind: 'discount', description: 'Off', percent: 12.5 }],
    ] as const) {
      const refused = await api(base, 'POST', `/v1/retailers/${A.id}/programs`, {
        token: owner,
        body: draft({
          name: 'MI-04 refused',
          ...(earning ? { earning } : {}),
          ...(reward ? { reward } : {}),
        }),
      });
      expect([400, 422], `${JSON.stringify({ earning, reward })} → ${refused.status}`).toContain(
        refused.status,
      );
    }
    const after = await db
      .selectFrom('programs')
      .select((eb) => eb.fn.countAll().as('n'))
      .executeTakeFirstOrThrow();
    expect(Number(after.n)).toBe(Number(before.n));
  });

  it('R15: refuses mixed-currency spend programs on create, update and publish; a corrected draft publishes', async () => {
    const owner = await as('synthetic-owner-a');
    const visitsUsd = { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 };
    const pointsLbp = {
      mechanic: 'points',
      threshold: 100,
      currency: 'LBP',
      unitMinor: 10_000,
      pointsPerUnit: 1,
    };
    const fixed = (amountMinor: number, currency: string) => ({
      kind: 'discount',
      description: 'Off',
      amountMinor,
      currency,
    });
    const programCount = async () =>
      Number(
        (
          await db
            .selectFrom('programs')
            .select((eb) => eb.fn.countAll().as('n'))
            .executeTakeFirstOrThrow()
        ).n,
      );
    const create = (body: Record<string, unknown>) =>
      api<{ program: { id: string; terms: { reward: unknown } } }>(
        base,
        'POST',
        `/v1/retailers/${A.id}/programs`,
        {
          token: owner,
          body: draft(body),
        },
      );

    // Accepted: one currency, and Stamp Card fixed rewards in either currency.
    for (const [name, earning, reward] of [
      ['R15 visit USD', visitsUsd, fixed(250, 'USD')],
      ['R15 target LBP', pointsLbp, fixed(50_000, 'LBP')],
      ['R15 stamps LBP', undefined, fixed(100_000, 'LBP')],
      ['R15 stamps USD', undefined, fixed(500, 'USD')],
      ['R15 target percent', pointsLbp, { kind: 'discount', description: 'Off', percent: 10 }],
    ] as const) {
      const accepted = await create({ name, ...(earning ? { earning } : {}), reward });
      expect(accepted.status, `${name} ${JSON.stringify(accepted.body)}`).toBe(201);
      expect(accepted.body.program.terms.reward).toEqual(reward);
    }

    // Refused before anything is written, by owners and managers alike.
    const manager = await as('synthetic-manager-a', false);
    const count = await programCount();
    for (const [token, earning, reward] of [
      [owner, visitsUsd, fixed(100_000, 'LBP')],
      [owner, pointsLbp, fixed(1_234, 'USD')],
      [manager, visitsUsd, fixed(100_000, 'LBP')],
    ] as const) {
      const refused = await api(base, 'POST', `/v1/retailers/${A.id}/programs`, {
        token,
        body: draft({ name: 'R15 mixed', shopIds: [CEDAR1], earning, reward }),
      });
      expect([refused.status, code(refused), detailsOf(refused)]).toEqual([
        422,
        'program_invalid',
        { problems: ['reward_currency_mismatch'] },
      ]);
    }
    expect(await programCount()).toBe(count);

    // A draft stored before R15: written as a valid draft, then given the mixed reward directly,
    // as only the earlier code could have stored it (synthetic fixture).
    const legacy = await create({ name: 'R15 legacy draft', earning: visitsUsd, reward: fixed(250, 'USD') });
    expect(legacy.status).toBe(201);
    const id = legacy.body.program.id;
    await db
      .updateTable('programs')
      .set({ reward_currency: 'LBP', reward_amount_minor: 100_000 })
      .where('id', '=', id)
      .execute();
    const path = `/v1/retailers/${A.id}/programs/${id}`;
    const stored = () =>
      db
        .selectFrom('programs')
        .select([
          'status',
          'draft_revision',
          'spend_currency',
          'min_spend_minor',
          'reward_amount_minor',
          'reward_currency',
          'current_version',
          'published_at',
          'updated_at',
        ])
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
    const sideEffects = async () => ({
      versions: (
        await db.selectFrom('program_versions').select('version').where('program_id', '=', id).execute()
      ).length,
      published: (
        await db
          .selectFrom('audit_events')
          .select('id')
          .where('action', '=', 'program.published')
          .where(sql<boolean>`details->>'programId' = ${id}`)
          .execute()
      ).length,
      outbox: (
        await db
          .selectFrom('outbox')
          .select('id')
          .where(sql<boolean>`payload->>'programId' = ${id}`)
          .execute()
      ).length,
    });
    const original = await stored();
    expect(original).toMatchObject({
      status: 'draft',
      draft_revision: 1,
      spend_currency: 'USD',
      min_spend_minor: '500',
      reward_amount_minor: '100000',
      reward_currency: 'LBP',
      current_version: null,
    });
    // It is read back exactly as stored: no conversion and no substitution.
    const read = await api<{ program: { terms: { reward: unknown } } }>(base, 'GET', path, { token: owner });
    expect(read.body.program.terms.reward).toEqual(fixed(100_000, 'LBP'));

    // Publication refuses it, changing nothing.
    const publishLegacy = await api(base, 'POST', `${path}/publish`, { token: owner });
    expect([publishLegacy.status, code(publishLegacy), detailsOf(publishLegacy)]).toEqual([
      422,
      'program_invalid',
      { problems: ['reward_currency_mismatch'] },
    ]);
    // Saving it unchanged is refused too.
    const unchanged = {
      ...draft({ name: 'R15 legacy draft', earning: visitsUsd, reward: fixed(100_000, 'LBP') }),
    };
    const resave = await api(base, 'PUT', path, { token: owner, body: { ...unchanged, draftRevision: 1 } });
    expect([resave.status, code(resave), detailsOf(resave)]).toEqual([
      422,
      'program_invalid',
      { problems: ['reward_currency_mismatch'] },
    ]);
    expect(await stored()).toEqual(original);
    expect(await sideEffects()).toEqual({ versions: 0, published: 0, outbox: 0 });

    // Authorization, then concurrency, are still checked first: another retailer's owner and a
    // cashier are forbidden, a manager cannot publish, and a stale revision is stale.
    const corrected = draft({ name: 'R15 legacy draft', earning: visitsUsd, reward: fixed(2_500, 'USD') });
    for (const persona of ['synthetic-owner-b', 'synthetic-cashier-a']) {
      const denied = await api(base, 'PUT', path, {
        token: await as(persona, persona === 'synthetic-owner-b'),
        body: { ...corrected, draftRevision: 1 },
      });
      expect([denied.status, code(denied)], persona).toEqual([403, 'forbidden']);
    }
    expect((await api(base, 'POST', `${path}/publish`, { token: manager })).status).toBe(403);
    const stale = await api(base, 'PUT', path, { token: owner, body: { ...corrected, draftRevision: 7 } });
    expect([stale.status, code(stale), detailsOf(stale)]).toEqual([409, 'draft_stale', { draftRevision: 1 }]);
    expect(await stored()).toEqual(original);
    expect(await sideEffects()).toEqual({ versions: 0, published: 0, outbox: 0 });

    // The owner's explicit correction: USD 25.00 chosen by the person, saved exactly, then published.
    const saved = await api<{ program: { draftRevision: number; terms: { reward: unknown } } }>(
      base,
      'PUT',
      path,
      {
        token: owner,
        body: { ...corrected, draftRevision: 1 },
      },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.program).toMatchObject({ draftRevision: 2, terms: { reward: fixed(2_500, 'USD') } });
    expect(await stored()).toMatchObject({
      status: 'draft',
      draft_revision: 2,
      spend_currency: 'USD',
      min_spend_minor: '500',
      reward_amount_minor: '2500',
      reward_currency: 'USD',
    });
    const published = await api<{ program: { status: string; currentVersion: number } }>(
      base,
      'POST',
      `${path}/publish`,
      { token: owner },
    );
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect(published.body.program).toMatchObject({ status: 'published', currentVersion: 1 });
    const snapshot = await db
      .selectFrom('program_versions')
      .select('terms')
      .where('program_id', '=', id)
      .executeTakeFirstOrThrow();
    expect((snapshot.terms as { earning: unknown; reward: unknown }).reward).toEqual(fixed(2_500, 'USD'));
    expect((snapshot.terms as { earning: unknown; reward: unknown }).earning).toEqual(visitsUsd);
    expect(await sideEffects()).toMatchObject({ versions: 1, published: 1 });
  });

  it('exposes no route that grants loyalty credit', async () => {
    const cashier = await as('synthetic-cashier-a', false);
    for (const path of [
      `/v1/programs/${programId}/earn`,
      `/v1/shops/${CEDAR1}/ledger`,
      `/v1/ledger/entries`,
    ]) {
      expect((await api(base, 'POST', path, { token: cashier, body: { itemCount: 100 } })).status).toBe(404);
    }
    expect(await db.selectFrom('ledger_entries').select('id').execute()).toEqual([]);
  });
});
