import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@tornaki/db';
import { readinessResponse } from '@tornaki/contracts';
import {
  MIGRATIONS_DIR,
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
    expect(body.checks.schema).toEqual({ ok: true, required: '0001_foundation', applied: '0001_foundation' });
  });

  it('turns not ready when the schema is missing, and ready again after migrating', async () => {
    await dropSchema(pool);
    const missing = await fetch(`${base}/v1/health/ready`);
    expect(missing.status).toBe(503);
    expect(readinessResponse.parse(await missing.json()).checks.schema.ok).toBe(false);

    await migrate(pool, MIGRATIONS_DIR);
    expect((await fetch(`${base}/v1/health/ready`)).status).toBe(200);
  });

  it('authenticates a synthetic persona and rejects a missing or unknown token', async () => {
    const ok = await fetch(`${base}/v1/session`, {
      headers: { authorization: 'Bearer fake-synthetic-owner-a' },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      subject: 'synthetic-owner-a',
      displayName: 'Synthetic Owner A',
      authMode: 'fake',
    });

    expect((await fetch(`${base}/v1/session`)).status).toBe(401);
    const unknown = await fetch(`${base}/v1/session`, { headers: { authorization: 'Bearer fake-nobody' } });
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

  it('does not fall back to fake personas in production with auth disabled', async () => {
    await migrate(pool, MIGRATIONS_DIR);
    const { api, base } = await startApi({
      APP_ENV: 'production',
      AUTH_MODE: 'disabled',
      DATABASE_URL: testDatabaseUrl(),
    });
    try {
      const response = await fetch(`${base}/v1/session`, {
        headers: { authorization: 'Bearer fake-synthetic-owner-a' },
      });
      expect(response.status).toBe(401);
    } finally {
      await api.stop();
    }
  });
});
