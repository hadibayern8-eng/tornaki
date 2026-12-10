import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertDisposableDatabase, reset, seed, UnsafeTargetError } from '../src/maintenance.js';
import { createPool, type DbPool } from '../src/pool.js';

const pools: DbPool[] = [];
function poolFor(connectionString: string): { pool: DbPool; query: ReturnType<typeof vi.spyOn> } {
  // Creating a pool does not connect; a connection happens only on the first query.
  const pool = createPool({ connectionString, max: 1, applicationName: 'tornaki-guard-test' });
  pools.push(pool);
  const query = vi.spyOn(pool, 'query');
  return { pool, query };
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.end()));
});

const dirs = { migrations: 'unused', seeds: 'unused' };

describe('destructive operations refuse unsafe targets before any SQL runs', () => {
  it.each([
    [
      'a managed database host',
      'postgres://app:pw@tornaki-prod.abc123.eu-central-1.rds.amazonaws.com:5432/tornaki',
    ],
    ['a private network address', 'postgres://app:pw@10.0.4.12:5432/tornaki'],
    ['a look-alike host', 'postgres://app:pw@postgres.example.com:5432/tornaki_test'],
    ['a socket connection with no host', 'postgres:///tornaki_test'],
    [
      'a host override in the query string',
      'postgres://app:pw@127.0.0.1:5432/tornaki_test?host=db.example.com',
    ],
    ['a service override in the query string', 'postgres://app:pw@localhost/tornaki_test?service=prod'],
  ])('rejects %s', async (_label, connectionString) => {
    const { pool, query } = poolFor(connectionString);
    await expect(reset(pool, dirs, 'local')).rejects.toBeInstanceOf(UnsafeTargetError);
    await expect(seed(pool, 'unused', 'test')).rejects.toBeInstanceOf(UnsafeTargetError);
    expect(query).not.toHaveBeenCalled();
  });

  it.each(['staging', 'production'] as const)(
    'rejects APP_ENV=%s even for a local database',
    async (appEnv) => {
      const { pool, query } = poolFor('postgres://tornaki:pw@127.0.0.1:15432/tornaki_test');
      await expect(reset(pool, dirs, appEnv)).rejects.toThrow(/APP_ENV/);
      await expect(seed(pool, 'unused', appEnv)).rejects.toThrow(/APP_ENV/);
      expect(query).not.toHaveBeenCalled();
    },
  );

  it('rejects a pool without a connection string', async () => {
    const { pool, query } = poolFor('postgres://tornaki:pw@127.0.0.1/tornaki_test');
    pool.options.connectionString = undefined;
    await expect(assertDisposableDatabase(pool, 'test', 'reset')).rejects.toThrow(/no connection string/);
    expect(query).not.toHaveBeenCalled();
  });
});
