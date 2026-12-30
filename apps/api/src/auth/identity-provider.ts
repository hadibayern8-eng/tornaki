import { FAKE_IDENTITY_ISSUER, SYNTHETIC_PERSONAS } from '@tornaki/db';
import { normalizePhone } from '@tornaki/domain';
import { CircuitBreaker, ConfigError, fakesAllowed, type AppEnv, type Clock } from '@tornaki/platform';
import type { ApiConfig, AuthMode } from '../config.js';
import {
  JwksCache,
  ProviderUnavailableError,
  defaultJwksFetcher,
  verifyIdToken,
  type JwksFetcher,
} from './jwt.js';

export type SignInMethod = 'google' | 'apple' | 'facebook' | 'phone';

/** A provider identity whose credential has been verified. */
export interface VerifiedIdentity {
  issuer: string;
  subject: string;
  method: SignInMethod;
  /** The social provider behind a federated Cognito sign-in, when there is one. */
  upstream: { provider: string; subject: string } | null;
  displayName: string | null;
  /** A phone number the provider has verified (phone sign-in), normalized to E.164. */
  verifiedPhone: string | null;
  /** When the user last authenticated with the provider. */
  authenticatedAt: Date;
  /**
   * Which authentication of this subject it is: the same text however often, and in whatever token, the same one is
   * presented, and another for a new one (owner decision 75C, C4.2-01). Not a secret, and no part of a credential
   * that could be used.
   */
  authentication: string;
}

export type VerifyResult =
  | { ok: true; identity: VerifiedIdentity }
  | { ok: false; reason: 'invalid_credential' | 'unsupported_method' | 'provider_unavailable' };

/** Port for verifying a sign-in credential. Sessions are issued by the platform, not the provider. */
export interface IdentityProvider {
  readonly mode: AuthMode;
  verify(credential: string): Promise<VerifyResult>;
}

type PersonaId = keyof typeof SYNTHETIC_PERSONAS;

/**
 * Registered synthetic personas. A Map, not an object literal, so that inherited names
 * such as "constructor", "toString" or "__proto__" can never resolve to a persona.
 */
export const FAKE_PERSONAS: ReadonlyMap<string, (typeof SYNTHETIC_PERSONAS)[PersonaId]> = new Map(
  Object.entries(SYNTHETIC_PERSONAS) as [PersonaId, (typeof SYNTHETIC_PERSONAS)[PersonaId]][],
);

/**
 * The whole credential must be exactly "fake-<persona>" with a lower-case persona ID, or "fake-<persona>.<attempt>",
 * where the attempt names one confirmation at the provider, as an operation key names one operation.
 */
const FAKE_CREDENTIAL = /^fake-([a-z0-9]+(?:-[a-z0-9]+)*)(?:\.([A-Za-z0-9_-]{8,128}))?$/;

/**
 * Local fake provider. Accepts only "fake-<persona>", with or without an attempt, for a registered persona. Refuses
 * to construct outside local and test, as a second guard behind configuration validation.
 *
 * Unlike a real provider it signs no time: `authenticatedAt` is when the credential is presented, also when it is
 * presented again. So whoever must tell a new authentication from a repeated one asks `authentication`: the attempt,
 * or one and the same for every credential without an attempt.
 */
export class FakeIdentityProvider implements IdentityProvider {
  readonly mode = 'fake' as const;

  constructor(
    appEnv: AppEnv,
    private readonly clock: Clock,
  ) {
    if (!fakesAllowed(appEnv)) {
      throw new ConfigError(`FakeIdentityProvider cannot run when APP_ENV=${appEnv}`);
    }
  }

  async verify(credential: string): Promise<VerifyResult> {
    if (typeof credential !== 'string') return { ok: false, reason: 'invalid_credential' };
    const [, subject, attempt = ''] = FAKE_CREDENTIAL.exec(credential) ?? [];
    if (subject === undefined || !FAKE_PERSONAS.has(subject))
      return { ok: false, reason: 'invalid_credential' };
    const persona = FAKE_PERSONAS.get(subject);
    if (!persona) return { ok: false, reason: 'invalid_credential' };
    return {
      ok: true,
      identity: {
        issuer: FAKE_IDENTITY_ISSUER,
        subject,
        method: persona.method,
        upstream: null,
        displayName: persona.displayName,
        verifiedPhone: null,
        authenticatedAt: this.clock.now(),
        authentication: attempt,
      },
    };
  }

  /** The identity a successful local phone challenge proves. */
  phoneIdentity(e164: string): VerifiedIdentity {
    const now = this.clock.now();
    return {
      issuer: FAKE_IDENTITY_ISSUER,
      subject: `phone:${e164}`,
      method: 'phone',
      upstream: null,
      displayName: null,
      verifiedPhone: e164,
      authenticatedAt: now,
      // Its code is used up by being checked, so each is another authentication.
      authentication: now.toISOString(),
    };
  }
}

/** Cognito's names for the social providers the business flow allows. */
const UPSTREAM_METHODS: ReadonlyMap<string, SignInMethod> = new Map([
  ['Google', 'google'],
  ['SignInWithApple', 'apple'],
  ['Facebook', 'facebook'],
]);

export interface CognitoSettings {
  region: string;
  userPoolId: string;
  clientIds: readonly string[];
}

/**
 * Amazon Cognito ID tokens (Lite tier, approved subject to the proof of concept). Verifies
 * signature and claims, then maps the token to one of the four business-flow methods.
 * Native username/password users are refused: they are not a business-flow method.
 */
export class CognitoIdentityProvider implements IdentityProvider {
  readonly mode = 'cognito' as const;
  readonly issuer: string;
  readonly #keys: JwksCache;

  constructor(
    private readonly settings: CognitoSettings,
    private readonly clock: Clock,
    fetcher: JwksFetcher = defaultJwksFetcher,
  ) {
    this.issuer = `https://cognito-idp.${settings.region}.amazonaws.com/${settings.userPoolId}`;
    const breaker = new CircuitBreaker({ name: 'cognito-jwks', clock, failureThreshold: 5, openMs: 30_000 });
    this.#keys = new JwksCache(`${this.issuer}/.well-known/jwks.json`, fetcher, clock, breaker);
  }

  async verify(credential: string): Promise<VerifyResult> {
    let result;
    try {
      result = await verifyIdToken(credential, {
        issuer: this.issuer,
        audiences: this.settings.clientIds,
        clock: this.clock,
        keys: this.#keys,
      });
    } catch (error) {
      if (error instanceof ProviderUnavailableError) return { ok: false, reason: 'provider_unavailable' };
      throw error;
    }
    if (!result.ok) return { ok: false, reason: 'invalid_credential' };
    const claims = result.claims;

    let method: SignInMethod | undefined;
    let upstream: VerifiedIdentity['upstream'] = null;
    let verifiedPhone: string | null = null;
    const identities = claims.identities;
    if (Array.isArray(identities) && identities.length > 0) {
      const first = identities[0] as { providerName?: unknown; userId?: unknown };
      if (
        identities.length !== 1 ||
        typeof first.providerName !== 'string' ||
        typeof first.userId !== 'string'
      ) {
        return { ok: false, reason: 'unsupported_method' };
      }
      method = UPSTREAM_METHODS.get(first.providerName);
      upstream = { provider: first.providerName, subject: first.userId };
    } else if (claims.phone_number_verified === true && typeof claims.phone_number === 'string') {
      const phone = normalizePhone(claims.phone_number);
      if (!phone.ok) return { ok: false, reason: 'invalid_credential' };
      method = 'phone';
      verifiedPhone = phone.e164;
    }
    if (!method) return { ok: false, reason: 'unsupported_method' };

    const name = typeof claims.name === 'string' ? claims.name.trim().slice(0, 200) : '';
    return {
      ok: true,
      identity: {
        issuer: claims.iss,
        subject: claims.sub,
        method,
        upstream,
        displayName: name.length > 0 ? name : null,
        verifiedPhone,
        authenticatedAt: new Date(claims.auth_time * 1000),
        // Signed, and kept by every token refreshed from the same authentication. Two of one person in the same
        // second count as one: the second is then confirmed again.
        authentication: String(claims.auth_time),
      },
    };
  }
}

/** Verifies nothing. Never falls back to the fake. */
export class DisabledIdentityProvider implements IdentityProvider {
  readonly mode = 'disabled' as const;

  async verify(): Promise<VerifyResult> {
    return { ok: false, reason: 'invalid_credential' };
  }
}

/**
 * Whether somebody can sign in with a linked method in this configuration (owner decision 77, D9). It knows what this
 * process accepts, not whether a provider is reachable or was switched off in the user pool: a requirement before a
 * pilot (docs/decisions/0005, section 10).
 */
export const canSignInWith =
  (provider: IdentityProvider, whatsAppMode: ApiConfig['WHATSAPP_MODE']) =>
  (linked: { method: SignInMethod; issuer: string; upstream_provider: string | null }): boolean => {
    if (provider.mode === 'disabled') return false;
    if (provider.mode === 'fake')
      return linked.issuer === FAKE_IDENTITY_ISSUER && (linked.method !== 'phone' || whatsAppMode === 'fake');
    // A social account under an earlier pool is found again by its upstream identity at the next sign-in.
    return (
      linked.upstream_provider !== null ||
      (provider instanceof CognitoIdentityProvider && linked.issuer === provider.issuer)
    );
  };

export function createIdentityProvider(
  config: Pick<
    ApiConfig,
    'APP_ENV' | 'AUTH_MODE' | 'COGNITO_REGION' | 'COGNITO_USER_POOL_ID' | 'COGNITO_CLIENT_IDS'
  >,
  clock: Clock,
  fetcher?: JwksFetcher,
): IdentityProvider {
  switch (config.AUTH_MODE) {
    case 'fake':
      return new FakeIdentityProvider(config.APP_ENV, clock);
    case 'cognito': {
      const {
        COGNITO_REGION: region,
        COGNITO_USER_POOL_ID: userPoolId,
        COGNITO_CLIENT_IDS: clientIds,
      } = config;
      if (!region || !userPoolId || clientIds.length === 0) {
        throw new ConfigError(
          'AUTH_MODE=cognito needs COGNITO_REGION, COGNITO_USER_POOL_ID and COGNITO_CLIENT_IDS',
        );
      }
      return new CognitoIdentityProvider({ region, userPoolId, clientIds }, clock, fetcher);
    }
    case 'disabled':
      return new DisabledIdentityProvider();
  }
}
