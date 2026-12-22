import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REQUIRED_SCHEMA_VERSION, migrate, readMigrations, seed } from '@tornaki/db';
import { readinessResponse } from '@tornaki/contracts';
import {
  MIGRATIONS_DIR,
  SEEDS_DIR,
  dropSchema,
  freePort,
  startNode,
  testDatabaseUrl,
  testPool,
  waitFor,
  type RunningProcess,
} from '../../../tests/support/integration.js';

const API = 'apps/api/dist/main.js';
const pool = testPool();

async function startApi(env: Record<string, string>): Promise<{ api: RunningProcess; base: string }> {
  const port = await freePort();
  const api = startNode(API, { PORT: String(port), ...env });
  const base = `http://127.0.0.1:${port}`;
  await waitFor(async () => ((await fetch(`${base}/v1/health/live`)).ok ? true : undefined), {
    what: `API on port ${port}. Output:\n${api.output()}`,
  });
  return { api, base };
}

afterAll(async () => {
  await pool.end();
});

describe('API with a migrated database (APP_ENV=test, AUTH_MODE=fake)', () => {
  let api: RunningProcess;
  let base: string;

  beforeAll(async () => {
    await dropSchema(pool);
    await migrate(pool, MIGRATIONS_DIR);
    ({ api, base } = await startApi({ APP_ENV: 'test', AUTH_MODE: 'fake', DATABASE_URL: testDatabaseUrl() }));
  });

  afterAll(async () => {
    await api?.stop();
  });

  it('reports ready only after checking the database and schema', async () => {
    const response = await fetch(`${base}/v1/health/ready`);
    expect(response.status).toBe(200);
    const body = readinessResponse.parse(await response.json());
    expect(body.status).toBe('ready');
    expect(body.checks.database.ok).toBe(true);
    const latest = (await readMigrations(MIGRATIONS_DIR)).at(-1)?.version;
    expect(REQUIRED_SCHEMA_VERSION).toBe('0013_returns_rewards_complaints');
    expect(body.checks.schema).toEqual({ ok: true, required: REQUIRED_SCHEMA_VERSION, applied: latest });
  });

  it('is not ready on a database that has only the phase 00 schema', async () => {
    await dropSchema(pool);
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-0001-'));
    await copyFile(join(MIGRATIONS_DIR, '0001_foundation.sql'), join(dir, '0001_foundation.sql'));
    await migrate(pool, dir);
    const response = await fetch(`${base}/v1/health/ready`);
    expect(response.status).toBe(503);
    expect(readinessResponse.parse(await response.json()).checks.schema).toEqual({
      ok: false,
      required: REQUIRED_SCHEMA_VERSION,
      applied: '0001_foundation',
    });
    await migrate(pool, MIGRATIONS_DIR);
    expect((await fetch(`${base}/v1/health/ready`)).status).toBe(200);
  });

  it('turns not ready when the schema is missing, and ready again after migrating', async () => {
    await dropSchema(pool);
    const missing = await fetch(`${base}/v1/health/ready`);
    expect(missing.status).toBe(503);
    expect(readinessResponse.parse(await missing.json()).checks.schema.ok).toBe(false);

    await migrate(pool, MIGRATIONS_DIR);
    expect((await fetch(`${base}/v1/health/ready`)).status).toBe(200);
  });

  it('signs a synthetic persona in to a platform session and rejects a missing or unknown token', async () => {
    await seed(pool, SEEDS_DIR, 'test');
    const signIn = await fetch(`${base}/v1/auth/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: ['fake', 'synthetic-owner-a'].join('-'), client: 'mobile' }),
    });
    expect(signIn.status).toBe(201);
    const issued = (await signIn.json()) as { accessToken: string };
    const ok = await fetch(`${base}/v1/session`, {
      headers: { authorization: `Bearer ${issued.accessToken}` },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      displayName: 'Synthetic Owner A',
      authMode: 'fake',
      mfaVerified: false,
    });

    expect((await fetch(`${base}/v1/session`)).status).toBe(401);
    const unknown = await fetch(`${base}/v1/session`, { headers: { authorization: 'Bearer tka_unknown' } });
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toMatchObject({ code: 'unauthenticated' });
  });
});

describe('API when the database is unreachable', () => {
  it('stays live but reports not ready with a sanitized error', async () => {
    const closedPort = await freePort();
    const { api, base } = await startApi({
      APP_ENV: 'test',
      DATABASE_URL: `postgres://nobody:secret@127.0.0.1:${closedPort}/none`,
    });
    try {
      const response = await fetch(`${base}/v1/health/ready`);
      expect(response.status).toBe(503);
      const text = await response.text();
      expect(text).not.toContain('secret');
      expect(readinessResponse.parse(JSON.parse(text)).checks.database.ok).toBe(false);
    } finally {
      await api.stop();
    }
  });
});

describe('fake authentication guard', () => {
  for (const appEnv of ['production', 'staging']) {
    it(`refuses to start with AUTH_MODE=fake when APP_ENV=${appEnv}`, async () => {
      const api = startNode(API, {
        PORT: String(await freePort()),
        APP_ENV: appEnv,
        AUTH_MODE: 'fake',
        DATABASE_URL: testDatabaseUrl(),
      });
      expect(await api.exited).toBe(1);
      expect(api.output()).toContain('fake authentication is not allowed');
    });
  }

  it('refuses to start when APP_ENV is missing', async () => {
    const api = startNode(API, { PORT: String(await freePort()), DATABASE_URL: testDatabaseUrl() });
    expect(await api.exited).toBe(1);
    expect(api.output()).toContain('api_config_invalid');
  });

  it.each([
    ['WHATSAPP_MODE', 'production'],
    ['MFA_MODE', 'staging'],
  ])('refuses to start with %s=fake when APP_ENV=%s', async (key, appEnv) => {
    const api = startNode(API, {
      PORT: String(await freePort()),
      APP_ENV: appEnv,
      [key]: 'fake',
      DATABASE_URL: testDatabaseUrl(),
    });
    expect(await api.exited).toBe(1);
    expect(api.output()).toContain('api_config_invalid');
  });

  const fakeCredential = ['fake', 'synthetic-owner-a'].join('-');

  async function signInStatus(base: string): Promise<number> {
    const response = await fetch(`${base}/v1/auth/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ credential: fakeCredential, client: 'mobile' }),
    });
    return response.status;
  }

  it('does not fall back to fake personas in production with auth disabled', async () => {
    await migrate(pool, MIGRATIONS_DIR);
    const { api, base } = await startApi({
      APP_ENV: 'production',
      AUTH_MODE: 'disabled',
      DATABASE_URL: testDatabaseUrl(),
    });
    try {
      expect(await signInStatus(base)).toBe(401);
      expect((await fetch(`${base}/v1/auth/fake/personas`)).status).toBe(404);
      expect(await (await fetch(`${base}/v1/auth/config`)).json()).toEqual({
        authMode: 'disabled',
        methods: [],
        apiPhoneSignIn: false,
      });
    } finally {
      await api.stop();
    }
  });

  it.each([
    ['missing', { AUTH_MODE: 'cognito' }],
    [
      'with no app clients',
      {
        AUTH_MODE: 'cognito',
        COGNITO_REGION: 'eu-central-1',
        COGNITO_USER_POOL_ID: 'eu-central-1_Synthetic01',
      },
    ],
    [
      'with a pool from another region',
      {
        AUTH_MODE: 'cognito',
        COGNITO_REGION: 'eu-central-1',
        COGNITO_USER_POOL_ID: 'eu-west-1_Synthetic01',
        COGNITO_CLIENT_IDS: 'syntheticwebclient01',
      },
    ],
  ])('refuses to start in production when the Cognito configuration is %s', async (_label, env) => {
    const api = startNode(API, {
      PORT: String(await freePort()),
      APP_ENV: 'production',
      DATABASE_URL: testDatabaseUrl(),
      ...env,
    });
    expect(await api.exited).toBe(1);
    expect(api.output()).toContain('api_config_invalid');
    expect(api.output()).toContain('COGNITO');
  });

  it('with a valid Cognito configuration, rejects a fake credential and offers no fake endpoints', async () => {
    const { api, base } = await startApi({
      APP_ENV: 'production',
      AUTH_MODE: 'cognito',
      COGNITO_REGION: 'eu-central-1',
      COGNITO_USER_POOL_ID: 'eu-central-1_Synthetic01',
      COGNITO_CLIENT_IDS: 'syntheticwebclient01',
      DATABASE_URL: testDatabaseUrl(),
    });
    try {
      expect(await signInStatus(base)).toBe(401);
      expect((await fetch(`${base}/v1/auth/fake/personas`)).status).toBe(404);
      const phone = await fetch(`${base}/v1/auth/phone/challenges`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: '+12025550101' }),
      });
      expect(phone.status).toBe(404);
    } finally {
      await api.stop();
    }
  });
});
