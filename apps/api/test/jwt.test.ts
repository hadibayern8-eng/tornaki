import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '@tornaki/platform';
import { CognitoIdentityProvider } from '../src/auth/identity-provider.js';

/**
 * Cognito ID-token verification against locally generated keys. No network: the JWKS
 * fetcher is injected. Every value is synthetic.
 */
const REGION = 'eu-central-1';
const POOL = 'eu-central-1_Synthetic01';
const ISSUER = `https://cognito-idp.${REGION}.amazonaws.com/${POOL}`;
const CLIENT = 'syntheticwebclient01';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = (key: KeyObject, kid: string) => ({
  ...key.export({ format: 'jwk' }),
  kid,
  alg: 'RS256',
  use: 'sig',
});

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

function sign(
  claims: Record<string, unknown>,
  header: Record<string, unknown> = {},
  key = privateKey,
): string {
  const head = b64({ alg: 'RS256', kid: 'key-1', typ: 'JWT', ...header });
  const body = b64(claims);
  const signer = createSign('RSA-SHA256');
  signer.update(`${head}.${body}`);
  return `${head}.${body}.${signer.sign(key).toString('base64url')}`;
}

let clock: FakeClock;
let fetches: number;
let jwks: unknown;
let failFetch: boolean;

function provider(): CognitoIdentityProvider {
  return new CognitoIdentityProvider(
    { region: REGION, userPoolId: POOL, clientIds: [CLIENT] },
    clock,
    async (url) => {
      fetches += 1;
      expect(url).toBe(`${ISSUER}/.well-known/jwks.json`);
      if (failFetch) throw new Error('synthetic network failure');
      return jwks;
    },
  );
}

function claims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(clock.now().getTime() / 1000);
  return {
    iss: ISSUER,
    sub: '7f0c8a52-synthetic-subject',
    aud: CLIENT,
    token_use: 'id',
    iat: now - 10,
    exp: now + 3600,
    auth_time: now - 10,
    identities: [{ providerName: 'Google', userId: 'synthetic-google-user-1' }],
    name: 'Synthetic Person',
    ...overrides,
  };
}

beforeEach(() => {
  clock = new FakeClock('2026-12-10T10:00:00Z');
  fetches = 0;
  failFetch = false;
  jwks = { keys: [jwk(publicKey, 'key-1')] };
});

describe('Cognito ID tokens', () => {
  it('accepts a valid Google-federated token and maps the upstream identity', async () => {
    const result = await provider().verify(sign(claims()));
    expect(result).toEqual({
      ok: true,
      identity: {
        issuer: ISSUER,
        subject: '7f0c8a52-synthetic-subject',
        method: 'google',
        upstream: { provider: 'Google', subject: 'synthetic-google-user-1' },
        displayName: 'Synthetic Person',
        verifiedPhone: null,
        authenticatedAt: new Date('2026-12-10T09:59:50Z'),
        authentication: String(Date.parse('2026-12-10T09:59:50Z') / 1000),
      },
    });
  });

  it('a token refreshed from one authentication names the same one; a new authentication another (C4.2-01)', async () => {
    const now = Math.floor(clock.now().getTime() / 1000);
    const of = async (overrides: Record<string, unknown>) => {
      const result = await provider().verify(sign(claims(overrides)));
      return result.ok ? result.identity.authentication : result.reason;
    };
    const first = await of({ auth_time: now - 300 });
    expect(await of({ auth_time: now - 300, iat: now, exp: now + 7200 })).toBe(first);
    expect(await of({ auth_time: now })).not.toBe(first);
  });

  it.each([
    ['SignInWithApple', 'apple'],
    ['Facebook', 'facebook'],
  ])('maps %s to %s', async (providerName, method) => {
    const result = await provider().verify(
      sign(claims({ identities: [{ providerName, userId: 'synthetic-1' }] })),
    );
    expect(result.ok && result.identity.method).toBe(method);
  });

  it('maps a verified phone sign-in and normalizes the number', async () => {
    const token = sign(
      claims({ identities: undefined, phone_number: '+12025550101', phone_number_verified: true }),
    );
    const result = await provider().verify(token);
    expect(result.ok && result.identity).toMatchObject({
      method: 'phone',
      verifiedPhone: '+12025550101',
      upstream: null,
    });
  });

  it.each([
    ['a native username or email user', { identities: undefined }],
    [
      'an unverified phone',
      { identities: undefined, phone_number: '+12025550101', phone_number_verified: false },
    ],
    ['an unsupported social provider', { identities: [{ providerName: 'LoginWithAmazon', userId: 'x' }] }],
    [
      'two federated identities in one token',
      {
        identities: [
          { providerName: 'Google', userId: 'a' },
          { providerName: 'Facebook', userId: 'b' },
        ],
      },
    ],
  ])('refuses %s as an unsupported sign-in method', async (_label, overrides) => {
    expect(await provider().verify(sign(claims(overrides)))).toEqual({
      ok: false,
      reason: 'unsupported_method',
    });
  });

  it.each([
    ['another issuer', { iss: 'https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_Other' }],
    ['another app client', { aud: 'someotherclient' }],
    ['an access token', { token_use: 'access' }],
    ['an expired token', { exp: Math.floor(Date.parse('2026-12-10T09:00:00Z') / 1000) }],
    ['a token issued in the future', { iat: Math.floor(Date.parse('2026-12-10T11:00:00Z') / 1000) }],
    ['a token without auth_time', { auth_time: undefined }],
    ['a token not yet valid', { nbf: Math.floor(Date.parse('2026-12-10T11:00:00Z') / 1000) }],
    ['an empty subject', { sub: '' }],
  ])('rejects %s', async (_label, overrides) => {
    expect(await provider().verify(sign(claims(overrides)))).toEqual({
      ok: false,
      reason: 'invalid_credential',
    });
  });

  it('rejects a token signed by another key under a known key ID', async () => {
    expect((await provider().verify(sign(claims(), {}, other.privateKey))).ok).toBe(false);
  });

  it('rejects alg "none", HS256 and an unknown key ID', async () => {
    const none = `${b64({ alg: 'none', kid: 'key-1' })}.${b64(claims())}.`;
    expect((await provider().verify(none)).ok).toBe(false);
    expect((await provider().verify(sign(claims(), { alg: 'HS256' }))).ok).toBe(false);
    expect((await provider().verify(sign(claims(), { kid: 'key-unknown' }))).ok).toBe(false);
  });

  it('rejects a tampered payload', async () => {
    const [head, , signature] = sign(claims()).split('.');
    const forged = `${head}.${b64(claims({ sub: 'someone-else' }))}.${signature}`;
    expect((await provider().verify(forged)).ok).toBe(false);
  });

  it.each(['', 'a.b', 'a.b.c.d', 'not a token', '...', `${'x'.repeat(9000)}.a.b`])(
    'rejects malformed %j',
    async (token) => {
      expect((await provider().verify(token)).ok).toBe(false);
    },
  );

  it('caches signing keys and refetches at most once a minute for an unknown key ID', async () => {
    const cognito = provider();
    await cognito.verify(sign(claims()));
    await cognito.verify(sign(claims()));
    expect(fetches).toBe(1);
    await cognito.verify(sign(claims(), { kid: 'rotated' }));
    expect(fetches).toBe(1);
    clock.advance(61_000);
    jwks = { keys: [jwk(publicKey, 'key-1'), jwk(other.publicKey, 'rotated')] };
    expect((await cognito.verify(sign(claims(), { kid: 'rotated' }, other.privateKey))).ok).toBe(true);
    expect(fetches).toBe(2);
  });

  it('reports the provider unavailable when keys cannot be fetched, and keeps serving cached keys', async () => {
    failFetch = true;
    const cold = provider();
    expect(await cold.verify(sign(claims()))).toEqual({ ok: false, reason: 'provider_unavailable' });

    failFetch = false;
    const warm = provider();
    expect((await warm.verify(sign(claims()))).ok).toBe(true);
    failFetch = true;
    clock.advance(2 * 60 * 60 * 1000);
    expect((await warm.verify(sign(claims()))).ok).toBe(true);
  });

  it('opens the breaker after five failed key fetches and stops calling the provider', async () => {
    failFetch = true;
    const cognito = provider();
    for (let i = 0; i < 5; i += 1) {
      expect(await cognito.verify(sign(claims()))).toEqual({ ok: false, reason: 'provider_unavailable' });
    }
    expect(fetches).toBe(5);
    expect(await cognito.verify(sign(claims()))).toEqual({ ok: false, reason: 'provider_unavailable' });
    expect(fetches).toBe(5);
    // After the 30-second open window one probe goes through, and recovery closes the breaker.
    clock.advance(30_000);
    failFetch = false;
    expect((await cognito.verify(sign(claims()))).ok).toBe(true);
    expect(fetches).toBe(6);
  });
});
