import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '@tornaki/platform';
import { loadApiConfig } from '../src/config.js';
import { VerificationCodeKeyring, codeKeyProblems } from '../src/identity/code-keys.js';

/** Keyed verification-code digests and their configuration (phase 01 review, finding 1). */
const SECRET_A = 'synthetic-test-only-verification-key-aaaaaa';
const SECRET_B = 'synthetic-test-only-verification-key-bbbbbb';
const REAL_LOOKING = 'Q2hhbmdlTWVJblRoZVNlY3JldHNNYW5hZ2VyMDAwMDAw';
const CHALLENGE = '6f1c7a52-0b8e-4d0a-9f55-0b1f3e1c2d3e';
const base = { DATABASE_URL: 'postgres://synthetic@localhost/none' };

describe('verification code keyring', () => {
  it('signs with the first key and verifies with any configured key, in constant time', () => {
    const keys = VerificationCodeKeyring.parse(`key-b:${SECRET_B},key-a:${SECRET_A}`, 'test');
    expect(keys.activeKeyId).toBe('key-b');
    const signed = keys.sign(CHALLENGE, '123456');
    expect(signed.keyId).toBe('key-b');
    expect(signed.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(keys.matches('key-b', CHALLENGE, '123456', signed.digest)).toBe(true);
    expect(keys.matches('key-b', CHALLENGE, '123457', signed.digest)).toBe(false);
    expect(keys.matches('key-a', CHALLENGE, '123456', signed.digest)).toBe(false);
    expect(keys.matches('key-b', 'another-challenge', '123456', signed.digest)).toBe(false);
    expect(
      keys.matches(
        'key-b',
        CHALLENGE,
        '123456',
        signed.digest.replace(/.$/, (c) => (c === '0' ? '1' : '0')),
      ),
    ).toBe(false);
    expect(keys.matches('key-b', CHALLENGE, '123456', 'not-hex')).toBe(false);
    expect(keys.matches('key-c', CHALLENGE, '123456', signed.digest)).toBe(false);
  });

  it('is not the unkeyed digest of phase 01, and differs per key', () => {
    const a = VerificationCodeKeyring.parse(`key-a:${SECRET_A}`, 'test').sign(CHALLENGE, '123456').digest;
    const b = VerificationCodeKeyring.parse(`key-a:${SECRET_B}`, 'test').sign(CHALLENGE, '123456').digest;
    expect(a).not.toBe(createHash('sha256').update(`${CHALLENGE}:123456`).digest('hex'));
    expect(a).not.toBe(b);
  });

  it('knows which challenges it can still verify', () => {
    const keys = VerificationCodeKeyring.parse(`key-a:${SECRET_A}`, 'test');
    expect(keys.canVerify('key-a')).toBe(true);
    expect(keys.canVerify('key-b')).toBe(false);
    expect(keys.canVerify(null)).toBe(false);
  });

  it('never prints or serializes secret material', () => {
    const keys = VerificationCodeKeyring.parse(`key-a:${SECRET_A},key-b:${SECRET_B}`, 'test');
    for (const rendered of [
      JSON.stringify(keys),
      String(keys),
      inspect(keys, { depth: 5, showHidden: true }),
    ]) {
      expect(rendered).not.toContain(SECRET_A);
      expect(rendered).not.toContain(SECRET_B);
      expect(rendered).toContain('key-a');
    }
  });

  it.each([
    ['', 'empty'],
    [' , ', 'empty'],
    ['no-separator', 'malformed'],
    [`:${SECRET_A}`, 'malformed'],
    [`Key-A:${SECRET_A}`, 'malformed'],
    [`key-a:with space ${SECRET_A}`, 'malformed'],
    [`key-a:${SECRET_A},key-a:${SECRET_B}`, 'duplicate_id'],
    ['key-a:short', 'too_short'],
  ])('rejects %j (%s)', (raw, problem) => {
    expect(codeKeyProblems(raw, 'test')).toContain(problem);
    expect(() => VerificationCodeKeyring.parse(raw, 'test')).toThrow(ConfigError);
  });

  it('refuses synthetic keys outside local and test', () => {
    expect(codeKeyProblems(`key-a:${SECRET_A}`, 'production')).toEqual(['synthetic_outside_local']);
    expect(codeKeyProblems(`key-a:${SECRET_A}`, 'staging')).toEqual(['synthetic_outside_local']);
    expect(codeKeyProblems(`key-a:${REAL_LOOKING}`, 'production')).toEqual([]);
  });
});

describe('VERIFICATION_CODE_KEYS configuration', () => {
  it('is required whenever WhatsApp codes can be sent: missing keys stop the process', () => {
    expect(() => loadApiConfig({ ...base, APP_ENV: 'test', WHATSAPP_MODE: 'fake' })).toThrow(
      /VERIFICATION_CODE_KEYS: required when WHATSAPP_MODE=fake/,
    );
    expect(() =>
      loadApiConfig({ ...base, APP_ENV: 'test', WHATSAPP_MODE: 'fake', VERIFICATION_CODE_KEYS: '  ' }),
    ).toThrow(/VERIFICATION_CODE_KEYS/);
  });

  it('is optional with WhatsApp disabled, and then the service has no key', () => {
    expect(loadApiConfig({ ...base, APP_ENV: 'production' }).VERIFICATION_CODE_KEYS).toBeNull();
  });

  it('keeps only the keyring in the configuration object, never the raw secret', () => {
    const config = loadApiConfig({
      ...base,
      APP_ENV: 'test',
      WHATSAPP_MODE: 'fake',
      VERIFICATION_CODE_KEYS: `key-a:${SECRET_A}`,
    });
    expect(config.VERIFICATION_CODE_KEYS?.activeKeyId).toBe('key-a');
    expect(JSON.stringify(config)).not.toContain(SECRET_A);
  });

  it('reports invalid keys without echoing the secret', () => {
    let message = '';
    try {
      loadApiConfig({ ...base, APP_ENV: 'production', VERIFICATION_CODE_KEYS: `key-a:${SECRET_A},bad` });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/VERIFICATION_CODE_KEYS/);
    expect(message).toMatch(/synthetic keys are allowed only/);
    expect(message).not.toContain(SECRET_A);
  });

  it('accepts a non-synthetic key in production', () => {
    const config = loadApiConfig({
      ...base,
      APP_ENV: 'production',
      VERIFICATION_CODE_KEYS: `prod-1:${REAL_LOOKING}`,
    });
    expect(config.VERIFICATION_CODE_KEYS?.keyIds).toEqual(['prod-1']);
  });
});
