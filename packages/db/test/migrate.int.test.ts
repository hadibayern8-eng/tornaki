import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MIGRATIONS_DIR,
  SEEDS_DIR,
  dropSchema,
  testDatabaseUrl,
  testPool,
} from '../../../tests/support/integration.js';
import { SYNTHETIC_COUNTS, SYNTHETIC_TENANTS } from '../src/fixtures.js';
import { UnsafeTargetError, reset, seed } from '../src/maintenance.js';
import { MigrationError, migrate, readMigrations } from '../src/migrate.js';
import { createPool } from '../src/pool.js';

const pool = testPool(6);

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await dropSchema(pool);
});

describe('migrations', () => {
  it('apply on an empty database and are a no-op the second time', async () => {
    const shipped = (await readMigrations(MIGRATIONS_DIR)).map((file) => file.version);
    expect(shipped.length).toBeGreaterThan(0);
    const first = await migrate(pool, MIGRATIONS_DIR);
    expect(first.applied).toEqual(shipped);

    const second = await migrate(pool, MIGRATIONS_DIR);
    expect(second.applied).toEqual([]);
    expect(second.alreadyApplied).toEqual(shipped);

    const { rows } = await pool.query('SELECT version FROM schema_migrations ORDER BY version');
    expect(rows.map((row) => row.version)).toEqual(shipped);
  });

  it('apply every shipped migration in order on a clean database, then only a newly added one', async () => {
    const shipped = (await readMigrations(MIGRATIONS_DIR)).map((file) => file.version);
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-migrations-'));
    try {
      await cp(MIGRATIONS_DIR, dir, { recursive: true });
      const nextNumber = String(Number(shipped.at(-1)?.slice(0, 4) ?? '0') + 1).padStart(4, '0');
      const extra = `${nextNumber}_test_extra`;
      await writeFile(join(dir, `${extra}.sql`), 'CREATE TABLE test_extra (id int PRIMARY KEY);');
      const both = [...shipped, extra];

      // Clean database: every file applies, in order; a second run applies none.
      const first = await migrate(pool, dir);
      expect(first.applied).toEqual(both);
      const second = await migrate(pool, dir);
      expect(second.applied).toEqual([]);
      expect(second.alreadyApplied).toEqual(both);

      // A database at the shipped version receives only the new file.
      await dropSchema(pool);
      expect((await migrate(pool, MIGRATIONS_DIR)).applied).toEqual(shipped);
      const incremental = await migrate(pool, dir);
      expect(incremental.applied).toEqual([extra]);
      expect(incremental.alreadyApplied).toEqual(shipped);

      // The older release still runs against the newer schema and reports the unknown version.
      const older = await migrate(pool, MIGRATIONS_DIR);
      expect(older.applied).toEqual([]);
      expect(older.unknown).toEqual([extra]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('apply exactly once when two runners start together', async () => {
    const [a, b] = await Promise.all([migrate(pool, MIGRATIONS_DIR), migrate(pool, MIGRATIONS_DIR)]);
    const shipped = (await readMigrations(MIGRATIONS_DIR)).map((file) => file.version);
    expect([...a.applied, ...b.applied].sort()).toEqual(shipped);
  });

  it('refuse to continue when an applied migration file was edited', async () => {
    await migrate(pool, MIGRATIONS_DIR);
    const copy = await mkdtemp(join(tmpdir(), 'tornaki-migrations-'));
    try {
      await cp(MIGRATIONS_DIR, copy, { recursive: true });
      const [name = ''] = await readdir(copy);
      const file = join(copy, name);
      await writeFile(file, `${await readFile(file, 'utf8')}\n-- edited after apply\n`);
      await expect(migrate(pool, copy)).rejects.toBeInstanceOf(MigrationError);
    } finally {
      await rm(copy, { recursive: true, force: true });
    }
  });

  it('roll back a failing migration without recording it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-migrations-'));
    try {
      await writeFile(
        join(dir, '0001_broken.sql'),
        'CREATE TABLE half_done (id int);\nSELECT * FROM missing_table;',
      );
      await expect(migrate(pool, dir)).rejects.toThrow(/0001_broken failed/);
      const { rows } = await pool.query("SELECT to_regclass('public.half_done') AS t");
      expect(rows[0].t).toBeNull();
      const recorded = await pool.query('SELECT count(*)::int AS n FROM schema_migrations');
      expect(recorded.rows[0].n).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('create the phase 00 partial indexes for due jobs and unpublished outbox', async () => {
    await migrate(pool, MIGRATIONS_DIR);
    const { rows } = await pool.query<{ indexname: string; indexdef: string }>(
      "SELECT indexname, indexdef FROM pg_indexes WHERE indexname IN ('jobs_due_idx', 'outbox_unpublished_idx')",
    );
    const byName = Object.fromEntries(rows.map((row) => [row.indexname, row.indexdef]));
    expect(byName.jobs_due_idx).toMatch(/WHERE \(status = 'queued'::text\)/);
    expect(byName.outbox_unpublished_idx).toMatch(/WHERE \(published_at IS NULL\)/);
  });
});

describe('synthetic tenant fixtures', () => {
  it('seed two retailers with shops of different brands, idempotently', async () => {
    await migrate(pool, MIGRATIONS_DIR);
    await seed(pool, SEEDS_DIR, 'test');
    await seed(pool, SEEDS_DIR, 'test');

    const counts = await pool.query(
      `SELECT (SELECT count(*)::int FROM retailers WHERE is_synthetic) AS retailers,
              (SELECT count(*)::int FROM brands) AS brands,
              (SELECT count(*)::int FROM shops) AS shops`,
    );
    expect(counts.rows[0]).toEqual(SYNTHETIC_COUNTS);

    const shop = SYNTHETIC_TENANTS.retailerB.brands.harborPages.shops.one;
    const { rows } = await pool.query('SELECT name, retailer_id FROM shops WHERE id = $1', [shop.id]);
    expect(rows[0]).toEqual({ name: shop.name, retailer_id: SYNTHETIC_TENANTS.retailerB.id });
  });

  it('reject a shop whose brand belongs to another retailer', async () => {
    await migrate(pool, MIGRATIONS_DIR);
    await seed(pool, SEEDS_DIR, 'test');
    await expect(
      pool.query(
        "INSERT INTO shops (retailer_id, brand_id, name, time_zone) VALUES ($1, $2, 'x', 'Asia/Beirut')",
        [SYNTHETIC_TENANTS.retailerB.id, SYNTHETIC_TENANTS.retailerA.brands.cedarCup.id],
      ),
    ).rejects.toThrow(/shops_brand_fkey/);
  });

  it('refuse to seed, reset or empty a database that is not on the allowlist, before any destructive SQL', async () => {
    // The server's "postgres" maintenance database: local host, valid credentials, wrong target.
    const url = new URL(testDatabaseUrl());
    url.pathname = '/postgres';
    const other = createPool({
      connectionString: url.toString(),
      max: 1,
      applicationName: 'tornaki-guard-test',
    });
    try {
      await other.query('CREATE TABLE IF NOT EXISTS tornaki_guard_sentinel (id int)');
      const statements: string[] = [];
      const original = other.query.bind(other) as (sql: string, ...rest: unknown[]) => Promise<unknown>;
      vi.spyOn(other, 'query').mockImplementation(((sql: string, ...rest: unknown[]) => {
        statements.push(sql);
        return original(sql, ...rest);
      }) as never);

      await expect(reset(other, { migrations: MIGRATIONS_DIR, seeds: SEEDS_DIR }, 'local')).rejects.toThrow(
        /database "postgres" is not in the permitted list/,
      );
      await expect(seed(other, SEEDS_DIR, 'test')).rejects.toBeInstanceOf(UnsafeTargetError);
      await expect(dropSchema(other)).rejects.toThrow(/not in the permitted list \(tornaki_test\)/);

      // Only the read-only identity check ran; no DROP, CREATE or INSERT reached the server.
      expect(statements).toEqual(Array(3).fill('SELECT current_database() AS name'));
      vi.restoreAllMocks();
      const { rows } = await other.query(
        "SELECT to_regclass('public.tornaki_guard_sentinel') IS NOT NULL AS kept",
      );
      expect(rows[0].kept).toBe(true);
    } finally {
      vi.restoreAllMocks();
      await other.query('DROP TABLE IF EXISTS tornaki_guard_sentinel');
      await other.end();
    }
  });

  it('refuse to seed or reset outside local and test', async () => {
    await expect(seed(pool, SEEDS_DIR, 'production')).rejects.toThrow(/Refusing/);
    await expect(reset(pool, { migrations: MIGRATIONS_DIR, seeds: SEEDS_DIR }, 'staging')).rejects.toThrow(
      /Refusing/,
    );
  });
});
