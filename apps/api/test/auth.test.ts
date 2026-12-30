import { describe, expect, it } from 'vitest';
import type { Kysely } from 'kysely';
import { FAKE_IDENTITY_ISSUER, SYNTHETIC_PERSONAS, type Database } from '@tornaki/db';
import { ConfigError, FakeClock } from '@tornaki/platform';
import { loadApiConfig } from '../src/config.js';
import {
  CognitoIdentityProvider,
  DisabledIdentityProvider,
  FAKE_PERSONAS,
  FakeIdentityProvider,
  createIdentityProvider,
} from '../src/auth/identity-provider.js';
import {
  FAKE_BACKUP_CODES,
  FAKE_MFA_CODE,
  DisabledMfaAdapter,
  FakeAccountRecoveryAdapter,
  FakeMfaAdapter,
} from '../src/auth/mfa.js';

const base = { DATABASE_URL: 'postgres://synthetic@localhost/none' };
const cognito = {
  AUTH_MODE: 'cognito',
  COGNITO_REGION: 'eu-central-1',
  COGNITO_USER_POOL_ID: 'eu-central-1_Synthetic01',
  COGNITO_CLIENT_IDS: 'syntheticwebclient01,syntheticmobileclient01',
};
const clock = new FakeClock('2026-12-10T10:00:00Z');

describe('API configuration', () => {
  it('requires APP_ENV', () => {
    expect(() => loadApiConfig({ ...base })).toThrow(/APP_ENV/);
  });

  it('defaults every provider to disabled and keeps a bounded pool', () => {
    const config = loadApiConfig({ ...base, APP_ENV: 'production' });
    expect(config).toMatchObject({ AUTH_MODE: 'disabled', WHATSAPP_MODE: 'disabled', MFA_MODE: 'disabled' });
    expect(config.DB_POOL_MAX).toBe(10);
    expect(config.CORS_ORIGINS).toEqual([]);
  });

  it('rejects a pool above the ceiling', () => {
    expect(() => loadApiConfig({ ...base, APP_ENV: 'local', DB_POOL_MAX: '500' })).toThrow(/DB_POOL_MAX/);
  });

  it.each(['local', 'test'])('allows the fakes when APP_ENV=%s', (appEnv) => {
    const config = loadApiConfig({
      ...base,
      APP_ENV: appEnv,
      AUTH_MODE: 'fake',
      WHATSAPP_MODE: 'fake',
      VERIFICATION_CODE_KEYS: 'test-1:synthetic-test-only-verification-code-key-1',
      MFA_MODE: 'fake',
    });
    expect(config.AUTH_MODE).toBe('fake');
  });

  it.each(['staging', 'production'])('rejects every fake when APP_ENV=%s', (appEnv) => {
    for (const key of ['AUTH_MODE', 'WHATSAPP_MODE', 'MFA_MODE']) {
      expect(() => loadApiConfig({ ...base, APP_ENV: appEnv, [key]: 'fake' }), key).toThrow(ConfigError);
    }
    expect(() => loadApiConfig({ ...base, APP_ENV: appEnv, AUTH_MODE: 'fake' })).toThrow(
      /fake authentication is not allowed/,
    );
  });

  it('rejects an unknown authentication mode instead of falling back', () => {
    expect(() => loadApiConfig({ ...base, APP_ENV: 'local', AUTH_MODE: 'password' })).toThrow(/AUTH_MODE/);
  });

  it('accepts a complete Cognito configuration in production', () => {
    const config = loadApiConfig({ ...base, APP_ENV: 'production', ...cognito });
    expect(config.COGNITO_CLIENT_IDS).toEqual(['syntheticwebclient01', 'syntheticmobileclient01']);
  });

  it.each([
    ['COGNITO_REGION', undefined],
    ['COGNITO_USER_POOL_ID', undefined],
    ['COGNITO_CLIENT_IDS', undefined],
    ['COGNITO_CLIENT_IDS', ' , '],
    ['COGNITO_REGION', 'Frankfurt'],
    ['COGNITO_USER_POOL_ID', 'not-a-pool'],
    ['COGNITO_USER_POOL_ID', 'eu-west-1_Synthetic01'],
    ['COGNITO_CLIENT_IDS', 'UPPER-case!'],
  ])('refuses AUTH_MODE=cognito when %s is %j', (key, value) => {
    const env: Record<string, string | undefined> = {
      ...base,
      APP_ENV: 'production',
      ...cognito,
      [key]: value,
    };
    const source = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined));
    expect(() => loadApiConfig(source)).toThrow(new RegExp(key));
  });

  it.each(['*', 'http://example.invalid', 'https://example.invalid/path', 'not an origin'])(
    'refuses the production CORS origin %j',
    (origin) => {
      expect(() => loadApiConfig({ ...base, APP_ENV: 'production', CORS_ORIGINS: origin })).toThrow(
        /CORS_ORIGINS/,
      );
    },
  );

  it('allows an http origin only in local and test', () => {
    expect(
      loadApiConfig({ ...base, APP_ENV: 'test', CORS_ORIGINS: 'http://localhost:3001' }).CORS_ORIGINS,
    ).toEqual(['http://localhost:3001']);
  });
});

describe('fake identity provider', () => {
  it('accepts every registered persona and maps it to the fake issuer', async () => {
    const provider = new FakeIdentityProvider('local', clock);
    for (const [subject, persona] of FAKE_PERSONAS) {
      expect(await provider.verify(`fake-${subject}`)).toEqual({
        ok: true,
        identity: {
          issuer: FAKE_IDENTITY_ISSUER,
          subject,
          method: persona.method,
          upstream: null,
          displayName: persona.displayName,
          verifiedPhone: null,
          authenticatedAt: clock.now(),
          authentication: '',
        },
      });
    }
    expect(FAKE_PERSONAS.size).toBe(Object.keys(SYNTHETIC_PERSONAS).length);
  });

  it('names one confirmation the same however often it is presented, and another one differently (C4.2-01)', async () => {
    const provider = new FakeIdentityProvider('test', clock);
    const of = async (credential: string) => {
      const answer = await provider.verify(credential);
      return answer.ok ? [answer.identity.subject, answer.identity.authentication] : answer.reason;
    };
    expect(await of('fake-synthetic-owner-a.attempt-1')).toEqual(['synthetic-owner-a', 'attempt-1']);
    expect(await of('fake-synthetic-owner-a.attempt-2')).toEqual(['synthetic-owner-a', 'attempt-2']);
    for (const attempt of ['', 'short', 'a.attempt-1', 'attempt 1', 'attempt-1\n', 'a'.repeat(129)])
      expect(await of(`fake-synthetic-owner-a.${attempt}`), attempt).toBe('invalid_credential');
    expect(await of('fake-synthetic-owner-z.attempt-1')).toBe('invalid_credential');
  });

  it.each([
    'constructor',
    'toString',
    '__proto__',
    'hasOwnProperty',
    'valueOf',
    'isPrototypeOf',
    '__defineGetter__',
  ])('rejects the inherited object property name "%s"', async (name) => {
    expect(await new FakeIdentityProvider('test', clock).verify(`fake-${name}`)).toEqual({
      ok: false,
      reason: 'invalid_credential',
    });
  });

  it.each([
    'fake-',
    'fake-synthetic-owner-a ',
    ' fake-synthetic-owner-a',
    'fake-SYNTHETIC-OWNER-A',
    'fake-synthetic-owner-a extra',
    'fake-synthetic-owner-a\n',
    'fake-synthetic--owner-a',
    'fake-synthetic-owner-z',
    'Bearer fake-synthetic-owner-a',
    'real-looking-token',
    'eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.',
    '',
  ])('rejects the malformed or unknown credential %j', async (credential) => {
    expect((await new FakeIdentityProvider('test', clock).verify(credential)).ok).toBe(false);
  });

  it('cannot be constructed outside local and test, even if configuration is bypassed', () => {
    expect(() => new FakeIdentityProvider('production', clock)).toThrow(ConfigError);
    expect(() => new FakeIdentityProvider('staging', clock)).toThrow(ConfigError);
    expect(() =>
      createIdentityProvider({ APP_ENV: 'production', AUTH_MODE: 'fake', COGNITO_CLIENT_IDS: [] }, clock),
    ).toThrow(ConfigError);
  });

  it('builds the phone identity a local WhatsApp challenge proves', () => {
    expect(new FakeIdentityProvider('test', clock).phoneIdentity('+12025550101')).toMatchObject({
      subject: 'phone:+12025550101',
      method: 'phone',
      verifiedPhone: '+12025550101',
    });
  });
});

describe('provider selection never falls back to the fake', () => {
  it('disabled verifies nothing, including fake credentials', async () => {
    const provider = createIdentityProvider(
      { APP_ENV: 'production', AUTH_MODE: 'disabled', COGNITO_CLIENT_IDS: [] },
      clock,
    );
    expect(provider).toBeInstanceOf(DisabledIdentityProvider);
    expect(await provider.verify('fake-synthetic-owner-a')).toEqual({
      ok: false,
      reason: 'invalid_credential',
    });
  });

  it('cognito refuses to build without its settings', () => {
    expect(() =>
      createIdentityProvider({ APP_ENV: 'production', AUTH_MODE: 'cognito', COGNITO_CLIENT_IDS: [] }, clock),
    ).toThrow(ConfigError);
  });

  it('cognito rejects a fake credential without contacting the provider', async () => {
    let fetched = 0;
    const provider = createIdentityProvider(
      {
        APP_ENV: 'local',
        AUTH_MODE: 'cognito',
        COGNITO_REGION: 'eu-central-1',
        COGNITO_USER_POOL_ID: 'eu-central-1_Synthetic01',
        COGNITO_CLIENT_IDS: ['syntheticwebclient01'],
      },
      clock,
      async () => {
        fetched += 1;
        return { keys: [] };
      },
    );
    expect(provider).toBeInstanceOf(CognitoIdentityProvider);
    expect(await provider.verify('fake-synthetic-owner-a')).toEqual({
      ok: false,
      reason: 'invalid_credential',
    });
    expect(fetched).toBe(0);
  });
});

describe('MFA and recovery adapter contracts', () => {
  // No database is reached here: these paths never query. Persistent single use is covered on
  // PostgreSQL in review-corrections.int.test.ts.
  const noDb = {} as Kysely<Database>;

  it('fake MFA accepts only its synthetic code and refuses to run outside local and test', async () => {
    const mfa = new FakeMfaAdapter('test', noDb, clock);
    expect(await mfa.verify('user-1', FAKE_MFA_CODE)).toBe('verified');
    expect(await mfa.verify('user-1', '123456')).toBe('invalid');
    expect(() => new FakeMfaAdapter('production', noDb, clock)).toThrow(ConfigError);
  });

  it('rejects an unknown backup code without touching the database', async () => {
    const mfa = new FakeMfaAdapter('test', noDb, clock);
    expect(await mfa.redeemBackupCode('user-1', 'guess')).toBe('invalid');
    expect(FAKE_BACKUP_CODES.length).toBeGreaterThan(0);
  });

  it('disabled MFA is unavailable, so MFA-bound actions stay denied', async () => {
    const mfa = new DisabledMfaAdapter();
    expect(await mfa.verify('user-1', FAKE_MFA_CODE)).toBe('unavailable');
    expect(await mfa.redeemBackupCode('user-1', 'synthetic-backup-1')).toBe('unavailable');
  });

  it('assisted recovery only opens a case', async () => {
    const recovery = new FakeAccountRecoveryAdapter('test');
    const opened = await recovery.openAssistedRecovery({ userId: null, reason: 'identity_changed' });
    expect(opened.caseReference).toMatch(/^synthetic-case-/);
    expect(recovery.cases).toHaveLength(1);
    expect(() => new FakeAccountRecoveryAdapter('staging')).toThrow(ConfigError);
  });
});
