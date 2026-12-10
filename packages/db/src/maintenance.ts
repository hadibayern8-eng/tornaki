import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';
import { ConfigError, fakesAllowed, type AppEnv } from '@tornaki/platform';
import { migrate, type MigrationResult } from './migrate.js';

/**
 * Databases that seed and reset may write to: the local Compose database and the
 * integration-test database. Anything else is refused, whatever APP_ENV says.
 */
export const DISPOSABLE_DATABASES: readonly string[] = ['tornaki', 'tornaki_test'];

/** The only database integration tests may empty. */
export const TEST_DATABASES: readonly string[] = ['tornaki_test'];

/**
 * Hosts accepted for destructive operations: loopback, and "postgres", the service name
 * of the local Compose database. Managed or remote databases never match.
 */
export const DISPOSABLE_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1', '[::1]', 'postgres'];

export class UnsafeTargetError extends ConfigError {
  constructor(action: string, reason: string) {
    super(`Refusing to ${action}: ${reason}`);
    this.name = 'UnsafeTargetError';
  }
}

/**
 * Establish that the pool points at a permitted disposable database before any destructive
 * or fixture SQL runs. Three independent checks, all required:
 * 1. APP_ENV is local or test.
 * 2. The connection string names a disposable host explicitly (checked without connecting).
 * 3. The server reports a current_database() on the allowlist (a read-only query).
 */
export async function assertDisposableDatabase(
  pool: pg.Pool,
  appEnv: AppEnv,
  action: string,
  allowedDatabases: readonly string[] = DISPOSABLE_DATABASES,
): Promise<void> {
  if (!fakesAllowed(appEnv)) {
    throw new UnsafeTargetError(action, `APP_ENV=${appEnv}; allowed only in local and test`);
  }

  const connectionString = pool.options.connectionString;
  if (!connectionString) {
    throw new UnsafeTargetError(action, 'the pool has no connection string naming its host');
  }
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new UnsafeTargetError(action, 'the connection string is not a valid URL');
  }
  // libpq-style overrides could redirect the connection away from the host checked below.
  for (const override of ['host', 'hostaddr', 'service']) {
    if (url.searchParams.has(override)) {
      throw new UnsafeTargetError(action, `the connection string overrides "${override}"`);
    }
  }
  if (!DISPOSABLE_HOSTS.includes(url.hostname)) {
    throw new UnsafeTargetError(
      action,
      `host "${url.hostname || '(none)'}" is not a local disposable database host`,
    );
  }

  const { rows } = await pool.query<{ name: string }>('SELECT current_database() AS name');
  const name = rows[0]?.name;
  if (!name || !allowedDatabases.includes(name)) {
    throw new UnsafeTargetError(
      action,
      `database "${name ?? '(unknown)'}" is not in the permitted list (${allowedDatabases.join(', ')})`,
    );
  }
}

/** Load synthetic fixtures. Seed files are idempotent, so running twice changes nothing. */
export async function seed(pool: pg.Pool, directory: string, appEnv: AppEnv): Promise<string[]> {
  await assertDisposableDatabase(pool, appEnv, 'seed synthetic data');
  const names = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
  for (const name of names) {
    const sql = await readFile(join(directory, name), 'utf8');
    await pool.query(sql);
  }
  return names;
}

/** Drop every object in the public schema, then migrate and seed. Local and test only. */
export async function reset(
  pool: pg.Pool,
  dirs: { migrations: string; seeds: string },
  appEnv: AppEnv,
): Promise<{ migration: MigrationResult; seeds: string[] }> {
  await assertDisposableDatabase(pool, appEnv, 'reset the database');
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  const migration = await migrate(pool, dirs.migrations);
  const seeds = await seed(pool, dirs.seeds, appEnv);
  return { migration, seeds };
}
