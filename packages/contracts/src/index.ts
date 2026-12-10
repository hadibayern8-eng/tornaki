import { z } from 'zod';

/** GET /v1/health/live: the process is up. Never touches the database. */
export const livenessResponse = z.object({
  status: z.literal('ok'),
});
export type LivenessResponse = z.infer<typeof livenessResponse>;

/** GET /v1/health/ready: the process can serve traffic. 200 when ready, 503 otherwise. */
export const readinessResponse = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({
    database: z.object({
      ok: z.boolean(),
      latencyMs: z.number().nonnegative().optional(),
      error: z.string().optional(),
    }),
    schema: z.object({
      ok: z.boolean(),
      required: z.string(),
      applied: z.string().nullable(),
    }),
  }),
});
export type ReadinessResponse = z.infer<typeof readinessResponse>;

/**
 * Error body shared by every endpoint: a stable machine code plus a readable message.
 * Codes used by phase 01 are listed in docs/architecture/data-api.md#identity-and-session-api.
 */
export const errorResponse = z.object({
  code: z.string(),
  message: z.string(),
  retryAfterSeconds: z.number().int().nonnegative().optional(),
  attemptsRemaining: z.number().int().nonnegative().optional(),
});
export type ErrorResponse = z.infer<typeof errorResponse>;

// ---------------------------------------------------------------------------------------
// Identity, sessions and phone verification (phase 01)
// ---------------------------------------------------------------------------------------

/** The four sign-in methods of the business flow (Customer signup and checkout, step 1). */
export const signInMethod = z.enum(['google', 'apple', 'facebook', 'phone']);
export type SignInMethod = z.infer<typeof signInMethod>;

export const authMode = z.enum(['fake', 'cognito', 'disabled']);
export type AuthMode = z.infer<typeof authMode>;

export const clientKind = z.enum(['web', 'mobile']);
export type ClientKind = z.infer<typeof clientKind>;

export const locale = z.enum(['en', 'ar']);
export type Locale = z.infer<typeof locale>;

/** GET /v1/auth/config: what the sign-in screen may offer. Public. */
export const authConfigResponse = z.object({
  authMode,
  methods: z.array(signInMethod),
  /** Phone sign-in through this API's WhatsApp challenge (fake mode only; Cognito owns it otherwise). */
  apiPhoneSignIn: z.boolean(),
});
export type AuthConfigResponse = z.infer<typeof authConfigResponse>;

/** GET /v1/auth/fake/personas: registered synthetic identities. Exists only with AUTH_MODE=fake. */
export const fakePersonasResponse = z.object({
  personas: z.array(
    z.object({ id: z.string(), displayName: z.string(), method: signInMethod, hasAccount: z.boolean() }),
  ),
});
export type FakePersonasResponse = z.infer<typeof fakePersonasResponse>;

/**
 * POST /v1/auth/sessions: exchange a provider credential for a platform session.
 * The credential is a Cognito ID token, or "fake-<persona>" with AUTH_MODE=fake.
 */
export const signInRequest = z.object({
  credential: z.string().min(1).max(8192),
  client: clientKind,
});
export type SignInRequest = z.infer<typeof signInRequest>;

const sessionUser = z.object({ id: z.uuid(), displayName: z.string().nullable() });

/**
 * Successful sign-in or refresh. Mobile clients receive the tokens in the body and keep
 * them in OS-protected storage. Web clients receive them as HttpOnly cookies instead,
 * plus a CSRF token in the body that they keep in memory and send as X-CSRF-Token.
 */
export const sessionIssuedResponse = z.object({
  sessionId: z.uuid(),
  user: sessionUser,
  accountCreated: z.boolean(),
  accessExpiresAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  csrfToken: z.string().optional(),
});
export type SessionIssuedResponse = z.infer<typeof sessionIssuedResponse>;

/** POST /v1/auth/sessions/refresh. Web clients send no body; the refresh cookie is used. */
export const refreshRequest = z.object({ refreshToken: z.string().min(1).max(200).optional() });
export type RefreshRequest = z.infer<typeof refreshRequest>;

/** GET /v1/session: the current authenticated session. */
export const sessionResponse = z.object({
  sessionId: z.uuid(),
  userId: z.uuid(),
  displayName: z.string().nullable(),
  authMode,
  clientKind,
  mfaVerified: z.boolean(),
  authenticatedAt: z.iso.datetime(),
  activeShop: z.object({ retailerId: z.uuid(), shopId: z.uuid() }).nullable(),
});
export type SessionResponse = z.infer<typeof sessionResponse>;

export const staffAssignment = z.object({
  id: z.uuid(),
  role: z.enum(['owner', 'manager', 'cashier']),
  retailer: z.object({ id: z.uuid(), name: z.string() }),
  shop: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  grantedAt: z.iso.datetime(),
});
export type StaffAssignment = z.infer<typeof staffAssignment>;

/** GET /v1/me: the signed-in user's account. Phone numbers are masked. */
export const meResponse = z.object({
  user: sessionUser,
  identities: z.array(z.object({ id: z.uuid(), method: signInMethod, linkedAt: z.iso.datetime() })),
  phone: z.object({ masked: z.string(), verifiedAt: z.iso.datetime() }).nullable(),
  assignments: z.array(staffAssignment),
});
export type MeResponse = z.infer<typeof meResponse>;

/** POST /v1/me/identities: link another identity, proved by a fresh credential for it. */
export const linkIdentityRequest = z.object({ credential: z.string().min(1).max(8192) });
export type LinkIdentityRequest = z.infer<typeof linkIdentityRequest>;

export const linkIdentityResponse = z.object({
  identity: z.object({ id: z.uuid(), method: signInMethod, linkedAt: z.iso.datetime() }),
  alreadyLinked: z.boolean(),
});
export type LinkIdentityResponse = z.infer<typeof linkIdentityResponse>;

/** POST /v1/auth/phone/challenges and POST /v1/me/phone/challenges. */
export const phoneChallengeRequest = z.object({
  phone: z.string().min(1).max(40),
  /** ISO 3166-1 alpha-2 country for numbers typed in national form, e.g. "LB". */
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  locale: locale.default('en'),
});
export type PhoneChallengeRequest = z.infer<typeof phoneChallengeRequest>;

export const phoneChallengeResponse = z.object({
  challengeId: z.uuid(),
  maskedPhone: z.string(),
  expiresAt: z.iso.datetime(),
  resendAvailableAt: z.iso.datetime(),
  /** "uncertain" when the provider timed out: the code may still arrive. */
  delivery: z.enum(['sent', 'uncertain']),
});
export type PhoneChallengeResponse = z.infer<typeof phoneChallengeResponse>;

/** Six digits. Arabic-Indic digits are accepted and converted on the server. */
export const phoneChallengeAnswer = z.object({
  code: z.string().min(1).max(20),
  client: clientKind.optional(),
});
export type PhoneChallengeAnswer = z.infer<typeof phoneChallengeAnswer>;

export const verifiedPhoneResponse = z.object({
  phone: z.object({ masked: z.string(), verifiedAt: z.iso.datetime() }),
});
export type VerifiedPhoneResponse = z.infer<typeof verifiedPhoneResponse>;

/** POST /v1/auth/mfa/verify and /v1/auth/mfa/recovery. */
export const mfaVerifyRequest = z.object({ code: z.string().min(1).max(64) });
export type MfaVerifyRequest = z.infer<typeof mfaVerifyRequest>;

/** POST /v1/shops/{shopId}/shift and GET /v1/shops/{shopId}/staff-context. */
export const staffContextResponse = z.object({
  retailer: z.object({ id: z.uuid(), name: z.string() }),
  shop: z.object({ id: z.uuid(), name: z.string() }),
  role: z.enum(['manager', 'cashier']).nullable(),
  isOwner: z.boolean(),
  capabilities: z.array(z.string()),
});
export type StaffContextResponse = z.infer<typeof staffContextResponse>;

export const assignmentListResponse = z.object({
  assignments: z.array(
    staffAssignment.extend({
      user: sessionUser,
      status: z.enum(['active', 'revoked']),
      revokedAt: z.iso.datetime().nullable(),
    }),
  ),
});
export type AssignmentListResponse = z.infer<typeof assignmentListResponse>;

/** POST /v1/retailers/{retailerId}/assignments/{assignmentId}/revoke. Owner with MFA. */
export const revokeAssignmentRequest = z.object({ reason: z.string().trim().min(1).max(500) });
export type RevokeAssignmentRequest = z.infer<typeof revokeAssignmentRequest>;
