import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { TEST_DATABASES, assertDisposableDatabase, createPool, type DbPool } from '@tornaki/db';

export const repoPath = (relative: string) => fileURLToPath(new URL(`../../${relative}`, import.meta.url));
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
