import { spawn, type ChildProcess } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TEST_DATABASES,
  assertDisposableDatabase,
  createPool,
  migrate,
  seed,
  type DbPool,
} from '@tornaki/db';

export const repoPath = (relative: string) => fileURLToPath(new URL(`../../${relative}`, import.meta.url));
/** Synthetic verification-code keys for tests only (refused outside local and test). */
export const TEST_CODE_KEYS = 'test-1:synthetic-test-only-verification-code-key-1';
export const MIGRATIONS_DIR = repoPath('db/migrations');
export const SEEDS_DIR = repoPath('db/seeds');

/** Integration tests need a real PostgreSQL. They fail rather than skip when it is missing. */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is not set. Start PostgreSQL (pnpm local:up) and see docs/operations/local-development.md.',
    );
  }
  return url;
}

export function testPool(max = 4): DbPool {
  return createPool({ connectionString: testDatabaseUrl(), max, applicationName: 'tornaki-tests' });
}

/** Empty the public schema. Only the local tornaki_test database is accepted. */
export async function dropSchema(pool: DbPool): Promise<void> {
  await assertDisposableDatabase(pool, 'test', 'empty a test database', TEST_DATABASES);
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
}

/** Empty the test database, apply every migration and load the synthetic fixtures. */
export async function resetTestDatabase(pool: DbPool): Promise<void> {
  await dropSchema(pool);
  await migrate(pool, MIGRATIONS_DIR);
  await seed(pool, SEEDS_DIR, 'test');
}

export interface ApiResult<T = Record<string, unknown>> {
  status: number;
  body: T;
  headers: Headers;
}

let ipCounter = 0;
/** A fresh documentation-range address (RFC 5737), so per-address limits do not interfere. */
export function nextTestIp(): string {
  ipCounter += 1;
  return `198.51.100.${(ipCounter % 250) + 1}`;
}

let operationCounter = 0;
/** A new operation's Idempotency-Key header (for example one shift start, ST-04). */
export function operationKey(): Record<string, string> {
  operationCounter += 1;
  return { 'idempotency-key': `test-op-${process.pid}-${Date.now()}-${operationCounter}` };
}

/**
 * Call the API. The API under test trusts one proxy hop, so X-Forwarded-For sets the client
 * address; each call gets its own address unless the test fixes one.
 */
export async function api<T = Record<string, unknown>>(
  base: string,
  method: string,
  path: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string>; ip?: string } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    'x-forwarded-for': options.ip ?? nextTestIp(),
    ...options.headers,
  };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : {}) as T, headers: response.headers };
}

/** The latest code the local WhatsApp fake delivered to a number. */
export async function latestCode(sinkDir: string, e164: string): Promise<string> {
  const prefix = `${e164.slice(1)}-`;
  const names = (await readdir(sinkDir).catch(() => [] as string[])).filter((name) =>
    name.startsWith(prefix),
  );
  const messages = await Promise.all(
    names.map(
      async (name) =>
        JSON.parse(await readFile(join(sinkDir, name), 'utf8')) as { code: string; deliveredAt: string },
    ),
  );
  messages.sort((a, b) => a.deliveredAt.localeCompare(b.deliveredAt));
  const code = messages.at(-1)?.code;
  if (!code) throw new Error(`No code delivered to ${e164} in ${sinkDir}`);
  return code;
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port')),
      );
    });
  });
}

export interface RunningProcess {
  child: ChildProcess;
  output: () => string;
  exited: Promise<number | null>;
  stop: () => Promise<number | null>;
}

/** Start a built entry point (for example apps/api/dist/main.js) with an explicit environment. */
export function startNode(script: string, env: Record<string, string>): RunningProcess {
  let output = '';
  const child = spawn(process.execPath, [repoPath(script)], {
    env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  return {
    child,
    output: () => output,
    exited,
    stop: async () => {
      if (child.exitCode === null) child.kill('SIGTERM');
      return exited;
    },
  };
}

export async function waitFor<T>(
  probe: () => Promise<T | undefined>,
  { timeoutMs = 30_000, intervalMs = 250, what = 'condition' } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value !== undefined) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out waiting for ${what}${lastError ? `: ${(lastError as Error).message}` : ''}`);
}
