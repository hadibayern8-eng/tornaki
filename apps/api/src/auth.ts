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

/**
 * Synthetic personas only. They carry no roles: roles and assignments arrive in phase 01.
 * A Map, not an object literal, so that inherited names such as "constructor", "toString"
 * or "__proto__" can never resolve to a persona.
 */
export const FAKE_PERSONAS: ReadonlyMap<string, string> = new Map([
  ['synthetic-owner-a', 'Synthetic Owner A'],
  ['synthetic-cashier-a', 'Synthetic Cashier A'],
  ['synthetic-customer-1', 'Synthetic Customer 1'],
]);

/** The whole header must be exactly "Bearer fake-<persona>" with a lower-case persona ID. */
const FAKE_TOKEN = /^Bearer fake-([a-z0-9]+(?:-[a-z0-9]+)*)$/;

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
    if (typeof header !== 'string') return null;
    const subject = FAKE_TOKEN.exec(header)?.[1];
    if (subject === undefined || !FAKE_PERSONAS.has(subject)) return null;
    const displayName = FAKE_PERSONAS.get(subject);
    return typeof displayName === 'string' ? { subject, displayName, authMode: 'fake' } : null;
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
