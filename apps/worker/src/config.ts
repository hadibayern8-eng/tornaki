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
    // Phase 02 billing loop: callbacks, renewals, retries, lookups, grace limits, reminders, outbox.
    BILLING_INTERVAL_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(30_000),
    // Phase 04 checkout sweeps (QR, pending-claim and parking expiry) and reward-ready notices.
    CHECKOUT_INTERVAL_MS: z.coerce.number().int().min(500).max(300_000).default(5_000),
    PAYMENT_GATEWAY_MODE: z.enum(['fake', 'disabled']).default('disabled'),
    LOCAL_GATEWAY_DIR: z.string().min(1).default('.local/gateway'),
    PAYMENT_WEBHOOK_SECRET: z.string().optional(),
    AUTO_RENEWAL: z.enum(['enabled', 'disabled']).default('disabled'),
    // Accounting sink (Odoo candidate): fake writes local files; disabled leaves events pending.
    ACCOUNTING_MODE: z.enum(['fake', 'disabled']).default('disabled'),
    LOCAL_ACCOUNTING_DIR: z.string().min(1).default('.local/accounting'),
    // WhatsApp billing notices for opted-in retailers: fake writes local files; disabled skips them.
    WHATSAPP_NOTICE_MODE: z.enum(['fake', 'disabled']).default('disabled'),
    LOCAL_NOTICE_DIR: z.string().min(1).default('.local/notices'),
  })
  .superRefine((config, ctx) => {
    const local = fakesAllowed(config.APP_ENV);
    for (const key of ['PAYMENT_GATEWAY_MODE', 'ACCOUNTING_MODE', 'WHATSAPP_NOTICE_MODE'] as const) {
      if (config[key] === 'fake' && !local) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `fake ${key} is not allowed when APP_ENV=${config.APP_ENV}`,
        });
      }
    }
    if (config.PAYMENT_GATEWAY_MODE !== 'disabled' && (config.PAYMENT_WEBHOOK_SECRET ?? '').length < 32) {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_WEBHOOK_SECRET'],
        message: 'required (at least 32 characters) unless the gateway is disabled',
      });
    }
    if (config.AUTO_RENEWAL === 'enabled' && config.PAYMENT_GATEWAY_MODE !== 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTO_RENEWAL'],
        message: 'automatic renewal needs a qualified stored-card gateway',
      });
    }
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
