import { hostname } from 'node:os';
import { z } from 'zod';
import { appEnvSchema, fakesAllowed, intFromEnv, parseEnv } from '@tornaki/platform';

export const workerConfigSchema = z
  .object({
    APP_ENV: appEnvSchema,
    DATABASE_URL: z.string().min(1),
    // Smaller than the API pool so background work cannot take checkout's connections.
    // See docs/decisions/0003-database-access-and-migrations.md.
    DB_POOL_MAX: intFromEnv(4, 20),
    // Stable per container (its hostname) so the healthcheck process can find the record.
    WORKER_ID: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,100}$/)
      .default(`worker-${hostname()}`),
    HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1_000).max(300_000).default(10_000),
    // Retention sweep of expired identity working records (apps/worker/src/housekeeping.ts).
    HOUSEKEEPING_INTERVAL_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(3_600_000),
    // local: write messages to LOCAL_MAILBOX_DIR. disabled: no email. Real provider: later phase.
    EMAIL_MODE: z.enum(['local', 'disabled']).default('disabled'),
    LOCAL_MAILBOX_DIR: z.string().default('.local/mailbox'),
  })
  .superRefine((config, ctx) => {
    if (config.EMAIL_MODE === 'local' && !fakesAllowed(config.APP_ENV)) {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_MODE'],
        message: `the local mailbox is not allowed when APP_ENV=${config.APP_ENV}`,
      });
    }
  });

export type WorkerConfig = z.infer<typeof workerConfigSchema>;

export function loadWorkerConfig(source: NodeJS.ProcessEnv = process.env): WorkerConfig {
  return parseEnv(workerConfigSchema, source);
}
