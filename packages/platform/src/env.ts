import { z } from 'zod';

/**
 * Deployment environment. Required, with no default, so that a deployment that
 * forgets to set it fails at startup instead of silently running as "local".
 */
export const appEnvSchema = z.enum(['local', 'test', 'staging', 'production']);
export type AppEnv = z.infer<typeof appEnvSchema>;

/** Environments where local fakes (auth, email, clock) may be switched on. */
export const FAKE_ALLOWED_ENVS: readonly AppEnv[] = ['local', 'test'];

export function fakesAllowed(appEnv: AppEnv): boolean {
  return FAKE_ALLOWED_ENVS.includes(appEnv);
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** Parse environment variables against a schema and report every problem at once. */
export function parseEnv<S extends z.ZodType>(schema: S, source: NodeJS.ProcessEnv): z.infer<S> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new ConfigError(`Invalid configuration: ${problems}`);
  }
  return result.data;
}

/** Positive integer read from an environment string. */
export const intFromEnv = (fallback: number, max: number) =>
  z.coerce.number().int().positive().max(max).default(fallback);
