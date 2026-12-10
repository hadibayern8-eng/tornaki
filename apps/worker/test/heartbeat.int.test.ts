import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, migrate } from '@tornaki/db';
import { FakeClock } from '@tornaki/platform';
import {
  MIGRATIONS_DIR,
  dropSchema,
  startNode,
  testDatabaseUrl,
  testPool,
  waitFor,
} from '../../../tests/support/integration.js';
import { Heartbeat, heartbeatAgeMs } from '../src/heartbeat.js';

const pool = testPool();
const db = createDb(pool);

beforeAll(async () => {
  await dropSchema(pool);
  await migrate(pool, MIGRATIONS_DIR);
});

afterAll(async () => {
  await db.destroy();
});

describe('heartbeat with a fake clock', () => {
  it('records each beat at the injected time and counts beats', async () => {
    const clock = new FakeClock('2026-12-10T08:00:00.000Z');
    const heartbeat = new Heartbeat(db, clock, 'worker-fake-clock');

    const first = await heartbeat.beat();
    expect(first.beats).toBe(1);
    expect(first.lastBeatAt.toISOString()).toBe('2026-12-10T08:00:00.000Z');

    clock.advance(10_000);
    const second = await heartbeat.beat();
    expect(second.beats).toBe(2);
    expect(second.lastBeatAt.toISOString()).toBe('2026-12-10T08:00:10.000Z');

    clock.advance(5_000);
    expect(await heartbeatAgeMs(db, 'worker-fake-clock', clock.now())).toBe(5_000);
    expect(await heartbeatAgeMs(db, 'never-started', clock.now())).toBeNull();
  });

  it('restarts the beat count when a worker restarts under the same ID', async () => {
    const clock = new FakeClock('2026-12-10T09:00:00.000Z');
    await new Heartbeat(db, clock, 'worker-restart').beat();
    await new Heartbeat(db, clock, 'worker-restart').beat();
    clock.advance(1_000);
    const restarted = await new Heartbeat(db, clock, 'worker-restart').beat();
    expect(restarted.beats).toBe(1);
  });
});

describe('worker process', () => {
  it('beats repeatedly on its interval through the normal entry point', async () => {
    const worker = startNode('apps/worker/dist/main.js', {
      APP_ENV: 'test',
      DATABASE_URL: testDatabaseUrl(),
      WORKER_ID: 'worker-int-test',
      HEARTBEAT_INTERVAL_MS: '1000',
    });
    try {
      const beats = await waitFor(
        async () => {
          const { rows } = await pool.query<{ beats: string }>(
            "SELECT beats FROM worker_heartbeats WHERE worker_id = 'worker-int-test'",
          );
          const count = Number(rows[0]?.beats ?? 0);
          return count >= 3 ? count : undefined;
        },
        { what: `three heartbeats. Output:\n${worker.output()}` },
      );
      expect(beats).toBeGreaterThanOrEqual(3);
      expect(worker.output()).toContain('"event":"worker_heartbeat"');
    } finally {
      await worker.stop();
    }
  });

  it('refuses the local mailbox in production', async () => {
    const worker = startNode('apps/worker/dist/main.js', {
      APP_ENV: 'production',
      DATABASE_URL: testDatabaseUrl(),
      EMAIL_MODE: 'local',
    });
    expect(await worker.exited).toBe(1);
    expect(worker.output()).toContain('the local mailbox is not allowed');
  });
});
