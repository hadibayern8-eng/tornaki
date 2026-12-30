import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SYNTHETIC_PERSONAS,
  SYNTHETIC_PHONES,
  SYNTHETIC_TENANTS,
  type SyntheticPersonaId,
} from '@tornaki/db';
import {
  api,
  freePort,
  latestCode,
  nextTestIp,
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
 * Phase 01 acceptance through the API's normal entry points, against real PostgreSQL and
 * the built API with the local fake providers. Synthetic tenants and personas only.
 */
const API = 'apps/api/dist/main.js';
const WEB_ORIGIN = 'http://localhost:4173';
const pool = testPool();

const A = SYNTHETIC_TENANTS.retailerA;
const B = SYNTHETIC_TENANTS.retailerB;
const SHOP = {
  cedar1: A.brands.cedarCup.shops.one.id,
  cedar2: A.brands.cedarCup.shops.two.id,
  olive1: A.brands.oliveCrumb.shops.one.id,
  harbor1: B.brands.harborPages.shops.one.id,
};
const ASSIGNMENT = {
  cashierCedar1: '00000000-0000-4000-8000-0000000e0003',
  ownerA: '00000000-0000-4000-8000-0000000e0001',
  cashierHarbor1: '00000000-0000-4000-8000-0000000e0006',
};
const UNKNOWN_SHOP = '00000000-0000-4000-8000-00000000cfff';

let apiProcess: RunningProcess;
let base: string;
let sinkDir: string;

type Session = { sessionId: string; accessToken: string; refreshToken: string; user: { id: string } };

/** "fake-<persona>": the local fake provider's credential format. */
const credentialFor = (persona: string) => ['fake', persona].join('-');

async function signIn(persona: SyntheticPersonaId | string, ip?: string): Promise<Session> {
  const result = await api<Session>(base, 'POST', '/v1/auth/sessions', {
    body: { credential: credentialFor(persona), client: 'mobile' },
    ip,
  });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  return result.body;
}

async function withMfa(session: Session): Promise<Session> {
  const result = await api(base, 'POST', '/v1/auth/mfa/verify', {
    token: session.accessToken,
    body: { code: '000000' },
  });
  expect(result.status).toBe(200);
  return session;
}

async function auditCount(action: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM audit_events WHERE action = $1',
    [action],
  );
  return rows[0]?.n ?? 0;
}

const code = (result: ApiResult) => (result.body as { code?: string }).code;

beforeAll(async () => {
  await resetTestDatabase(pool);
  sinkDir = await mkdtemp(join(tmpdir(), 'tornaki-sink-'));
  const port = await freePort();
  apiProcess = startNode(API, {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'fake',
    MFA_MODE: 'fake',
    LOCAL_CODE_SINK_DIR: sinkDir,
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    CORS_ORIGINS: WEB_ORIGIN,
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

describe('AUTH-01: remove a cashier’s assigned shop during a shift', () => {
  it('denies the next protected write at that shop on every device, and keeps the other assignment usable', async () => {
    const phone = await signIn('synthetic-cashier-a');
    const tablet = await signIn('synthetic-cashier-a');

    const mine = await api<{ assignments: { shop: { id: string } }[] }>(base, 'GET', '/v1/me/assignments', {
      token: phone.accessToken,
    });
    expect(mine.body.assignments.map((a) => a.shop.id).sort()).toEqual([SHOP.cedar1, SHOP.cedar2].sort());

    const shift = await api<{ capabilities: string[]; role: string }>(
      base,
      'POST',
      `/v1/shops/${SHOP.cedar1}/shift`,
      {
        token: phone.accessToken,
        headers: operationKey(),
      },
    );
    expect(shift.status).toBe(200);
    expect(shift.body.role).toBe('cashier');
    expect(shift.body.capabilities).toEqual(
      expect.arrayContaining([
        'qr.purchase.issue',
        'sale.confirm_payment',
        'sale.void_own_unsettled',
        'reward.verify_code',
      ]),
    );
    expect(shift.body.capabilities).not.toContain('shop.assignments.read');

    // The owner removes Cedar Cup Shop 1 mid-shift.
    const owner = await withMfa(await signIn('synthetic-owner-a'));
    const revoked = await api(
      base,
      'POST',
      `/v1/retailers/${A.id}/assignments/${ASSIGNMENT.cashierCedar1}/revoke`,
      {
        token: owner.accessToken,
        body: { reason: 'Synthetic offboarding' },
      },
    );
    expect(revoked.status).toBe(200);
    expect(revoked.body).toMatchObject({ id: ASSIGNMENT.cashierCedar1, status: 'revoked' });

    // Next protected write from the same session, with no new sign-in: denied.
    const denied = await api(base, 'POST', `/v1/shops/${SHOP.cedar1}/shift`, {
      token: phone.accessToken,
      headers: operationKey(),
    });
    expect(denied.status).toBe(403);
    expect(code(denied)).toBe('forbidden');
    // Every device: the second session is denied too, and reads are denied as well.
    expect(
      (
        await api(base, 'POST', `/v1/shops/${SHOP.cedar1}/shift`, {
          token: tablet.accessToken,
          headers: operationKey(),
        })
      ).status,
    ).toBe(403);
    expect(
      (await api(base, 'GET', `/v1/shops/${SHOP.cedar1}/staff-context`, { token: phone.accessToken })).status,
    ).toBe(403);
    // The selected shop was cleared from the session.
    const session = await api(base, 'GET', '/v1/session', { token: phone.accessToken });
    expect(session.body).toMatchObject({ activeShop: null });

    // Another valid assignment remains usable.
    const other = await api(base, 'POST', `/v1/shops/${SHOP.cedar2}/shift`, {
      token: phone.accessToken,
      headers: operationKey(),
    });
    expect(other.status).toBe(200);
    expect(other.body).toMatchObject({ shop: { id: SHOP.cedar2 }, role: 'cashier' });

    // Revoking again is idempotent; the decision is audited once.
    const again = await api(
      base,
      'POST',
      `/v1/retailers/${A.id}/assignments/${ASSIGNMENT.cashierCedar1}/revoke`,
      {
        token: owner.accessToken,
        body: { reason: 'Synthetic offboarding' },
      },
    );
    expect(again.status).toBe(200);
    expect(await auditCount('assignment.revoked')).toBe(1);
  });
});

describe('tenant and shop isolation', () => {
  it('denies an owner every read and write at another retailer', async () => {
    const ownerA = await withMfa(await signIn('synthetic-owner-a'));
    expect(
      (await api(base, 'GET', `/v1/retailers/${B.id}/assignments`, { token: ownerA.accessToken })).status,
    ).toBe(403);
    expect(
      (await api(base, 'GET', `/v1/shops/${SHOP.harbor1}/assignments`, { token: ownerA.accessToken })).status,
    ).toBe(403);
    // Revoking Retailer B's assignment: through B's path is forbidden ...
    const viaB = await api(
      base,
      'POST',
      `/v1/retailers/${B.id}/assignments/${ASSIGNMENT.cashierHarbor1}/revoke`,
      {
        token: ownerA.accessToken,
        body: { reason: 'cross-tenant attempt' },
      },
    );
    expect(viaB.status).toBe(403);
    // ... and through A's own path the assignment does not exist.
    const viaA = await api(
      base,
      'POST',
      `/v1/retailers/${A.id}/assignments/${ASSIGNMENT.cashierHarbor1}/revoke`,
      {
        token: ownerA.accessToken,
        body: { reason: 'cross-tenant attempt' },
      },
    );
    expect(viaA.status).toBe(404);
    const { rows } = await pool.query('SELECT status FROM role_assignments WHERE id = $1', [
      ASSIGNMENT.cashierHarbor1,
    ]);
    expect(rows[0]).toEqual({ status: 'active' });

    const ownerB = await withMfa(await signIn('synthetic-owner-b'));
    const listB = await api<{ assignments: { retailer: { id: string } }[] }>(
      base,
      'GET',
      `/v1/retailers/${B.id}/assignments`,
      {
        token: ownerB.accessToken,
      },
    );
    expect(listB.status).toBe(200);
    expect(listB.body.assignments.every((a) => a.retailer.id === B.id)).toBe(true);
    expect(
      (await api(base, 'GET', `/v1/retailers/${A.id}/assignments`, { token: ownerB.accessToken })).status,
    ).toBe(403);
  });

  it('keeps a manager inside the assigned shop', async () => {
    const manager = await signIn('synthetic-manager-a');
    const own = await api<{ assignments: { shop: { id: string } | null }[] }>(
      base,
      'GET',
      `/v1/shops/${SHOP.cedar1}/assignments`,
      {
        token: manager.accessToken,
      },
    );
    expect(own.status).toBe(200);
    expect(own.body.assignments.length).toBeGreaterThan(0);
    expect(own.body.assignments.every((a) => a.shop?.id === SHOP.cedar1)).toBe(true);
    for (const shop of [SHOP.cedar2, SHOP.olive1, SHOP.harbor1, UNKNOWN_SHOP]) {
      const result = await api(base, 'GET', `/v1/shops/${shop}/assignments`, { token: manager.accessToken });
      expect(result.status, shop).toBe(403);
      expect(code(result)).toBe('forbidden');
    }
  });

  it('keeps a cashier inside the assigned shops, with one answer for foreign and missing shops', async () => {
    const cashier = await signIn('synthetic-cashier-b');
    expect(
      (
        await api(base, 'POST', `/v1/shops/${SHOP.harbor1}/shift`, {
          token: cashier.accessToken,
          headers: operationKey(),
        })
      ).status,
    ).toBe(200);
    const foreign = await api(base, 'POST', `/v1/shops/${SHOP.cedar1}/shift`, {
      token: cashier.accessToken,
      headers: operationKey(),
    });
    const missing = await api(base, 'POST', `/v1/shops/${UNKNOWN_SHOP}/shift`, {
      token: cashier.accessToken,
      headers: operationKey(),
    });
    expect(foreign.status).toBe(403);
    expect(missing.status).toBe(403);
    expect(foreign.body).toEqual(missing.body);
    expect(
      (
        await api(base, 'POST', '/v1/shops/not-a-uuid/shift', {
          token: cashier.accessToken,
          headers: operationKey(),
        })
      ).status,
    ).toBe(400);
  });

  it('gives a customer no staff access at all', async () => {
    const customer = await signIn('synthetic-customer-1');
    expect(
      (
        await api(base, 'POST', `/v1/shops/${SHOP.cedar1}/shift`, {
          token: customer.accessToken,
          headers: operationKey(),
        })
      ).status,
    ).toBe(403);
    expect(
      (await api(base, 'GET', `/v1/retailers/${A.id}/assignments`, { token: customer.accessToken })).status,
    ).toBe(403);
    expect(
      (await api(base, 'GET', `/v1/shops/${SHOP.cedar1}/staff-context`, { token: customer.accessToken }))
        .status,
    ).toBe(403);
  });
});

describe('unauthorized role escalation', () => {
  it('ignores client-supplied roles, tenants and shops', async () => {
    const cashier = await signIn('synthetic-cashier-a');
    const spoofed = {
      'x-tornaki-role': 'owner',
      'x-retailer-id': A.id,
      'x-shop-id': SHOP.olive1,
      'x-mfa-verified': 'true',
    };
    const list = await api(base, 'GET', `/v1/retailers/${A.id}/assignments`, {
      token: cashier.accessToken,
      headers: spoofed,
    });
    expect(list.status).toBe(403);
    const revoke = await api(base, 'POST', `/v1/retailers/${A.id}/assignments/${ASSIGNMENT.ownerA}/revoke`, {
      token: cashier.accessToken,
      headers: spoofed,
      body: { reason: 'escalation attempt', role: 'owner', retailerId: A.id, mfaVerified: true },
    });
    expect(revoke.status).toBe(403);
    expect(
      (
        await api(base, 'POST', `/v1/shops/${SHOP.olive1}/shift`, {
          token: cashier.accessToken,
          headers: { ...spoofed, ...operationKey() },
        })
      ).status,
    ).toBe(403);
  });

  it('denies a manager the owner-only actions', async () => {
    const manager = await signIn('synthetic-manager-a');
    expect(
      (await api(base, 'GET', `/v1/retailers/${A.id}/assignments`, { token: manager.accessToken })).status,
    ).toBe(403);
    const revoke = await api(
      base,
      'POST',
      `/v1/retailers/${A.id}/assignments/${ASSIGNMENT.cashierCedar1}/revoke`,
      {
        token: manager.accessToken,
        body: { reason: 'manager attempt' },
      },
    );
    expect(revoke.status).toBe(403);
  });

  it('requires MFA for owner actions, and never lets the owner role be revoked here', async () => {
    const owner = await signIn('synthetic-owner-a');
    const withoutMfa = await api(base, 'GET', `/v1/retailers/${A.id}/assignments`, {
      token: owner.accessToken,
    });
    expect(withoutMfa.status).toBe(403);
    expect(code(withoutMfa)).toBe('mfa_required');
    const wrong = await api(base, 'POST', '/v1/auth/mfa/verify', {
      token: owner.accessToken,
      body: { code: '123456' },
    });
    expect(wrong.status).toBe(400);
    await withMfa(owner);
    expect(
      (await api(base, 'GET', `/v1/retailers/${A.id}/assignments`, { token: owner.accessToken })).status,
    ).toBe(200);
    const ownRole = await api(base, 'POST', `/v1/retailers/${A.id}/assignments/${ASSIGNMENT.ownerA}/revoke`, {
      token: owner.accessToken,
      body: { reason: 'attempt' },
    });
    expect(ownRole.status).toBe(409);
    expect(code(ownRole)).toBe('owner_transfer_required');
    // The owner holds no cashier duty without a shop role.
    expect(
      (
        await api(base, 'POST', `/v1/shops/${SHOP.cedar1}/shift`, {
          token: owner.accessToken,
          headers: operationKey(),
        })
      ).status,
    ).toBe(403);
  });

  it('accepts a backup code once as the second factor', async () => {
    const owner = await signIn('synthetic-owner-b');
    const first = await api(base, 'POST', '/v1/auth/mfa/recovery', {
      token: owner.accessToken,
      body: { code: 'synthetic-backup-1' },
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ mfaVerified: true });
    const other = await signIn('synthetic-owner-b');
    const reuse = await api(base, 'POST', '/v1/auth/mfa/recovery', {
      token: other.accessToken,
      body: { code: 'synthetic-backup-1' },
    });
    expect(reuse.status).toBe(400);
    expect(await auditCount('mfa.recovered')).toBe(1);
  });
});

describe('sessions and revocation', () => {
  it('accepts only platform session tokens', async () => {
    expect((await api(base, 'GET', '/v1/session')).status).toBe(401);
    expect(
      (await api(base, 'GET', '/v1/session', { headers: { authorization: 'Bearer nonsense' } })).status,
    ).toBe(401);
    // The phase 00 header form is a sign-in credential now, never a session.
    const old = await api(base, 'GET', '/v1/session', {
      headers: { authorization: `Bearer ${credentialFor('synthetic-owner-a')}` },
    });
    expect(old.status).toBe(401);
    for (const credential of ['fake-constructor', 'fake-__proto__', 'fake-unknown', 'synthetic-owner-a']) {
      const result = await api(base, 'POST', '/v1/auth/sessions', { body: { credential, client: 'mobile' } });
      expect(result.status, credential).toBe(401);
      expect(code(result)).toBe('invalid_credential');
    }
  });

  it('signs out one session and revokes all sessions on request', async () => {
    const one = await signIn('synthetic-customer-1');
    const two = await signIn('synthetic-customer-1');
    const me = await api<{ sessionId: string; userId: string }>(base, 'GET', '/v1/session', {
      token: one.accessToken,
    });
    expect(me.body.userId).toBe(SYNTHETIC_PERSONAS['synthetic-customer-1'].userId);

    expect((await api(base, 'DELETE', '/v1/session', { token: one.accessToken })).status).toBe(204);
    expect((await api(base, 'GET', '/v1/session', { token: one.accessToken })).status).toBe(401);
    expect((await api(base, 'GET', '/v1/session', { token: two.accessToken })).status).toBe(200);

    const three = await signIn('synthetic-customer-1');
    const all = await api<{ revoked: number }>(base, 'POST', '/v1/me/sessions/revoke-all', {
      token: three.accessToken,
    });
    expect(all.status).toBe(200);
    expect(all.body.revoked).toBeGreaterThanOrEqual(2);
    expect((await api(base, 'GET', '/v1/session', { token: two.accessToken })).status).toBe(401);
    expect((await api(base, 'GET', '/v1/session', { token: three.accessToken })).status).toBe(401);
    const refresh = await api(base, 'POST', '/v1/auth/sessions/refresh', {
      body: { refreshToken: two.refreshToken },
    });
    expect(refresh.status).toBe(401);
  });

  it('rotates refresh tokens and revokes the session when an old one is replayed', async () => {
    const session = await signIn('synthetic-customer-2');
    const rotated = await api<Session>(base, 'POST', '/v1/auth/sessions/refresh', {
      body: { refreshToken: session.refreshToken },
    });
    expect(rotated.status).toBe(200);
    expect(rotated.body.sessionId).toBe(session.sessionId);
    expect(rotated.body.refreshToken).not.toBe(session.refreshToken);
    expect((await api(base, 'GET', '/v1/session', { token: session.accessToken })).status).toBe(401);
    expect((await api(base, 'GET', '/v1/session', { token: rotated.body.accessToken })).status).toBe(200);

    const replay = await api(base, 'POST', '/v1/auth/sessions/refresh', {
      body: { refreshToken: session.refreshToken },
    });
    expect(replay.status).toBe(401);
    expect((await api(base, 'GET', '/v1/session', { token: rotated.body.accessToken })).status).toBe(401);
    expect(await auditCount('session.refresh_reuse')).toBe(1);
  });

  it('protects web sessions with HttpOnly cookies, a CSRF token and the origin allowlist', async () => {
    const response = await fetch(`${base}/v1/auth/sessions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: WEB_ORIGIN,
        'x-forwarded-for': '198.51.100.250',
      },
      body: JSON.stringify({ credential: credentialFor('synthetic-customer-1'), client: 'web' }),
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      csrfToken?: string;
      accessToken?: string;
      refreshToken?: string;
    };
    expect(body.accessToken).toBeUndefined();
    expect(body.refreshToken).toBeUndefined();
    expect(body.csrfToken).toMatch(/^tkc_/);
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    for (const cookie of cookies) expect(cookie).toMatch(/; HttpOnly; Secure; SameSite=Strict$/);
    expect(cookies.find((c) => c.startsWith('__Secure-tornaki_refresh='))).toContain(
      'Path=/v1/auth/sessions;',
    );
    const access = cookies.find((c) => c.startsWith('__Host-tornaki_access='))?.split(';')[0] ?? '';

    expect((await api(base, 'GET', '/v1/session', { headers: { cookie: access } })).status).toBe(200);
    const noCsrf = await api(base, 'POST', '/v1/me/sessions/revoke-all', {
      headers: { cookie: access, origin: WEB_ORIGIN },
    });
    expect(noCsrf.status).toBe(403);
    expect(code(noCsrf)).toBe('csrf_rejected');
    const badOrigin = await api(base, 'POST', '/v1/me/sessions/revoke-all', {
      headers: { cookie: access, origin: 'https://attacker.invalid', 'x-csrf-token': body.csrfToken ?? '' },
    });
    expect(badOrigin.status).toBe(403);
    const ok = await api(base, 'POST', '/v1/me/sessions/revoke-all', {
      headers: { cookie: access, origin: WEB_ORIGIN, 'x-csrf-token': body.csrfToken ?? '' },
    });
    expect(ok.status).toBe(200);
  });

  it('refuses a request that names another account than its session, and never trusts the name alone (P04-13)', async () => {
    const signIn = async (persona: Parameters<typeof credentialFor>[0], client: 'web' | 'mobile') =>
      fetch(`${base}/v1/auth/sessions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': nextTestIp(),
          origin: WEB_ORIGIN,
        },
        body: JSON.stringify({ credential: credentialFor(persona), client }),
      });
    const other = (await (await signIn('synthetic-customer-2', 'mobile')).json()) as {
      user: { id: string };
      accessToken: string;
    };
    const response = await signIn('synthetic-customer-1', 'web');
    const own = (await response.json()) as { user: { id: string }; csrfToken: string };
    const cookie = response.headers
      .getSetCookie()
      .find((c) => c.startsWith('__Host-tornaki_access='))
      ?.split(';')[0] as string;
    const web = (account: string, method = 'GET', path = '/v1/session') =>
      api(base, method, path, {
        headers: { cookie, origin: WEB_ORIGIN, 'x-csrf-token': own.csrfToken, 'x-tornaki-account': account },
      });
    // Even with this session's own cookie and CSRF token: the page belongs to another account.
    for (const account of [other.user.id, 'not-an-account', '']) {
      const read = await web(account);
      expect([read.status, code(read)]).toEqual([403, 'account_changed']);
    }
    const ended = await web(other.user.id, 'POST', '/v1/me/sessions/revoke-all');
    expect([ended.status, code(ended)]).toEqual([403, 'account_changed']);
    expect((await web(own.user.id)).status).toBe(200);
    // The same for a bearer token; and the name is not a credential.
    const bearer = await api(base, 'GET', '/v1/session', {
      token: other.accessToken,
      headers: { 'x-tornaki-account': own.user.id },
    });
    expect(code(bearer)).toBe('account_changed');
    const nameOnly = await api(base, 'GET', '/v1/session', { headers: { 'x-tornaki-account': own.user.id } });
    expect(nameOnly.status).toBe(401);
    const preflight = await fetch(`${base}/v1/outage-claims`, {
      method: 'OPTIONS',
      headers: {
        origin: WEB_ORIGIN,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'x-tornaki-account',
      },
    });
    expect(preflight.headers.get('access-control-allow-headers')).toContain('x-tornaki-account');
  });

  it('refuses sign-in from a disallowed browser origin, non-JSON bodies, and marks responses no-store', async () => {
    const foreign = await api(base, 'POST', '/v1/auth/sessions', {
      headers: { origin: 'https://attacker.invalid' },
      body: { credential: credentialFor('synthetic-customer-1'), client: 'web' },
    });
    expect(foreign.status).toBe(403);
    expect(code(foreign)).toBe('origin_not_allowed');
    const form = await fetch(`${base}/v1/auth/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'credential=fake-synthetic-customer-1&client=web',
    });
    expect(form.status).toBe(415);
    expect(form.headers.get('cache-control')).toBe('no-store');
  });
});

describe('verified phone numbers', () => {
  async function requestCode(token: string, phone: string) {
    return api<{ challengeId: string; delivery: string; maskedPhone: string }>(
      base,
      'POST',
      '/v1/me/phone/challenges',
      {
        token,
        body: { phone, locale: 'en' },
      },
    );
  }

  it('refuses a number another active identity has verified, and records the refusal', async () => {
    const customer = await signIn('synthetic-customer-1');
    const challenge = await requestCode(customer.accessToken, '+1 (202) 555-0102');
    expect(challenge.status).toBe(201);
    const verify = await api(base, 'POST', `/v1/me/phone/challenges/${challenge.body.challengeId}/verify`, {
      token: customer.accessToken,
      body: { code: await latestCode(sinkDir, SYNTHETIC_PHONES.customer2.e164) },
    });
    expect(verify.status).toBe(409);
    expect(code(verify)).toBe('phone_in_use');
    const { rows } = await pool.query(
      "SELECT user_id FROM verified_phones WHERE e164 = $1 AND status = 'active'",
      [SYNTHETIC_PHONES.customer2.e164],
    );
    expect(rows).toEqual([{ user_id: SYNTHETIC_PHONES.customer2.userId }]);
    expect(await auditCount('phone.reassignment_refused')).toBe(1);
  });

  it('verifies a free number, accepts Arabic-Indic digits, and limits code attempts', async () => {
    const customer = await signIn('synthetic-newcomer-1');
    const challenge = await requestCode(customer.accessToken, '+1 202 555 0111');
    expect(challenge.body).toMatchObject({ delivery: 'sent', maskedPhone: '+120••••••11' });
    const right = await latestCode(sinkDir, '+12025550111');
    const wrong = right === '000000' ? '111111' : '000000';
    for (const remaining of [4, 3]) {
      const attempt = await api(
        base,
        'POST',
        `/v1/me/phone/challenges/${challenge.body.challengeId}/verify`,
        {
          token: customer.accessToken,
          body: { code: wrong },
        },
      );
      expect(attempt.status).toBe(400);
      expect(attempt.body).toMatchObject({ code: 'invalid_code', attemptsRemaining: remaining });
    }
    const arabic = right.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)));
    const ok = await api(base, 'POST', `/v1/me/phone/challenges/${challenge.body.challengeId}/verify`, {
      token: customer.accessToken,
      body: { code: arabic },
    });
    expect(ok.status).toBe(200);
    const me = await api<{ phone: { masked: string } }>(base, 'GET', '/v1/me', {
      token: customer.accessToken,
    });
    expect(me.body.phone.masked).toBe('+120••••••11');
    const reused = await api(base, 'POST', `/v1/me/phone/challenges/${challenge.body.challengeId}/verify`, {
      token: customer.accessToken,
      body: { code: right },
    });
    expect(reused.status).toBe(410);
  });

  it('locks a challenge after five wrong codes', async () => {
    const customer = await signIn('synthetic-owner-b');
    const challenge = await requestCode(customer.accessToken, '+12025550112');
    const right = await latestCode(sinkDir, '+12025550112');
    const wrong = right === '999999' ? '888888' : '999999';
    let last: ApiResult = { status: 0, body: {}, headers: new Headers() };
    for (let i = 0; i < 5; i += 1) {
      last = await api(base, 'POST', `/v1/me/phone/challenges/${challenge.body.challengeId}/verify`, {
        token: customer.accessToken,
        body: { code: wrong },
      });
    }
    expect(code(last)).toBe('challenge_locked');
    const late = await api(base, 'POST', `/v1/me/phone/challenges/${challenge.body.challengeId}/verify`, {
      token: customer.accessToken,
      body: { code: right },
    });
    expect(late.status).toBe(410);
  });

  it('signs a phone-only user in, creates an account for a new number, and never takes over a verified number', async () => {
    async function phoneSignIn(phone: string, e164: string) {
      const challenge = await api<{ challengeId: string }>(base, 'POST', '/v1/auth/phone/challenges', {
        body: { phone },
      });
      expect(challenge.status).toBe(201);
      return api<Session & { accountCreated: boolean }>(
        base,
        'POST',
        `/v1/auth/phone/challenges/${challenge.body.challengeId}/verify`,
        {
          body: { code: await latestCode(sinkDir, e164), client: 'mobile' },
        },
      );
    }
    const existing = await phoneSignIn('+1 202 555 0101', SYNTHETIC_PHONES.phoneCustomer.e164);
    expect(existing.status).toBe(200);
    expect(existing.body).toMatchObject({
      accountCreated: false,
      user: { id: SYNTHETIC_PHONES.phoneCustomer.userId },
    });

    const created = await phoneSignIn('+1 202 555 0120', '+12025550120');
    expect(created.status).toBe(200);
    expect(created.body.accountCreated).toBe(true);

    // An account that signed up with Google verified this number. A phone sign-in with it
    // may neither open that account nor create a second one.
    await pool.query(
      "INSERT INTO verified_phones (user_id, e164, verified_via, verified_at) VALUES ($1, '+12025550150', 'whatsapp_code', now())",
      [SYNTHETIC_PERSONAS['synthetic-owner-a'].userId],
    );
    const users = async () =>
      (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM users')).rows[0]?.n;
    const before = await users();
    const takeover = await phoneSignIn('+1 202 555 0150', '+12025550150');
    expect(takeover.status).toBe(409);
    expect(code(takeover)).toBe('phone_in_use');
    expect(takeover.body).not.toHaveProperty('accessToken');
    expect(await users()).toBe(before);
  });

  it('keeps a phone-only user from releasing the number they sign in with', async () => {
    const challenge = await api<{ challengeId: string }>(base, 'POST', '/v1/auth/phone/challenges', {
      body: { phone: '+12025550130' },
    });
    const session = await api<Session>(
      base,
      'POST',
      `/v1/auth/phone/challenges/${challenge.body.challengeId}/verify`,
      {
        body: { code: await latestCode(sinkDir, '+12025550130'), client: 'mobile' },
      },
    );
    const release = await api(base, 'DELETE', '/v1/me/phone', { token: session.body.accessToken });
    expect(release.status).toBe(409);
    expect(code(release)).toBe('phone_is_sign_in_identity');
  });

  it('applies the provider failure behavior to verification sends', async () => {
    const customer = await signIn('synthetic-customer-1');
    const quota = await requestCode(customer.accessToken, '+12025550190');
    expect(quota.status).toBe(503);
    expect(quota.body).toMatchObject({ code: 'verification_unavailable', retryAfterSeconds: 60 });
    const rejected = await requestCode(customer.accessToken, '+12025550192');
    expect(rejected.status).toBe(422);
    expect(code(rejected)).toBe('whatsapp_unreachable');
    const timeout = await requestCode(customer.accessToken, '+12025550191');
    expect(timeout.status).toBe(201);
    expect(timeout.body.delivery).toBe('uncertain');
    // Timed out after the provider acted: the code arrived and still works.
    const late = await requestCode(customer.accessToken, '+12025550193');
    expect(late.body.delivery).toBe('uncertain');
    const verify = await api(base, 'POST', `/v1/me/phone/challenges/${late.body.challengeId}/verify`, {
      token: customer.accessToken,
      body: { code: await latestCode(sinkDir, '+12025550193') },
    });
    expect(verify.status).toBe(200);
  });

  it('rate-limits verification sends per number', async () => {
    const customer = await signIn('synthetic-cashier-b');
    expect((await requestCode(customer.accessToken, '+12025550140')).status).toBe(201);
    const second = await requestCode(customer.accessToken, '+12025550140');
    expect(second.status).toBe(429);
    expect(second.body).toMatchObject({ code: 'rate_limited' });
    expect((second.body as unknown as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThan(0);
  });
});

describe('account linking', () => {
  it('links an identity the user proves, and refuses one that belongs to another account', async () => {
    const customer = await signIn('synthetic-customer-2');
    const linked = await api<{ alreadyLinked: boolean; identity: { method: string } }>(
      base,
      'POST',
      '/v1/me/identities',
      {
        token: customer.accessToken,
        body: { credential: credentialFor('synthetic-spare-facebook') },
      },
    );
    expect(linked.status).toBe(201);
    expect(linked.body).toMatchObject({ alreadyLinked: false, identity: { method: 'facebook' } });
    const again = await api(base, 'POST', '/v1/me/identities', {
      token: customer.accessToken,
      body: { credential: credentialFor('synthetic-spare-facebook') },
    });
    expect(again.body).toMatchObject({ alreadyLinked: true });
    // Signing in with the linked identity opens the same account.
    const viaSpare = await signIn('synthetic-spare-facebook');
    expect(viaSpare.user.id).toBe(SYNTHETIC_PERSONAS['synthetic-customer-2'].userId);

    const conflict = await api(base, 'POST', '/v1/me/identities', {
      token: customer.accessToken,
      body: { credential: credentialFor('synthetic-customer-1') },
    });
    expect(conflict.status).toBe(409);
    expect(code(conflict)).toBe('identity_linked_to_another_account');
    expect(await auditCount('identity.link_refused')).toBe(1);

    // Unlinking revokes the sessions opened with that identity; the last identity stays.
    const identities = await api<{ identities: { id: string; method: string }[] }>(base, 'GET', '/v1/me', {
      token: customer.accessToken,
    });
    const spare = identities.body.identities.find((identity) => identity.method === 'facebook');
    expect(
      (await api(base, 'DELETE', `/v1/me/identities/${spare?.id}`, { token: customer.accessToken })).status,
    ).toBe(204);
    expect((await api(base, 'GET', '/v1/session', { token: viaSpare.accessToken })).status).toBe(401);
    const last = await api(base, 'DELETE', '/v1/me/identities/00000000-0000-4000-8000-0000000f0007', {
      token: customer.accessToken,
    });
    expect(last.status).toBe(409);
    expect(code(last)).toBe('last_identity');
  });

  it('lets exactly one of two concurrent link attempts for the same identity succeed', async () => {
    const [first, second] = await Promise.all([signIn('synthetic-manager-a'), signIn('synthetic-cashier-b')]);
    const results = await Promise.all(
      [first, second].map((session, n) =>
        api(base, 'POST', '/v1/me/identities', {
          token: session.accessToken,
          // A new confirmation each: the one used in the test above stays used in every account (decision 77A).
          body: { credential: `${credentialFor('synthetic-spare-facebook')}.concurrent-${n}` },
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM linked_identities WHERE subject = 'synthetic-spare-facebook' AND unlinked_at IS NULL",
    );
    expect(rows[0]).toEqual({ n: 1 });
  });

  it('creates exactly one account when a new identity signs in concurrently', async () => {
    await pool.query(
      "UPDATE linked_identities SET unlinked_at = now() WHERE subject = 'synthetic-newcomer-1'",
    );
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        api<Session & { accountCreated: boolean }>(base, 'POST', '/v1/auth/sessions', {
          body: { credential: credentialFor('synthetic-newcomer-1'), client: 'mobile' },
        }),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(new Set(results.map((r) => r.body.user.id)).size).toBe(1);
    expect(results.filter((r) => r.body.accountCreated)).toHaveLength(1);
  });
});

describe('sign-in rate limit', () => {
  it('allows 30 sign-in attempts per address in ten minutes, then answers 429', async () => {
    const ip = '192.0.2.77';
    for (let i = 0; i < 30; i += 1) {
      const attempt = await api(base, 'POST', '/v1/auth/sessions', {
        ip,
        body: {
          credential: credentialFor(i % 2 ? 'synthetic-customer-1' : 'unknown-persona'),
          client: 'mobile',
        },
      });
      expect([201, 401]).toContain(attempt.status);
    }
    const blocked = await api(base, 'POST', '/v1/auth/sessions', {
      ip,
      body: { credential: credentialFor('synthetic-customer-1'), client: 'mobile' },
    });
    expect(blocked.status).toBe(429);
    expect(code(blocked)).toBe('rate_limited');
    // Another address is unaffected.
    expect(
      (
        await api(base, 'POST', '/v1/auth/sessions', {
          body: { credential: credentialFor('synthetic-customer-1'), client: 'mobile' },
        })
      ).status,
    ).toBe(201);
  });
});

describe('sign-in configuration endpoints', () => {
  it('describes the fake mode and lists the registered personas', async () => {
    const config = await api(base, 'GET', '/v1/auth/config');
    expect(config.body).toEqual({
      authMode: 'fake',
      methods: ['google', 'apple', 'facebook', 'phone'],
      apiPhoneSignIn: true,
    });
    const personas = await api<{ personas: { id: string }[] }>(base, 'GET', '/v1/auth/fake/personas');
    expect(personas.body.personas.map((p) => p.id).sort()).toEqual(Object.keys(SYNTHETIC_PERSONAS).sort());
  });
});
