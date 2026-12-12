import { z } from 'zod';
import { appEnvSchema, fakesAllowed, intFromEnv, parseEnv } from '@tornaki/platform';
import { CODE_KEY_PROBLEM_TEXT, VerificationCodeKeyring, codeKeyProblems } from './identity/code-keys.js';

/**
 * AUTH_MODE selects the identity provider that verifies sign-in credentials:
 * - fake: registered synthetic personas and the local phone challenge. Local and test only.
 * - cognito: Amazon Cognito ID tokens, verified against the configured user pool and app
 *   clients. Every COGNITO_* variable is required and validated; nothing is defaulted.
 * - disabled: no sign-in at all. The default.
 * There is no fallback between modes: a missing or invalid configuration stops the
 * process at startup. Sessions are always the platform's own, whatever the provider.
 */
export const authModeSchema = z.enum(['fake', 'cognito', 'disabled']);
export type AuthMode = z.infer<typeof authModeSchema>;

const COGNITO_REGION = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const COGNITO_POOL_ID = /^[a-z]{2}(-gov)?-[a-z]+-\d_[0-9A-Za-z]{1,55}$/;
const COGNITO_CLIENT_ID = /^[0-9a-z]{1,128}$/;

const csv = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

export const apiConfigSchema = z
  .object({
    APP_ENV: appEnvSchema,
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    DATABASE_URL: z.string().min(1),
    // Bounded pool per API process; see docs/decisions/0003-database-access-and-migrations.md.
    DB_POOL_MAX: intFromEnv(10, 50),
    AUTH_MODE: authModeSchema.default('disabled'),
    COGNITO_REGION: z.string().regex(COGNITO_REGION).optional(),
    COGNITO_USER_POOL_ID: z.string().regex(COGNITO_POOL_ID).optional(),
    COGNITO_CLIENT_IDS: csv,
    // WhatsApp authentication codes: fake (local code sink, synthetic numbers only) or disabled.
    WHATSAPP_MODE: z.enum(['fake', 'disabled']).default('disabled'),
    LOCAL_CODE_SINK_DIR: z.string().min(1).default('.local/codes'),
    // Keys for keyed verification-code digests (identity/code-keys.ts). Required whenever
    // codes can be sent; no default exists, so a missing key stops the process.
    VERIFICATION_CODE_KEYS: z.string().optional(),
    // MFA and recovery adapter: fake (local and test) or disabled. Disabled denies every
    // action that needs MFA, such as the owner's privileged actions.
    MFA_MODE: z.enum(['fake', 'disabled']).default('disabled'),
    // Browser origins allowed to call the API with cookies. Empty: no CORS at all.
    CORS_ORIGINS: csv,
    // Reverse proxies in front of the API whose X-Forwarded-For is trusted (0 locally).
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    // Phase 02. Payment gateway: fake (local synthetic gateway, local and test only) or disabled.
    // The NetCommerce adapter is built only after its written terms and sandbox tests.
    PAYMENT_GATEWAY_MODE: z.enum(['fake', 'disabled']).default('disabled'),
    LOCAL_GATEWAY_DIR: z.string().min(1).default('.local/gateway'),
    // Shared secret that verifies gateway callbacks. Required unless the gateway is disabled.
    PAYMENT_WEBHOOK_SECRET: z.string().optional(),
    // Automatic (stored-card) renewal: offered only where the gateway qualifies. Disabled by default.
    AUTO_RENEWAL: z.enum(['enabled', 'disabled']).default('disabled'),
    // Private verification evidence: local folder (local and test only) or disabled.
    EVIDENCE_STORE_MODE: z.enum(['local', 'disabled']).default('disabled'),
    LOCAL_EVIDENCE_DIR: z.string().min(1).default('.local/evidence'),
    // Malware scanning of quarantined uploads: fake (local and test only) or disabled.
    MALWARE_SCAN_MODE: z.enum(['fake', 'disabled']).default('disabled'),
    // Phase 03: contact-email codes. local writes messages to LOCAL_MAILBOX_DIR; disabled sends nothing.
    EMAIL_MODE: z.enum(['local', 'disabled']).default('disabled'),
    LOCAL_MAILBOX_DIR: z.string().min(1).default('.local/mailbox'),
    // Where hosted checkout returns the retailer, and where the fake hosted page lives.
    PUBLIC_WEB_BASE_URL: z.string().url().default('http://localhost:3001'),
    API_PUBLIC_BASE_URL: z.string().url().default('http://127.0.0.1:3000'),
  })
  .superRefine((config, ctx) => {
    const local = fakesAllowed(config.APP_ENV);
    if (config.PAYMENT_GATEWAY_MODE === 'fake' && !local) {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_GATEWAY_MODE'],
        message: `fake gateway is not allowed when APP_ENV=${config.APP_ENV}`,
      });
    }
    if (config.EMAIL_MODE === 'local' && !config.VERIFICATION_CODE_KEYS) {
      ctx.addIssue({
        code: 'custom',
        path: ['VERIFICATION_CODE_KEYS'],
        message: 'required when EMAIL_MODE=local (contact-email codes are stored as keyed digests)',
      });
    }
    for (const [key, value] of [
      ['EVIDENCE_STORE_MODE', config.EVIDENCE_STORE_MODE === 'local'],
      ['MALWARE_SCAN_MODE', config.MALWARE_SCAN_MODE === 'fake'],
      ['EMAIL_MODE', config.EMAIL_MODE === 'local'],
    ] as const) {
      if (value && !local)
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `local ${key} is not allowed when APP_ENV=${config.APP_ENV}`,
        });
    }
    if (config.PAYMENT_GATEWAY_MODE !== 'disabled') {
      const secret = config.PAYMENT_WEBHOOK_SECRET ?? '';
      if (secret.length < 32) {
        ctx.addIssue({
          code: 'custom',
          path: ['PAYMENT_WEBHOOK_SECRET'],
          message: 'required (at least 32 characters) unless the gateway is disabled',
        });
      } else if (secret.startsWith('synthetic-') && !local) {
        ctx.addIssue({
          code: 'custom',
          path: ['PAYMENT_WEBHOOK_SECRET'],
          message: 'synthetic secrets are refused outside local and test',
        });
      }
    }
    if (config.AUTO_RENEWAL === 'enabled' && config.PAYMENT_GATEWAY_MODE !== 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTO_RENEWAL'],
        message: 'automatic renewal needs a qualified stored-card gateway',
      });
    }
    for (const key of ['AUTH_MODE', 'WHATSAPP_MODE', 'MFA_MODE'] as const) {
      if (config[key] === 'fake' && !local) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key === 'AUTH_MODE' ? 'fake authentication' : `fake ${key}`} is not allowed when APP_ENV=${config.APP_ENV}`,
        });
      }
    }
    if (config.VERIFICATION_CODE_KEYS === undefined || config.VERIFICATION_CODE_KEYS.trim() === '') {
      if (config.WHATSAPP_MODE !== 'disabled') {
        ctx.addIssue({
          code: 'custom',
          path: ['VERIFICATION_CODE_KEYS'],
          message: `required when WHATSAPP_MODE=${config.WHATSAPP_MODE}`,
        });
      }
    } else {
      // Problems are described without echoing any secret material.
      for (const problem of codeKeyProblems(config.VERIFICATION_CODE_KEYS, config.APP_ENV)) {
        ctx.addIssue({
          code: 'custom',
          path: ['VERIFICATION_CODE_KEYS'],
          message: CODE_KEY_PROBLEM_TEXT[problem],
        });
      }
    }
    if (config.AUTH_MODE === 'cognito') {
      if (!config.COGNITO_REGION) {
        ctx.addIssue({
          code: 'custom',
          path: ['COGNITO_REGION'],
          message: 'required when AUTH_MODE=cognito',
        });
      }
      if (!config.COGNITO_USER_POOL_ID) {
        ctx.addIssue({
          code: 'custom',
          path: ['COGNITO_USER_POOL_ID'],
          message: 'required when AUTH_MODE=cognito',
        });
      } else if (
        config.COGNITO_REGION &&
        !config.COGNITO_USER_POOL_ID.startsWith(`${config.COGNITO_REGION}_`)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['COGNITO_USER_POOL_ID'],
          message: 'must belong to COGNITO_REGION',
        });
      }
      if (config.COGNITO_CLIENT_IDS.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['COGNITO_CLIENT_IDS'],
          message: 'required when AUTH_MODE=cognito',
        });
      }
      for (const id of config.COGNITO_CLIENT_IDS) {
        if (!COGNITO_CLIENT_ID.test(id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['COGNITO_CLIENT_IDS'],
            message: 'contains an invalid client ID',
          });
        }
      }
    }
    for (const origin of config.CORS_ORIGINS) {
      let ok: boolean;
      try {
        const url = new URL(origin);
        ok = (url.protocol === 'https:' || (local && url.protocol === 'http:')) && url.origin === origin;
      } catch {
        ok = false;
      }
      if (!ok) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: `"${origin}" must be an exact origin (https, or http in local and test)`,
        });
      }
    }
  })
  // The raw key string does not stay in the configuration object: only the keyring, which
  // never serializes or prints its secrets.
  .transform((config) => ({
    ...config,
    // The webhook secret is passed to the gateway adapter only; it never appears in logs.
    PAYMENT_WEBHOOK_SECRET: config.PAYMENT_WEBHOOK_SECRET ?? '',
    VERIFICATION_CODE_KEYS:
      config.VERIFICATION_CODE_KEYS && config.VERIFICATION_CODE_KEYS.trim() !== ''
        ? VerificationCodeKeyring.parse(config.VERIFICATION_CODE_KEYS, config.APP_ENV)
        : null,
  }));

export type ApiConfig = z.infer<typeof apiConfigSchema>;

export function loadApiConfig(source: NodeJS.ProcessEnv = process.env): ApiConfig {
  return parseEnv(apiConfigSchema, source);
}
