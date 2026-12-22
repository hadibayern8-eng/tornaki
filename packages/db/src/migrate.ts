import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';

/**
 * Lowest schema version the current API and worker need. A database at this
 * version or later (compatible additions only) is acceptable to readiness.
 */
export const REQUIRED_SCHEMA_VERSION = '0013_returns_rewards_complaints';

/** Arbitrary constant key for the session advisory lock that serializes migration runs. */
const MIGRATION_LOCK_KEY = 7_340_001;

const FILE_PATTERN = /^(\d{4}_[a-z0-9_]+)\.sql$/;

export interface MigrationFile {
  version: string;
  checksum: string;
  sql: string;
}

export interface MigrationResult {
  applied: string[];
  alreadyApplied: string[];
  /** Versions recorded in the database that this release does not ship (a newer release ran). */
  unknown: string[];
}

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

/** Line endings are normalized so a Windows checkout produces the same checksum as CI. */
export function checksumOf(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

export async function readMigrations(directory: string): Promise<MigrationFile[]> {
  const names = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
  const files: MigrationFile[] = [];
  for (const name of names) {
    const match = FILE_PATTERN.exec(name);
    if (!match?.[1]) {
      throw new MigrationError(`Migration file "${name}" must be named NNNN_lower_snake.sql`);
    }
    const sql = await readFile(join(directory, name), 'utf8');
    files.push({ version: match[1], checksum: checksumOf(sql), sql });
  }
  const versions = files.map((file) => file.version.slice(0, 4));
  if (new Set(versions).size !== versions.length) {
    throw new MigrationError('Two migration files share the same number');
  }
  return files;
}

/**
 * Apply pending migrations in order. Safe to run repeatedly and concurrently:
 * an advisory lock serializes runners, each file commits in its own transaction
 * together with its schema_migrations row, and an applied file whose content has
 * changed stops the run instead of being re-applied.
 */
export async function migrate(pool: pg.Pool, directory: string): Promise<MigrationResult> {
  const files = await readMigrations(directory);
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version    text PRIMARY KEY,
          checksum   text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        )`);
      const { rows } = await client.query<{ version: string; checksum: string }>(
        'SELECT version, checksum FROM schema_migrations ORDER BY version',
      );
      const recorded = new Map(rows.map((row) => [row.version, row.checksum]));
      const shipped = new Set(files.map((file) => file.version));
      const result: MigrationResult = {
        applied: [],
        alreadyApplied: [],
        unknown: rows.map((row) => row.version).filter((version) => !shipped.has(version)),
      };

      for (const file of files) {
        const existing = recorded.get(file.version);
        if (existing !== undefined) {
          if (existing !== file.checksum) {
            throw new MigrationError(
              `Migration ${file.version} was changed after it was applied. ` +
                'Write a new migration instead of editing an applied one.',
            );
          }
          result.alreadyApplied.push(file.version);
          continue;
        }
        await client.query('BEGIN');
        try {
          await client.query(file.sql);
          await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [
            file.version,
            file.checksum,
          ]);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw new MigrationError(`Migration ${file.version} failed: ${(error as Error).message}`);
        }
        result.applied.push(file.version);
      }
      return result;
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}

/** Applied versions in order; empty on a database that was never migrated. */
export async function appliedVersions(pool: pg.Pool): Promise<string[]> {
  const exists = await pool.query<{ present: boolean }>(
    "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS present",
  );
  if (!exists.rows[0]?.present) return [];
  const { rows } = await pool.query<{ version: string }>(
    'SELECT version FROM schema_migrations ORDER BY version',
  );
  return rows.map((row) => row.version);
}
