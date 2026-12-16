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

/**
 * One dedicated connection for PostgreSQL LISTEN (phase 04 long-poll wake-ups; docs/decisions/0017).
 * It is outside every bounded pool and holds no transaction: one per API process, counted in the
 * connection budget (docs/decisions/0003). The caller connects, listens and reconnects.
 */
export interface ListenerClient {
  connect(): Promise<unknown>;
  query(text: string): Promise<unknown>;
  end(): Promise<void>;
  on(event: 'notification', listener: (message: { channel: string; payload?: string }) => void): unknown;
  on(event: 'error' | 'end', listener: (error?: Error) => void): unknown;
  removeAllListeners(): unknown;
}

export function createListenerClient(connectionString: string, applicationName: string): ListenerClient {
  return new pg.Client({
    connectionString,
    application_name: applicationName,
    connectionTimeoutMillis: 3_000,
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
  if (typeof value === 'string') {
    if (!/^\d{4}-\d{2}-\d{2}/.test(value)) throw new RangeError('Not a date-only value');
    return value.slice(0, 10);
  }
  if (Number.isNaN(value.getTime())) throw new RangeError('Not a valid date');
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

/** The largest integer JavaScript, JSON and the API carry exactly: 2^53 - 1. */
export const MAX_EXACT_INTEGER = Number.MAX_SAFE_INTEGER;

/**
 * A bigint column (pg returns int8 as a string) as an exact JavaScript integer. Throws, never
 * rounds, when the value is not an integer within ±(2^53 - 1): ledger quantities and balances are
 * bounded to that range in the database too (docs/decisions/0015).
 */
export function safeInteger(value: string | number | bigint): number {
  const big =
    typeof value === 'bigint'
      ? value
      : typeof value === 'number'
        ? Number.isInteger(value)
          ? BigInt(value)
          : null
        : /^-?\d{1,20}$/.test(value)
          ? BigInt(value)
          : null;
  if (big === null || big > BigInt(MAX_EXACT_INTEGER) || big < -BigInt(MAX_EXACT_INTEGER)) {
    throw new RangeError('Not an exact integer within ±(2^53 - 1)');
  }
  return Number(big);
}
