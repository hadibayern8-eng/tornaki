import pg from 'pg';
import { Kysely, PostgresDialect } from 'kysely';
import type { Database } from './schema.js';

/** The pool type, re-exported so that consumers do not depend on pg directly. */
export type DbPool = pg.Pool;

export interface PoolOptions {
  connectionString: string;
  /** Upper bound on connections this process may hold. Always set explicitly per process. */
  max: number;
  /** Shown in pg_stat_activity so connection use can be attributed to the API or worker. */
  applicationName: string;
  /** Fail a connection attempt instead of queueing forever. */
  connectionTimeoutMs?: number;
  /** Abort runaway statements so one request cannot hold a connection indefinitely. */
  statementTimeoutMs?: number;
  idleTimeoutMs?: number;
}

/**
 * A bounded pool. Each process gets its own fixed ceiling (see docs/decisions/0003)
 * so that background work cannot exhaust the connections that checkout needs.
 */
export function createPool(options: PoolOptions): pg.Pool {
  if (!Number.isInteger(options.max) || options.max < 1) {
    throw new Error('createPool: max must be a positive integer');
  }
  return new pg.Pool({
    connectionString: options.connectionString,
    max: options.max,
    application_name: options.applicationName,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? 5_000,
    idleTimeoutMillis: options.idleTimeoutMs ?? 30_000,
    statement_timeout: options.statementTimeoutMs ?? 15_000,
  });
}

/** Typed query builder over an existing pool. Closing the Kysely instance closes the pool. */
export function createDb(pool: pg.Pool): Kysely<Database> {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}

/**
 * A `date` column as "YYYY-MM-DD". pg parses dates to a Date at local midnight of this process,
 * so the local calendar fields are the stored date whatever the process time zone.
 */
export function localDateText(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}
