import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CODE_SINK_DIR, MAILBOX_DIR } from './paths';

/**
 * Reset the disposable test database and load the synthetic fixtures before the journeys,
 * and empty the local code sink so no code from an earlier run can be read by mistake.
 */
export default function globalSetup(): void {
  rmSync(CODE_SINK_DIR, { recursive: true, force: true });
  mkdirSync(CODE_SINK_DIR, { recursive: true });
  rmSync(MAILBOX_DIR, { recursive: true, force: true });
  mkdirSync(MAILBOX_DIR, { recursive: true });
  const cli = fileURLToPath(new URL('../../../packages/db/dist/cli.js', import.meta.url));
  execFileSync(process.execPath, [cli, 'reset'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      APP_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      MIGRATIONS_DIR: fileURLToPath(new URL('../../../db/migrations', import.meta.url)),
      SEEDS_DIR: fileURLToPath(new URL('../../../db/seeds', import.meta.url)),
    },
  });
}
