import { createPublicKey, verify as verifySignature, type JsonWebKey, type KeyObject } from 'node:crypto';
import { BreakerOpenError, type CircuitBreaker, type Clock } from '@tornaki/platform';

/**
 * Verification of Amazon Cognito ID tokens (RS256), with node:crypto only.
 * Rules: docs/decisions/0005-identity-sessions-and-phone-verification.md.
 * Anything unexpected is rejected: other algorithms (including "none" and HS256), unknown
 * key IDs, wrong issuer, audience or token use, expired or future-dated tokens.
 */

export type JwksFetcher = (url: string, signal: AbortSignal) => Promise<unknown>;

export const defaultJwksFetcher: JwksFetcher = async (url, signal) => {
  const response = await fetch(url, { signal, headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`JWKS request failed with HTTP ${response.status}`);
  return response.json();
};

export class ProviderUnavailableError extends Error {
  constructor(message = 'identity provider unavailable') {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}

const KEY_CACHE_MS = 60 * 60 * 1000;
const UNKNOWN_KID_REFETCH_MS = 60 * 1000;
const JWKS_TIMEOUT_MS = 3_000;

/** Signing keys of one issuer. Cached for an hour; an unknown key ID refetches at most once a minute. */
export class JwksCache {
  #keys = new Map<string, KeyObject>();
  #fetchedAt = -Infinity;
  #inFlight: Promise<void> | null = null;

  constructor(
    private readonly url: string,
    private readonly fetcher: JwksFetcher,
    private readonly clock: Clock,
    private readonly breaker: CircuitBreaker,
  ) {}

  async key(kid: string): Promise<KeyObject | null> {
    const age = this.clock.now().getTime() - this.#fetchedAt;
    const cached = this.#keys.get(kid);
    if (cached && age < KEY_CACHE_MS) return cached;
    if (!cached && age < UNKNOWN_KID_REFETCH_MS) return null;
    try {
      await this.#refresh();
    } catch (error) {
      // Keep serving known keys while the provider is unreachable.
      if (cached) return cached;
      throw error instanceof BreakerOpenError ? new ProviderUnavailableError() : error;
    }
    return this.#keys.get(kid) ?? null;
  }

  async #refresh(): Promise<void> {
    this.#inFlight ??= this.breaker
      .run(async () => {
        const body = await this.fetcher(this.url, AbortSignal.timeout(JWKS_TIMEOUT_MS));
        this.#keys = parseJwks(body);
        this.#fetchedAt = this.clock.now().getTime();
      })
      .catch((error: unknown) => {
        throw error instanceof BreakerOpenError ? error : new ProviderUnavailableError();
      })
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }
}

function parseJwks(body: unknown): Map<string, KeyObject> {
  const keys = new Map<string, KeyObject>();
  const list = (body as { keys?: unknown })?.keys;
  if (!Array.isArray(list)) throw new Error('JWKS has no keys');
  for (const jwk of list as Record<string, unknown>[]) {
    if (jwk?.kty !== 'RSA' || typeof jwk.kid !== 'string' || (jwk.use !== undefined && jwk.use !== 'sig'))
      continue;
    if (jwk.alg !== undefined && jwk.alg !== 'RS256') continue;
    try {
      keys.set(jwk.kid, createPublicKey({ key: jwk as JsonWebKey, format: 'jwk' }));
    } catch {
      // Skip malformed keys; a token signed with one fails as an unknown key.
    }
  }
  return keys;
}

export interface IdTokenExpectations {
  issuer: string;
  audiences: readonly string[];
  clock: Clock;
  keys: Pick<JwksCache, 'key'>;
  /** Accepted clock difference in seconds. */
  leewaySeconds?: number;
}

export type IdTokenClaims = Record<string, unknown> & {
  iss: string;
  sub: string;
  aud: string;
  exp: number;
  iat: number;
  auth_time: number;
  token_use: 'id';
};

export type IdTokenResult = { ok: true; claims: IdTokenClaims } | { ok: false; reason: string };

const MAX_TOKEN_LENGTH = 8192;
const SEGMENT = /^[A-Za-z0-9_-]+$/;

function decodeSegment(segment: string): Record<string, unknown> | null {
  if (!SEGMENT.test(segment)) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Verify signature and claims. Throws ProviderUnavailableError only when keys cannot be fetched. */
export async function verifyIdToken(token: string, expect: IdTokenExpectations): Promise<IdTokenResult> {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: 'malformed' };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed' };
  const [headerPart = '', payloadPart = '', signaturePart = ''] = parts;
  const header = decodeSegment(headerPart);
  const claims = decodeSegment(payloadPart);
  if (!header || !claims || !SEGMENT.test(signaturePart)) return { ok: false, reason: 'malformed' };
  if (header.alg !== 'RS256') return { ok: false, reason: 'algorithm' };
  if (typeof header.kid !== 'string' || header.kid.length === 0 || header.kid.length > 256) {
    return { ok: false, reason: 'key_id' };
  }
  if (header.crit !== undefined) return { ok: false, reason: 'critical_header' };

  const key = await expect.keys.key(header.kid);
  if (!key) return { ok: false, reason: 'unknown_key' };
  const signed = Buffer.from(`${headerPart}.${payloadPart}`, 'ascii');
  const signature = Buffer.from(signaturePart, 'base64url');
  if (!verifySignature('RSA-SHA256', signed, key, signature)) return { ok: false, reason: 'signature' };

  const now = Math.floor(expect.clock.now().getTime() / 1000);
  const leeway = expect.leewaySeconds ?? 30;
  if (claims.iss !== expect.issuer) return { ok: false, reason: 'issuer' };
  if (claims.token_use !== 'id') return { ok: false, reason: 'token_use' };
  if (typeof claims.aud !== 'string' || !expect.audiences.includes(claims.aud))
    return { ok: false, reason: 'audience' };
  if (typeof claims.sub !== 'string' || claims.sub.length === 0 || claims.sub.length > 512) {
    return { ok: false, reason: 'subject' };
  }
  if (typeof claims.exp !== 'number' || claims.exp + leeway <= now) return { ok: false, reason: 'expired' };
  if (typeof claims.iat !== 'number' || claims.iat - leeway > now)
    return { ok: false, reason: 'issued_in_future' };
  if (typeof claims.auth_time !== 'number' || claims.auth_time - leeway > now) {
    return { ok: false, reason: 'auth_time' };
  }
  if (typeof claims.nbf === 'number' && claims.nbf - leeway > now)
    return { ok: false, reason: 'not_yet_valid' };
  return { ok: true, claims: claims as IdTokenClaims };
}
