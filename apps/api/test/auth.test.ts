import { describe, expect, it } from 'vitest';
import { ConfigError } from '@tornaki/platform';
import { DisabledAuthAdapter, FAKE_PERSONAS, FakeAuthAdapter, createAuthAdapter } from '../src/auth.js';
import { loadApiConfig } from '../src/config.js';

const base = { DATABASE_URL: 'postgres://synthetic@localhost/none' };

describe('API configuration', () => {
  it('requires APP_ENV', () => {
    expect(() => loadApiConfig({ ...base })).toThrow(/APP_ENV/);
  });

  it('defaults to disabled authentication and a bounded pool', () => {
    const config = loadApiConfig({ ...base, APP_ENV: 'production' });
    expect(config.AUTH_MODE).toBe('disabled');
    expect(config.DB_POOL_MAX).toBe(10);
  });

  it('rejects a pool above the ceiling', () => {
    expect(() => loadApiConfig({ ...base, APP_ENV: 'local', DB_POOL_MAX: '500' })).toThrow(/DB_POOL_MAX/);
  });

  it.each(['local', 'test'])('allows fake authentication when APP_ENV=%s', (appEnv) => {
    expect(loadApiConfig({ ...base, APP_ENV: appEnv, AUTH_MODE: 'fake' }).AUTH_MODE).toBe('fake');
  });

  it.each(['staging', 'production'])('rejects fake authentication when APP_ENV=%s', (appEnv) => {
    expect(() => loadApiConfig({ ...base, APP_ENV: appEnv, AUTH_MODE: 'fake' })).toThrow(ConfigError);
  });

  it('rejects an unknown authentication mode instead of falling back', () => {
    expect(() => loadApiConfig({ ...base, APP_ENV: 'local', AUTH_MODE: 'cognito' })).toThrow(/AUTH_MODE/);
  });
});

describe('authentication adapters', () => {
  it('fake adapter accepts only known synthetic personas', () => {
    const auth = new FakeAuthAdapter('local');
    expect(auth.authenticate('Bearer fake-synthetic-cashier-a')).toEqual({
      subject: 'synthetic-cashier-a',
      displayName: 'Synthetic Cashier A',
      authMode: 'fake',
    });
    expect(auth.authenticate('Bearer fake-unknown')).toBeNull();
    expect(auth.authenticate('Bearer real-looking-token')).toBeNull();
    expect(auth.authenticate(undefined)).toBeNull();
  });

  it.each([
    'constructor',
    'toString',
    '__proto__',
    'hasOwnProperty',
    'valueOf',
    'isPrototypeOf',
    '__defineGetter__',
  ])('fake adapter rejects the inherited object property name "%s"', (name) => {
    const auth = new FakeAuthAdapter('test');
    expect(auth.authenticate(`Bearer fake-${name}`)).toBeNull();
  });

  it.each([
    'Bearer fake-',
    'Bearer fake-synthetic-owner-a ',
    ' Bearer fake-synthetic-owner-a',
    'Bearer  fake-synthetic-owner-a',
    'bearer fake-synthetic-owner-a',
    'Bearer fake-SYNTHETIC-OWNER-A',
    'Bearer fake-synthetic-owner-a extra',
    'Bearer fake-synthetic-owner-a\n',
    'Bearer fake-synthetic-owner-a,Bearer fake-synthetic-owner-a',
    'Bearer fake-synthetic--owner-a',
    'Bearer fake-synthetic-owner-b',
    'Basic fake-synthetic-owner-a',
    '',
  ])('fake adapter rejects the malformed or unknown header %j', (header) => {
    expect(new FakeAuthAdapter('test').authenticate(header)).toBeNull();
  });

  it('fake adapter accepts every registered persona and nothing else', () => {
    const auth = new FakeAuthAdapter('local');
    for (const [subject, displayName] of FAKE_PERSONAS) {
      expect(auth.authenticate(`Bearer fake-${subject}`)).toEqual({ subject, displayName, authMode: 'fake' });
    }
    expect(FAKE_PERSONAS.size).toBe(3);
  });

  it('fake adapter cannot be constructed in production even if configuration is bypassed', () => {
    expect(() => new FakeAuthAdapter('production')).toThrow(ConfigError);
    expect(() => createAuthAdapter({ APP_ENV: 'production', AUTH_MODE: 'fake' })).toThrow(ConfigError);
  });

  it('disabled adapter authenticates nobody, including fake tokens', () => {
    const auth = createAuthAdapter({ APP_ENV: 'production', AUTH_MODE: 'disabled' });
    expect(auth).toBeInstanceOf(DisabledAuthAdapter);
    expect(auth.authenticate('Bearer fake-synthetic-owner-a')).toBeNull();
  });
});
