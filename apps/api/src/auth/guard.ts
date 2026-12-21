import {
  Inject,
  Injectable,
  SetMetadata,
  createParamDecorator,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { HttpStatus } from '@nestjs/common';
import type { ApiConfig } from '../config.js';
import { ApiError, unauthenticated } from '../errors.js';
import { appendCookie, header, parseCookies, type HttpRequest, type HttpResponse } from '../http.js';
import { API_CONFIG, SESSION_SERVICE } from '../tokens.js';
import {
  isTokenShaped,
  sameDigest,
  type IssuedSession,
  type Principal,
  type SessionService,
} from './session.service.js';

/** Web session cookies (docs/decisions/0005). */
export const ACCESS_COOKIE = '__Host-tornaki_access';
export const REFRESH_COOKIE = '__Secure-tornaki_refresh';
/** The refresh cookie is sent only to the endpoints that use it. */
export const REFRESH_COOKIE_PATH = '/v1/auth/sessions';
export const CSRF_HEADER = 'x-csrf-token';
/**
 * Optional: the user ID a request belongs to (owner decision 45, P04-13). Tabs of one browser share
 * cookies, so a page can outlive its account; the request is then refused instead of running as
 * whoever signed in since. It only ever refuses: it never authenticates or grants anything.
 */
export const ACCOUNT_HEADER = 'x-tornaki-account';

const IS_PUBLIC = 'tornaki:public';

/** Marks a route that needs no session. Everything else is denied without one. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** The authenticated principal, set by SessionGuard. */
export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Principal => {
    const principal = context.switchToHttp().getRequest<HttpRequest>().principal;
    if (!principal) throw unauthenticated();
    return principal;
  },
);

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Browser requests that carry an Origin must come from an allowed origin. Requests without
 * one (mobile apps, server tools) are not browser cross-site requests.
 */
export function originAllowed(request: HttpRequest, config: Pick<ApiConfig, 'CORS_ORIGINS'>): boolean {
  const origin = header(request, 'origin');
  return origin === undefined || config.CORS_ORIGINS.includes(origin);
}

/**
 * Global guard: deny by default. A request authenticates either with
 * "Authorization: Bearer <access token>" (mobile) or the HttpOnly access cookie (web).
 * Cookie-authenticated unsafe requests also need the session's CSRF token in X-CSRF-Token
 * and an allowed Origin. The session is looked up in PostgreSQL on every request, so
 * revocation is immediate.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SESSION_SERVICE) private readonly sessions: SessionService,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<HttpRequest>();
    const authorization = header(request, 'authorization');
    let token: string | undefined;
    let viaCookie = false;
    if (authorization !== undefined) {
      token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(authorization)?.[1];
      if (!token) throw unauthenticated();
    } else {
      token = parseCookies(request).get(ACCESS_COOKIE);
      viaCookie = true;
    }
    if (!token) throw unauthenticated();

    const result = await this.sessions.authenticate(token);
    if (!result.ok) {
      throw result.code === 'session_expired'
        ? unauthenticated('session_expired', 'The session needs to be refreshed')
        : unauthenticated();
    }

    const account = header(request, ACCOUNT_HEADER);
    if (account !== undefined && account !== result.principal.userId) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'account_changed', 'Another account is signed in');
    }

    if (viaCookie && UNSAFE_METHODS.has(request.method.toUpperCase())) {
      const csrf = header(request, CSRF_HEADER);
      const valid =
        typeof csrf === 'string' &&
        isTokenShaped(csrf, 'csrf') &&
        result.csrfDigest !== null &&
        sameDigest(csrf, result.csrfDigest);
      if (!valid || !originAllowed(request, this.config)) {
        throw new ApiError(HttpStatus.FORBIDDEN, 'csrf_rejected', 'Missing or invalid CSRF protection');
      }
    }

    request.principal = result.principal;
    return true;
  }
}

function cookie(name: string, value: string, maxAgeSeconds: number, path: string): string {
  return `${name}=${value}; Path=${path}; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}; HttpOnly; Secure; SameSite=Strict`;
}

/** Set the web session cookies. Tokens never appear in a web response body. */
export function setSessionCookies(response: HttpResponse, issued: IssuedSession, now: Date): void {
  const lifetime = (issued.expiresAt.getTime() - now.getTime()) / 1000;
  appendCookie(response, cookie(ACCESS_COOKIE, issued.accessToken, lifetime, '/'));
  appendCookie(response, cookie(REFRESH_COOKIE, issued.refreshToken, lifetime, REFRESH_COOKIE_PATH));
}

export function clearSessionCookies(response: HttpResponse): void {
  appendCookie(response, cookie(ACCESS_COOKIE, '', 0, '/'));
  appendCookie(response, cookie(REFRESH_COOKIE, '', 0, REFRESH_COOKIE_PATH));
}
