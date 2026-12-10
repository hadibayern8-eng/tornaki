/**
 * Container healthcheck: exits 0 when this worker's last heartbeat is younger than three
 * intervals, 1 otherwise. Runs as a separate short-lived process inside the container.
 */
import { createDb, createPool } from '@tornaki/db';
import { SystemClock } from '@tornaki/platform';
import { loadWorkerConfig } from './config.js';
import { heartbeatAgeMs } from './heartbeat.js';

const config = loadWorkerConfig();
const db = createDb(
  createPool({
    connectionString: config.DATABASE_URL,
    max: 1,
    applicationName: 'tornaki-worker-healthcheck',
    connectionTimeoutMs: 3_000,
  }),
);

try {
  const age = await heartbeatAgeMs(db, config.WORKER_ID, new SystemClock().now());
  const healthy = age !== null && age < config.HEARTBEAT_INTERVAL_MS * 3;
  console.log(
    JSON.stringify({ event: 'worker_healthcheck', workerId: config.WORKER_ID, ageMs: age, healthy }),
  );
  process.exitCode = healthy ? 0 : 1;
} catch (error) {
  console.error(JSON.stringify({ event: 'worker_healthcheck_failed', error: (error as Error).message }));
  process.exitCode = 1;
} finally {
  await db.destroy();
}
