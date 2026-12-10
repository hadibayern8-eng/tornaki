import { ConfigError, fakesAllowed, type AppEnv } from '@tornaki/platform';
import type { ApiConfig } from './config.js';

export interface Principal {
  subject: string;
  displayName: string;
  authMode: 'fake';
}

/** Port for request authentication. The Cognito adapter replaces the fake in phase 01. */
export interface AuthAdapter {
  readonly mode: ApiConfig['AUTH_MODE'];
  authenticate(authorizationHeader: string | undefined): Principal | null;
}

/** Synthetic personas only. They carry no roles: roles and assignments arrive in phase 01. */
export const FAKE_PERSONAS: Readonly<Record<string, string>> = {
  'synthetic-owner-a': 'Synthetic Owner A',
  'synthetic-cashier-a': 'Synthetic Cashier A',
  'synthetic-customer-1': 'Synthetic Customer 1',
};

const FAKE_TOKEN_PREFIX = 'Bearer fake-';

/**
 * Accepts "Authorization: Bearer fake-<persona>". Refuses to construct outside local and
 * test, as a second guard behind configuration validation.
 */
export class FakeAuthAdapter implements AuthAdapter {
  readonly mode = 'fake' as const;

  constructor(appEnv: AppEnv) {
    if (!fakesAllowed(appEnv)) {
      throw new ConfigError(`FakeAuthAdapter cannot run when APP_ENV=${appEnv}`);
    }
  }

  authenticate(header: string | undefined): Principal | null {
    if (!header?.startsWith(FAKE_TOKEN_PREFIX)) return null;
    const subject = header.slice(FAKE_TOKEN_PREFIX.length);
    const displayName = FAKE_PERSONAS[subject];
    return displayName ? { subject, displayName, authMode: 'fake' } : null;
  }
}

/** Authenticates nobody. Never falls back to the fake. */
export class DisabledAuthAdapter implements AuthAdapter {
  readonly mode = 'disabled' as const;

  authenticate(): Principal | null {
    return null;
  }
}

export function createAuthAdapter(config: Pick<ApiConfig, 'APP_ENV' | 'AUTH_MODE'>): AuthAdapter {
  switch (config.AUTH_MODE) {
    case 'fake':
      return new FakeAuthAdapter(config.APP_ENV);
    case 'disabled':
      return new DisabledAuthAdapter();
  }
}
