#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { appEnvSchema, parseEnv } from '@tornaki/platform';
import { migrate } from './migrate.js';
import { reset, seed } from './maintenance.js';
import { createPool } from './pool.js';

/** Repository-relative defaults; containers override them with absolute paths. */
const repoDb = (folder: string) => fileURLToPath(new URL(`../../../db/${folder}`, import.meta.url));

const env = parseEnv(
  z.object({
    APP_ENV: appEnvSchema,
    DATABASE_URL: z.string().min(1),
    MIGRATIONS_DIR: z.string().default(repoDb('migrations')),
    SEEDS_DIR: z.string().default(repoDb('seeds')),
  }),
  process.env,
);

const commands = ['migrate', 'seed', 'reset'] as const;
const args = process.argv.slice(2);
const command = args[0];
const withSeed = args.includes('--seed');

if (!commands.includes(command as (typeof commands)[number])) {
  console.error(`Usage: tornaki-db <${commands.join('|')}> [--seed]`);
  process.exit(2);
}

// A one-off administrative process needs only one connection.
const pool = createPool({
  connectionString: env.DATABASE_URL,
  max: 1,
  applicationName: `tornaki-db-${command}`,
  statementTimeoutMs: 120_000,
});

try {
  if (command === 'migrate') {
    const result = await migrate(pool, env.MIGRATIONS_DIR);
    console.log(
      JSON.stringify({
        event: 'migrate',
        applied: result.applied,
        alreadyApplied: result.alreadyApplied,
        unknown: result.unknown,
      }),
    );
    if (withSeed) {
      const seeds = await seed(pool, env.SEEDS_DIR, env.APP_ENV);
      console.log(JSON.stringify({ event: 'seed', files: seeds }));
    }
  } else if (command === 'seed') {
    const seeds = await seed(pool, env.SEEDS_DIR, env.APP_ENV);
    console.log(JSON.stringify({ event: 'seed', files: seeds }));
  } else {
    const result = await reset(pool, { migrations: env.MIGRATIONS_DIR, seeds: env.SEEDS_DIR }, env.APP_ENV);
    console.log(JSON.stringify({ event: 'reset', applied: result.migration.applied, seeds: result.seeds }));
  }
} catch (error) {
  console.error(JSON.stringify({ event: `${command}_failed`, error: (error as Error).message }));
  process.exitCode = 1;
} finally {
  await pool.end();
}
