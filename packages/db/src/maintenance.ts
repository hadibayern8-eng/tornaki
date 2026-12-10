import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';
import { ConfigError, fakesAllowed, type AppEnv } from '@tornaki/platform';
import { migrate, type MigrationResult } from './migrate.js';

function assertLocal(appEnv: AppEnv, action: string): void {
  if (!fakesAllowed(appEnv)) {
    throw new ConfigError(`Refusing to ${action} when APP_ENV=${appEnv}; allowed only in local and test`);
  }
}

/** Load synthetic fixtures. Seed files are idempotent, so running twice changes nothing. */
export async function seed(pool: pg.Pool, directory: string, appEnv: AppEnv): Promise<string[]> {
  assertLocal(appEnv, 'seed synthetic data');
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
  assertLocal(appEnv, 'reset the database');
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  const migration = await migrate(pool, dirs.migrations);
  const seeds = await seed(pool, dirs.seeds, appEnv);
  return { migration, seeds };
}
