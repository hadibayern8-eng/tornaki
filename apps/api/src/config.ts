import { z } from 'zod';
import { appEnvSchema, fakesAllowed, intFromEnv, parseEnv } from '@tornaki/platform';

/**
 * AUTH_MODE:
 * - fake: synthetic personas for local development and tests. Refused outside local and test.
 * - disabled: every request is unauthenticated. The default, and the only mode a deployed
 *   environment can use until the real identity adapter arrives in phase 01.
 * There is no fallback between modes: a misconfigured mode stops the process at startup.
 */
export const authModeSchema = z.enum(['fake', 'disabled']);
export type AuthMode = z.infer<typeof authModeSchema>;

export const apiConfigSchema = z
  .object({
    APP_ENV: appEnvSchema,
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    DATABASE_URL: z.string().min(1),
    // Bounded pool per API process; see docs/decisions/0003-database-access-and-migrations.md.
    DB_POOL_MAX: intFromEnv(10, 50),
    AUTH_MODE: authModeSchema.default('disabled'),
  })
  .superRefine((config, ctx) => {
    if (config.AUTH_MODE === 'fake' && !fakesAllowed(config.APP_ENV)) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_MODE'],
        message: `fake authentication is not allowed when APP_ENV=${config.APP_ENV}`,
      });
    }
  });

export type ApiConfig = z.infer<typeof apiConfigSchema>;

export function loadApiConfig(source: NodeJS.ProcessEnv = process.env): ApiConfig {
  return parseEnv(apiConfigSchema, source);
}
