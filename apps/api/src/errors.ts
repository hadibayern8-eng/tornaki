import { HttpException, HttpStatus } from '@nestjs/common';
import type { ErrorResponse } from '@tornaki/contracts';

/** An API error with a stable machine code (docs/architecture/data-api.md#identity-and-session-api). */
export class ApiError extends HttpException {
  constructor(status: HttpStatus, code: string, message: string, extra: Partial<ErrorResponse> = {}) {
    super({ code, message, ...extra } satisfies ErrorResponse, status);
  }
}

export const unauthenticated = (code = 'unauthenticated', message = 'Authentication required') =>
  new ApiError(HttpStatus.UNAUTHORIZED, code, message);

/** Same response whether the scope does not exist or belongs to someone else: no existence oracle. */
export const forbidden = (message = 'You do not have access to this resource') =>
  new ApiError(HttpStatus.FORBIDDEN, 'forbidden', message);

export const invalidRequest = (message = 'The request is not valid') =>
  new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request', message);

export const rateLimited = (retryAfterSeconds: number) =>
  new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limited', 'Too many attempts. Try again later.', {
    retryAfterSeconds,
  });

/** PostgreSQL unique_violation, optionally for one named constraint or index. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const pgError = error as { code?: string; constraint?: string };
  return pgError?.code === '23505' && (constraint === undefined || pgError.constraint === constraint);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Path identifiers are validated before they reach SQL. */
export function requireUuid(value: string | undefined): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw invalidRequest('Malformed identifier');
  return value.toLowerCase();
}
