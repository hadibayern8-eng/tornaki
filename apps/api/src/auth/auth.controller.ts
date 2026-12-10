import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  mfaVerifyRequest,
  phoneChallengeAnswer,
  phoneChallengeRequest,
  refreshRequest,
  signInRequest,
  type AuthConfigResponse,
  type FakePersonasResponse,
  type PhoneChallengeResponse,
  type SessionIssuedResponse,
  type SessionResponse,
} from '@tornaki/contracts';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { ApiConfig } from '../config.js';
import { ApiError, rateLimited, requireUuid, unauthenticated } from '../errors.js';
import { clientIp, parseBody, parseCookies, type HttpRequest, type HttpResponse } from '../http.js';
import type { IdentityService, SignInOutcome } from '../identity/identity.service.js';
import type { PhoneVerificationService, StartOutcome } from '../identity/phone.service.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import {
  API_CONFIG,
  CLOCK,
  DB,
  IDENTITY_PROVIDER,
  IDENTITY_SERVICE,
  MFA_ADAPTER,
  PHONE_SERVICE,
  RATE_LIMITER,
  SESSION_SERVICE,
} from '../tokens.js';
import type { Kysely } from 'kysely';
import type { Database } from '@tornaki/db';
import {
  CurrentPrincipal,
  Public,
  REFRESH_COOKIE,
  clearSessionCookies,
  originAllowed,
  setSessionCookies,
} from './guard.js';
import { FAKE_PERSONAS, FakeIdentityProvider, type IdentityProvider } from './identity-provider.js';
import type { MfaAdapter } from './mfa.js';
import type { ClientKind, IssuedSession, Principal, SessionService } from './session.service.js';

const METHODS = ['google', 'apple', 'facebook', 'phone'] as const;

export function sessionBody(
  issued: IssuedSession,
  user: { id: string; displayName: string | null },
  clientKind: ClientKind,
  accountCreated: boolean,
): SessionIssuedResponse {
  return {
    sessionId: issued.sessionId,
    user,
    accountCreated,
    accessExpiresAt: issued.accessExpiresAt.toISOString(),
    expiresAt: issued.expiresAt.toISOString(),
    ...(clientKind === 'mobile'
      ? { accessToken: issued.accessToken, refreshToken: issued.refreshToken }
      : { csrfToken: issued.csrfToken ?? undefined }),
  };
}

export function phoneStartError(outcome: Extract<StartOutcome, { ok: false }>): ApiError {
  switch (outcome.code) {
    case 'invalid_phone':
      return new ApiError(
        HttpStatus.BAD_REQUEST,
        'invalid_phone',
        'Enter a valid mobile number with its country code',
      );
    case 'phone_already_verified':
      return new ApiError(
        HttpStatus.CONFLICT,
        'phone_already_verified',
        'This number is already verified on your account',
      );
    case 'whatsapp_unreachable':
      return new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'whatsapp_unreachable',
        'This number cannot receive WhatsApp codes',
      );
    case 'rate_limited':
      return rateLimited(outcome.retryAfterSeconds);
    case 'verification_unavailable':
      return new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'verification_unavailable',
        'Verification codes cannot be sent right now. Try again later.',
        { retryAfterSeconds: outcome.retryAfterSeconds },
      );
  }
}

export function phoneStartBody(outcome: Extract<StartOutcome, { ok: true }>): PhoneChallengeResponse {
  return {
    challengeId: outcome.challengeId,
    maskedPhone: outcome.maskedPhone,
    expiresAt: outcome.expiresAt.toISOString(),
    resendAvailableAt: outcome.resendAvailableAt.toISOString(),
    delivery: outcome.delivery,
  };
}

function signInError(outcome: Extract<SignInOutcome, { ok: false }>): ApiError {
  switch (outcome.code) {
    case 'account_disabled':
      return new ApiError(HttpStatus.FORBIDDEN, 'account_disabled', 'This account is disabled');
    case 'phone_in_use':
      return new ApiError(
        HttpStatus.CONFLICT,
        'phone_in_use',
        'This number is verified on another account. Sign in with that account, or contact support.',
      );
    case 'identity_conflict':
      return new ApiError(
        HttpStatus.CONFLICT,
        'identity_conflict',
        'This sign-in needs assisted recovery. Contact support.',
      );
  }
}

@Controller('v1/auth')
export class AuthController {
  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DB) private readonly db: Kysely<Database>,
    @Inject(IDENTITY_PROVIDER) private readonly provider: IdentityProvider,
    @Inject(SESSION_SERVICE) private readonly sessions: SessionService,
    @Inject(IDENTITY_SERVICE) private readonly identities: IdentityService,
    @Inject(PHONE_SERVICE) private readonly phones: PhoneVerificationService,
    @Inject(RATE_LIMITER) private readonly limiter: PostgresRateLimiter,
    @Inject(MFA_ADAPTER) private readonly mfa: MfaAdapter,
  ) {}

  @Public()
  @Get('config')
  authConfig(): AuthConfigResponse {
    const mode = this.provider.mode;
    return {
      authMode: mode,
      methods: mode === 'disabled' ? [] : [...METHODS],
      apiPhoneSignIn: this.#apiPhoneSignIn(),
    };
  }

  /** Synthetic personas for the local sign-in screens. Not found unless AUTH_MODE=fake. */
  @Public()
  @Get('fake/personas')
  async personas(): Promise<FakePersonasResponse> {
    if (!(this.provider instanceof FakeIdentityProvider)) throw this.#notAvailable();
    return {
      personas: [...FAKE_PERSONAS].map(([id, persona]) => ({
        id,
        displayName: persona.displayName,
        method: persona.method,
        hasAccount: persona.userId !== null,
      })),
    };
  }

  /** Exchange a provider credential for a platform session. */
  @Public()
  @Post('sessions')
  async signIn(
    @Body() body: unknown,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<SessionIssuedResponse> {
    const input = parseBody(signInRequest, body);
    this.#requireAllowedOrigin(request);
    const decision = await this.limiter.consume(LIMITS.signIn(clientIp(request)));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);

    const verified = await this.provider.verify(input.credential);
    if (!verified.ok) {
      if (verified.reason === 'provider_unavailable') {
        throw new ApiError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'identity_provider_unavailable',
          'Sign-in is temporarily unavailable. Existing sessions keep working.',
          { retryAfterSeconds: 30 },
        );
      }
      if (verified.reason === 'unsupported_method') {
        throw unauthenticated(
          'unsupported_sign_in_method',
          'Sign in with Google, Apple, Facebook or a mobile number',
        );
      }
      throw unauthenticated('invalid_credential', 'The sign-in could not be verified');
    }
    return this.#completeSignIn(
      await this.identities.signIn(verified.identity, input.client),
      input.client,
      response,
    );
  }

  /** Rotate the refresh token. Mobile sends it in the body; web uses the refresh cookie. */
  @Public()
  @Post('sessions/refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body() body: unknown,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<SessionIssuedResponse> {
    const input = parseBody(refreshRequest, body);
    const fromCookie = input.refreshToken === undefined;
    if (fromCookie) this.#requireAllowedOrigin(request);
    const token = input.refreshToken ?? parseCookies(request).get(REFRESH_COOKIE);
    const issued = token ? await this.sessions.refresh(token) : null;
    if (!issued) {
      if (fromCookie) clearSessionCookies(response);
      throw unauthenticated();
    }
    const clientKind: ClientKind = issued.csrfToken ? 'web' : 'mobile';
    if (clientKind === 'web') setSessionCookies(response, issued, this.clock.now());
    const user = await this.db
      .selectFrom('sessions')
      .innerJoin('users', 'users.id', 'sessions.user_id')
      .select(['users.id', 'users.display_name'])
      .where('sessions.id', '=', issued.sessionId)
      .executeTakeFirstOrThrow();
    return sessionBody(issued, { id: user.id, displayName: user.display_name }, clientKind, false);
  }

  /** Phone sign-in through the local fake provider. With Cognito, its own challenge is used. */
  @Public()
  @Post('phone/challenges')
  async startPhoneSignIn(
    @Body() body: unknown,
    @Req() request: HttpRequest,
  ): Promise<PhoneChallengeResponse> {
    if (!this.#apiPhoneSignIn()) throw this.#notAvailable();
    const input = parseBody(phoneChallengeRequest, body);
    const outcome = await this.phones.start({
      purpose: 'sign_in',
      phone: input.phone,
      country: input.country,
      locale: input.locale,
      userId: null,
      ip: clientIp(request),
    });
    if (!outcome.ok) throw phoneStartError(outcome);
    return phoneStartBody(outcome);
  }

  @Public()
  @Post('phone/challenges/:challengeId/verify')
  @HttpCode(HttpStatus.OK)
  async verifyPhoneSignIn(
    @Param('challengeId') challengeId: string,
    @Body() body: unknown,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<SessionIssuedResponse> {
    if (!this.#apiPhoneSignIn() || !(this.provider instanceof FakeIdentityProvider))
      throw this.#notAvailable();
    const id = requireUuid(challengeId);
    const input = parseBody(phoneChallengeAnswer, body);
    const client = input.client ?? 'mobile';
    this.#requireAllowedOrigin(request);
    const outcome = await this.phones.confirm({
      purpose: 'sign_in',
      challengeId: id,
      code: input.code,
      userId: null,
      ip: clientIp(request),
    });
    if (!outcome.ok) throw phoneConfirmError(outcome);
    const signIn = await this.identities.signIn(this.provider.phoneIdentity(outcome.e164), client);
    return this.#completeSignIn(signIn, client, response);
  }

  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  async verifyMfa(@CurrentPrincipal() principal: Principal, @Body() body: unknown): Promise<SessionResponse> {
    return this.#mfa(principal, body, 'verify');
  }

  /** Spend a backup code instead of the second factor. Never changes ownership. */
  @Post('mfa/recovery')
  @HttpCode(HttpStatus.OK)
  async recoverMfa(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
  ): Promise<SessionResponse> {
    return this.#mfa(principal, body, 'recovery');
  }

  async #mfa(principal: Principal, body: unknown, kind: 'verify' | 'recovery'): Promise<SessionResponse> {
    const input = parseBody(mfaVerifyRequest, body);
    const decision = await this.limiter.consume(LIMITS.mfaAttempt(principal.userId));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
    const result =
      kind === 'verify'
        ? await this.mfa.verify(principal.userId, input.code)
        : await this.mfa.redeemBackupCode(principal.userId, input.code);
    if (result === 'unavailable') {
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'mfa_unavailable', 'MFA is not available');
    }
    if (result === 'invalid')
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_mfa_code', 'The code is not valid');
    await this.sessions.markMfaVerified(principal.sessionId);
    await writeAudit(this.db, this.clock, {
      action: kind === 'verify' ? 'mfa.verified' : 'mfa.recovered',
      actorUserId: principal.userId,
      subjectUserId: principal.userId,
      details: { sessionId: principal.sessionId },
    });
    return sessionView({ ...principal, mfaVerified: true });
  }

  #completeSignIn(outcome: SignInOutcome, client: ClientKind, response: HttpResponse): SessionIssuedResponse {
    if (!outcome.ok) throw signInError(outcome);
    if (client === 'web') setSessionCookies(response, outcome.session, this.clock.now());
    return sessionBody(
      outcome.session,
      { id: outcome.userId, displayName: outcome.displayName },
      client,
      outcome.accountCreated,
    );
  }

  #apiPhoneSignIn(): boolean {
    return this.provider.mode === 'fake' && this.config.WHATSAPP_MODE === 'fake';
  }

  #requireAllowedOrigin(request: HttpRequest): void {
    if (!originAllowed(request, this.config)) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'origin_not_allowed', 'This origin may not sign in');
    }
  }

  #notAvailable(): ApiError {
    return new ApiError(HttpStatus.NOT_FOUND, 'not_available', 'Not available in this configuration');
  }
}

export function phoneConfirmError(outcome: {
  ok: false;
  code: string;
  attemptsRemaining?: number;
  retryAfterSeconds?: number;
}): ApiError {
  switch (outcome.code) {
    case 'challenge_not_found':
      return new ApiError(HttpStatus.NOT_FOUND, 'challenge_not_found', 'Request a new code');
    case 'challenge_expired':
      return new ApiError(HttpStatus.GONE, 'challenge_expired', 'This code has expired. Request a new one.');
    case 'challenge_locked':
      return new ApiError(HttpStatus.GONE, 'challenge_locked', 'Too many wrong codes. Request a new one.');
    case 'invalid_code':
      return new ApiError(HttpStatus.BAD_REQUEST, 'invalid_code', 'The code is not correct', {
        attemptsRemaining: outcome.attemptsRemaining ?? 0,
      });
    case 'rate_limited':
      return rateLimited(outcome.retryAfterSeconds ?? 60);
    case 'phone_in_use':
      return new ApiError(
        HttpStatus.CONFLICT,
        'phone_in_use',
        'This number is verified on another account. Contact support to move it.',
      );
    case 'phone_is_sign_in_identity':
      return new ApiError(
        HttpStatus.CONFLICT,
        'phone_is_sign_in_identity',
        'You sign in with your current number. Link another sign-in method before changing it.',
      );
    default:
      return new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request', 'The request is not valid');
  }
}

export function sessionView(principal: Principal): SessionResponse {
  return {
    sessionId: principal.sessionId,
    userId: principal.userId,
    displayName: principal.displayName,
    authMode: principal.authMode,
    clientKind: principal.clientKind,
    mfaVerified: principal.mfaVerified,
    authenticatedAt: principal.authenticatedAt.toISOString(),
    activeShop: principal.activeShop,
  };
}

@Controller('v1/session')
export class SessionController {
  constructor(@Inject(SESSION_SERVICE) private readonly sessions: SessionService) {}

  @Get()
  current(@CurrentPrincipal() principal: Principal): SessionResponse {
    return sessionView(principal);
  }

  /** Sign out this session. */
  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async signOut(
    @CurrentPrincipal() principal: Principal,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<void> {
    await this.sessions.revoke(principal.sessionId, principal.userId, 'sign_out');
    if (principal.clientKind === 'web') clearSessionCookies(response);
  }
}
