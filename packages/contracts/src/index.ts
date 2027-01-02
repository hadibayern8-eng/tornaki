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
  /** Safe, client-facing facts that explain a refusal (billing since phase 02, programs since phase 03). */
  details: z.record(z.string(), z.unknown()).optional(),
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
  /** `current` (owner decision 77): this session was opened with it. None is, when the session names no method. */
  identities: z.array(
    z.object({ id: z.uuid(), method: signInMethod, linkedAt: z.iso.datetime(), current: z.boolean() }),
  ),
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

/**
 * Proving who you are for one change of the sign-in methods (owner decision 77; data-api.md). The change is named
 * with the confirmation, and the proof counts for that one only. No request carries a number.
 */
export const identityChange = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('add'), method: z.enum(['google', 'apple', 'facebook']) }),
  z.strictObject({ operation: z.literal('remove'), identityId: z.uuid().toLowerCase() }),
]);
export const identityProofRequest = z.strictObject({
  change: identityChange,
  credential: z.string().min(1).max(8192),
});
export const identityProofPhoneRequest = z.strictObject({
  change: identityChange,
  locale: locale.default('en'),
});
export const identityProofCodeAnswer = z.strictObject({
  challengeId: z.uuid(),
  code: z.string().min(1).max(20),
});
export const identityProofResponse = z.object({
  method: signInMethod,
  change: identityChange,
  provedUntil: z.iso.datetime(),
});
export type IdentityProofResponse = z.infer<typeof identityProofResponse>;
/** GET /v1/me/identities/proof: the methods that can confirm, and the proof of this session that stands. */
export const identityProofStatusResponse = z.object({
  methods: z.array(z.object({ method: signInMethod, maskedPhone: z.string().optional() })),
  recentlyAuthenticated: z.boolean(),
  proof: identityProofResponse.nullable(),
});
export type IdentityProofStatusResponse = z.infer<typeof identityProofStatusResponse>;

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

/**
 * POST /v1/shops/{shopId}/shift (with an Idempotency-Key per shop selection; a replay answers
 * with the present state, never the stored one) and GET /v1/shops/{shopId}/staff-context.
 */
export const staffContextResponse = z.object({
  retailer: z.object({ id: z.uuid(), name: z.string() }),
  shop: z.object({ id: z.uuid(), name: z.string() }),
  role: z.enum(['manager', 'cashier']).nullable(),
  isOwner: z.boolean(),
  capabilities: z.array(z.string()),
  /**
   * Phase 02: what cashiers see of the retailer's subscription (business flow revision R3,
   * rule 20): active, payment confirmation pending, frozen, or inactive. Never billing details.
   */
  operationalStatus: z.enum(['active', 'payment_pending', 'frozen', 'inactive']).optional(),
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

/**
 * POST /v1/retailers/{retailerId}/assignments/{assignmentId}/revoke (owner with MFA) and
 * POST /v1/shops/{shopId}/assignments/{assignmentId}/revoke (same-shop manager, revision R4).
 */
export const revokeAssignmentRequest = z.object({ reason: z.string().trim().min(1).max(500) });
export type RevokeAssignmentRequest = z.infer<typeof revokeAssignmentRequest>;

// ---------------------------------------------------------------------------------------
// Retailer onboarding, verification, billing and platform operations (phase 02)
// ---------------------------------------------------------------------------------------

const countryCode = z.string().regex(/^[A-Z]{2}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
export const planCode = z.enum(['basic', 'growth', 'platinum']);
export const termMonths = z.union([z.literal(1), z.literal(3), z.literal(12)]);
export const renewalMode = z.enum(['automatic', 'manual']);

/** POST /v1/retailers: the signed-in user registers a retailer and becomes its owner. */
export const registerRetailerRequest = z.object({
  legalName: text(200),
  tradeName: text(200).optional(),
  countryCode,
  billingEmail: z.email().max(254),
  whatsappBillingOptIn: z.boolean().default(false),
  taxRegistered: z.boolean().optional(),
});
export type RegisterRetailerRequest = z.infer<typeof registerRetailerRequest>;

export const updateRetailerRequest = z.object({
  billingEmail: z.email().max(254).optional(),
  whatsappBillingOptIn: z.boolean().optional(),
  taxRegistered: z.boolean().optional(),
});

export const createBrandRequest = z.object({
  name: text(120),
  /** Operating under a third-party brand name (for example a franchise): authorization evidence is required. */
  thirdPartyBrand: z.boolean().default(false),
});

/**
 * Whether staff can suspend a bill in the shop's POS (owner decision 42). Only `supported` permits
 * new parking; `unknown` is the default until the retailer confirms it.
 */
export const posParking = z.enum(['supported', 'unsupported', 'unknown']);
export type PosParking = z.infer<typeof posParking>;

export const createShopRequest = z.object({
  brandId: z.uuid(),
  name: text(120),
  timeZone: z
    .string()
    .regex(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/)
    .max(64),
  addressLine: text(300),
  city: text(120),
  countryCode,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  floorUnit: text(60).optional(),
  posParking: posParking.default('unknown'),
});

/** Evidence travels as base64 inside JSON (5 MB decoded at most); the server sniffs the real type. */
export const uploadEvidenceRequest = z.object({
  requirementCode: z.string().regex(/^[a-z_]{1,64}$/),
  contentType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
  dataBase64: z.string().min(4).max(7_000_000),
});

export const renameShopRequest = z.object({ name: text(120) });

/** POST /v1/retailers/{retailerId}/shops/{shopId}/pos-parking (owner with MFA). */
export const shopPosParkingRequest = z.strictObject({ posParking });

export const reviewDecisionRequest = z.object({
  decision: z.enum(['approve', 'request_info', 'reject']),
  reason: text(1000).optional(),
});

export const moderationDecisionRequest = z.object({
  decision: z.enum(['approve', 'reject']),
  reason: text(1000).optional(),
});

export const selectPlanRequest = z.object({ plan: planCode, term: termMonths, renewalMode });

export const quoteRequest = z.object({
  kind: z.enum(['addon', 'extension', 'upgrade']),
  term: termMonths.optional(),
  plan: planCode.optional(),
  count: z.number().int().min(1).max(50).optional(),
  /** Extension with a scheduled shop removal (R9): keep the shops, or confirm the removal. */
  keepScheduledRemovals: z.boolean().optional(),
});

export const commitChangeRequest = z.object({ quoteId: z.uuid() });
export const downgradeRequest = z.object({ plan: planCode });
export const renewalModeRequest = z.object({ mode: renewalMode });

export const createInvitationRequest = z.object({
  role: z.enum(['manager', 'cashier']),
  /** Invite an existing user by user ID; otherwise a shareable link is issued. */
  inviteeUserId: z.uuid().optional(),
});

export const acceptInvitationRequest = z.object({ token: z.string().regex(/^tki_[A-Za-z0-9_-]{43}$/) });

export const proposeResolutionRequest = z.object({
  resolution: z.enum(['settled', 'not_settled']),
  capturedAt: z.iso.datetime().optional(),
  evidenceReference: text(200),
  note: text(1000).optional(),
});

export const approvalRequest = z.object({ approve: z.boolean() });

export const proposeAdjustmentRequest = z.object({
  attemptId: z.uuid(),
  amountMinor: z.number().int().positive(),
  destination: z.enum(['original_method', 'account_credit']),
  note: text(500),
});

export const proposeBankTransferRequest = z.object({
  invoiceReference: z.string().regex(/^TK-[0-9]{4}-[0-9]{6,}$/),
  amountMinor: z.number().int().positive(),
  bankReference: text(100),
  valueDate: z.iso.date(),
});

/** The amount is fixed by the R6 formula; if sent, it must equal it. */
export const proposeCompensationRequest = z.object({
  amountMinor: z.number().int().min(0).optional(),
  note: text(1000),
});

export const proposeRefundRequest = z.object({ note: text(1000).optional() });

export const grantPlatformRoleRequest = z.object({
  userId: z.uuid(),
  role: z.enum([
    'platform_admin',
    'verification_reviewer',
    'moderator',
    'finance_operator',
    'finance_approver',
  ]),
});

export const fakeCheckoutRequest = z.object({ outcome: z.enum(['pay', 'decline']) });

// ---------------------------------------------------------------------------------------
// Loyalty programs, ledger foundation and cashier tiles (phase 03)
// ---------------------------------------------------------------------------------------

const localDate = z.iso.date();
const localTime = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);
const spendCurrency = z.enum(['USD', 'LBP']);
const intIn = (min: number, max: number) => z.number().int().min(min).max(max);

/**
 * The three Basic templates (business flow: Program template catalog): item stamp card
 * (`stamps`), visit card (`visits`) and spend target (`points`). Amounts in minor units.
 */
export const programEarning = z.discriminatedUnion('mechanic', [
  z.object({
    mechanic: z.literal('stamps'),
    threshold: intIn(1, 1_000_000),
    stampsPerItem: intIn(1, 10),
    /** What counts as a qualifying item, for example "Coffee cup". */
    qualifyingItem: text(60),
  }),
  z.object({
    mechanic: z.literal('visits'),
    threshold: intIn(1, 1_000_000),
    currency: spendCurrency,
    /** The published minimum spend of one qualifying transaction (inclusive). */
    minSpendMinor: intIn(1, 1_000_000_000_000),
  }),
  z.object({
    mechanic: z.literal('points'),
    threshold: intIn(1, 1_000_000),
    currency: spendCurrency,
    unitMinor: intIn(1, 100_000_000),
    pointsPerUnit: intIn(1, 1_000),
  }),
]);

export const programReward = z.union([
  z.object({ kind: z.literal('item'), description: text(80) }),
  z.object({ kind: z.literal('discount'), description: text(80), percent: intIn(1, 100) }),
  z.object({
    kind: z.literal('discount'),
    description: text(80),
    amountMinor: intIn(1, 100_000_000),
    currency: spendCurrency,
  }),
]);

/**
 * POST /v1/retailers/{id}/programs (create a draft) and PUT …/programs/{programId} (edit a draft,
 * with the draft revision last read). Owner with MFA, or a manager for shops in their scope.
 */
export const programDraftRequest = z.object({
  brandId: z.uuid(),
  shopIds: z.array(z.uuid()).min(1).max(200),
  name: text(60),
  description: z.string().max(400).default(''),
  emblem: z.enum(['cup', 'bag', 'gift', 'star', 'heart', 'leaf', 'scissors', 'book']),
  earning: programEarning,
  reward: programReward,
  sharing: z.enum(['sharing', 'exclusive']),
  returnPolicy: z.enum(['honor_until_deadline', 'pause_until_requalified']),
  schedule: z.object({
    timeZone: z.string().min(1).max(64),
    startDate: localDate,
    endDate: localDate,
    endCutoff: localTime,
  }),
});
export type ProgramDraftRequest = z.infer<typeof programDraftRequest>;

export const updateProgramDraftRequest = programDraftRequest.extend({ draftRevision: intIn(1, 1_000_000) });

/** POST …/programs/{programId}/corrections: name, description or emblem of a published program. */
export const programCorrectionRequest = z
  .object({
    name: text(60).optional(),
    description: z.string().max(400).optional(),
    emblem: z.enum(['cup', 'bag', 'gift', 'star', 'heart', 'leaf', 'scissors', 'book']).optional(),
    reason: text(300),
  })
  .refine((body) => body.name !== undefined || body.description !== undefined || body.emblem !== undefined, {
    message: 'Change at least one of name, description or emblem',
  });

/** POST …/programs/{programId}/extension-preview and …/extend. */
export const programExtensionRequest = z.object({ endDate: localDate });

/** POST /v1/retailers/{id}/contact-email/verify. */
export const contactEmailCodeRequest = z.object({ code: z.string().min(1).max(20) });

/**
 * POST /v1/shops/{shopId}/program-selection: which programs a purchase could credit (preview).
 * Transaction-wide facts once: `currency` and `transactionSpendMinor` (the whole transaction, read
 * by every visit card). Program-specific facts per program, in `programs[]`: `itemCount` (that
 * stamp card's qualifying items) and `eligibleSpendMinor` (that spend target's eligible spend).
 * Amounts are integer minor units of `currency`. Unknown fields are refused (400), including the
 * former shared `itemCount` and `spendMinor`: a shared item count could credit unrelated programs.
 * An entry for a program that is not a candidate at this shop, a repeated entry, or a field the
 * program's template does not read is refused as a whole (422 `selection_inputs_invalid`).
 */
export const programSelectionInput = z.strictObject({
  programId: z.uuid(),
  itemCount: intIn(0, 1_000).optional(),
  eligibleSpendMinor: intIn(0, 1_000_000_000_000).optional(),
});

export const programSelectionRequest = z.strictObject({
  currency: spendCurrency.optional(),
  transactionSpendMinor: intIn(0, 1_000_000_000_000).optional(),
  programs: z.array(programSelectionInput).max(50).default([]),
});

// ---------------------------------------------------------------------------------------
// Phase 04: checkout, web claims, settlement and outage receipts
// (docs/architecture/data-api.md, Checkout API; docs/decisions/0017-checkout-transactions.md)
// ---------------------------------------------------------------------------------------

/**
 * A receipt reference or till as typed: validated and normalized by the server
 * (`normalizeReceiptReference`, `normalizeTillId` in @tornaki/domain); identifiers, never numbers.
 */
const identifierText = (max: number) => z.string().min(1).max(max);
/** The purchase QR's bearer token: `tq_` and 43 base64url characters (32 random bytes). */
export const qrTokenShape = /^tq_[A-Za-z0-9_-]{43}$/;
/** The private pending claim's bearer token: `tp_` and 43 base64url characters. */
export const pendingTokenShape = /^tp_[A-Za-z0-9_-]{43}$/;
const expectedVersion = intIn(1, 1_000_000);

/**
 * POST /v1/shops/{shopId}/sales (Idempotency-Key): create a purchase and issue its first QR. The
 * purchase inputs follow `programSelectionRequest` (transaction facts once, program facts per
 * program). `offerId` attaches a capped or customer-specific offer. Whether the sale may be parked
 * comes from the shop's own setting, never from the request (owner decision 42): unknown fields are
 * refused.
 */
export const createSaleRequest = z.strictObject({
  currency: spendCurrency.optional(),
  transactionSpendMinor: intIn(0, 1_000_000_000_000).optional(),
  programs: z.array(programSelectionInput).max(50).default([]),
  offerId: z.uuid().optional(),
  receiptReference: identifierText(80).optional(),
  tillId: identifierText(40).optional(),
});
export type CreateSaleRequest = z.infer<typeof createSaleRequest>;

/** POST /v1/sales/{saleId}/edit (Idempotency-Key): invalidate the live QR before its first scan. */
export const saleVersionRequest = z.strictObject({ expectedVersion });

/**
 * POST /v1/sales/{saleId}/qr (Idempotency-Key): issue a fresh QR after Edit (with the corrected
 * inputs) or after the first-scan window expired unscanned (inputs omitted: the existing ones).
 */
export const issueQrRequest = z.strictObject({
  expectedVersion,
  inputs: z
    .strictObject({
      currency: spendCurrency.optional(),
      transactionSpendMinor: intIn(0, 1_000_000_000_000).optional(),
      programs: z.array(programSelectionInput).max(50).default([]),
      receiptReference: identifierText(80).optional(),
      tillId: identifierText(40).optional(),
    })
    .optional(),
});

/** POST /v1/sales/{saleId}/confirm-paid (Idempotency-Key). */
export const confirmPaidRequest = z.strictObject({
  expectedVersion,
  receiptReference: identifierText(80).optional(),
  tillId: identifierText(40).optional(),
});

/** POST /v1/sales/{saleId}/void (Idempotency-Key): only after a failed payment or a cancelled POS bill. */
export const voidSaleRequest = z.strictObject({
  expectedVersion,
  reason: z.enum(['payment_failed', 'bill_cancelled']),
});

/** POST /v1/claims/scan (public, rate-limited): register a first scan, or reopen one's own. */
export const scanRequest = z.strictObject({
  qrToken: z.string().regex(qrTokenShape),
  pendingToken: z.string().regex(pendingTokenShape).optional(),
});

/** POST /v1/claims/pending (public): read one's own open pending claim. */
export const pendingClaimReadRequest = z.strictObject({ pendingToken: z.string().regex(pendingTokenShape) });

/**
 * POST /v1/claims (signed in; Idempotency-Key): complete a pending claim. `programIds` is the
 * customer's choice when an exclusive program is eligible: exactly one offered option.
 */
export const claimRequest = z.strictObject({
  pendingToken: z.string().regex(pendingTokenShape),
  programIds: z.array(z.uuid()).max(50).optional(),
});

/** POST /v1/claims/lookup (signed in): a camera re-read of a consumed QR by its claimant. */
export const claimLookupRequest = z.strictObject({ qrToken: z.string().regex(qrTokenShape) });

/**
 * POST /v1/outage-claims (signed in; Idempotency-Key): an outage receipt claim with its proof of
 * purchase (5 MB decoded at most; the server sniffs the real type).
 */
export const outageClaimRequest = z.strictObject({
  shopId: z.uuid(),
  purchasedAt: z.iso.datetime({ offset: true }),
  receiptReference: identifierText(80),
  tillId: identifierText(40).optional(),
  evidence: z.strictObject({
    contentType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
    dataBase64: z.string().min(4).max(7_000_000),
  }),
});

/**
 * POST /v1/shops/{shopId}/outage-claims/{id}/decision (same-shop manager; Idempotency-Key). An
 * approval states the purchase inputs the manager confirmed against the POS record and, when the
 * purchase had several options, the programs of the one the customer chose.
 */
export const outagePurchaseInputs = z.strictObject({
  currency: spendCurrency.optional(),
  transactionSpendMinor: intIn(0, 1_000_000_000_000).optional(),
  programs: z.array(programSelectionInput).max(50).default([]),
});

export const outageDecisionRequest = z.strictObject({
  expectedVersion,
  decision: z.enum(['approve', 'reject', 'refer_to_support']),
  reason: z.string().trim().min(1).max(500),
  inputs: outagePurchaseInputs.optional(),
  programIds: z.array(z.uuid()).max(50).optional(),
});

/**
 * POST /v1/shops/{shopId}/outage-claims/{id}/preview (same-shop manager; writes nothing). Without
 * `inputs`: the programs that were open at the original purchase time, with what to enter for each.
 * With `inputs`: also the options the purchase had then.
 */
export const outagePreviewRequest = z.strictObject({ inputs: outagePurchaseInputs.optional() });

/**
 * One page of a list ordered by (time, id): GET /v1/shops/{shopId}/outage-claims and
 * GET /v1/shops/{shopId}/sales. `cursor` is the `nextCursor` of the previous page.
 */
export const PAGE_LIMIT_MAX = 50;
export const pageQuery = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_LIMIT_MAX).default(20),
});
export type PageQuery = z.infer<typeof pageQuery>;

/**
 * One page of a phase 05 list (owner decision 53, P05-18). `cursor` is the previous page's `nextCursor`:
 * `<list>.<id>`, naming the list, view and order it continues and the last record shown. A cursor of
 * another list, view, order, account or shop is refused (`invalid_request`).
 */
export const listPageQuery = z.object({
  cursor: z
    .string()
    .regex(/^[a-z][a-z_-]{0,59}\.[0-9a-f-]{36}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_LIMIT_MAX).default(20),
});

/**
 * PUT /v1/me/notices/seen (customer; owner decision 87, C8-D07): the notices were shown, up to the `arrived` of the
 * answer on screen. A mark that is only ever raised: sending it again changes nothing, so it needs no Idempotency-Key.
 */
export const noticesSeenRequest = z.strictObject({
  arrived: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});

/**
 * GET /v1/me/wallet: one page of the customer's programs (owner decision 66, D4). `current` holds those
 * with something still to earn or collect, `past` the others; without `view`, all of them as before.
 */
export const walletQuery = listPageQuery.extend({ view: z.enum(['current', 'past']).optional() });
export type WalletQuery = z.infer<typeof walletQuery>;

/**
 * GET /v1/outage-claims/shops: one page of the active shops a customer can name, by name. `q` narrows
 * it to shops whose own name or brand contains the text; it is not a discovery search (phase 06).
 */
export const outageShopQuery = pageQuery.extend({ q: z.string().trim().max(60).default('') });
export type OutageShopQuery = z.infer<typeof outageShopQuery>;

/** Outage review views: what waits for the manager, what went to support, what was decided. */
export const outageReviewView = z.enum(['pending', 'support', 'history']);
export type OutageReviewView = z.infer<typeof outageReviewView>;

// ---------------------------------------------------------------------------------------
// Phase 05: returns, corrections, reward collection, complaints, wallet and deletion intake
// (docs/architecture/data-api.md, Phase 05 API; docs/decisions/0021-returns-rewards-complaints.md)
// ---------------------------------------------------------------------------------------

export const purchaseKind = z.enum(['sale', 'outage_claim']);
export type PurchaseKindName = z.infer<typeof purchaseKind>;

/**
 * Returned or restated purchase inputs, in the purchase request's own shape (`programSelectionRequest`):
 * an item stamp card's `programs[].itemCount`, a visit card's `transactionSpendMinor` (one fact of the
 * whole transaction) and a spend target's `programs[].eligibleSpendMinor`, in minor units of `currency`.
 */
export const changeInputs = z.strictObject({
  currency: spendCurrency.optional(),
  transactionSpendMinor: intIn(0, 1_000_000_000_000).optional(),
  programs: z.array(programSelectionInput).max(50).default([]),
});
export type ChangeInputs = z.infer<typeof changeInputs>;

const changeReason = text(300);

/**
 * POST /v1/shops/{shopId}/purchases/{kind}/{purchaseId}/returns (same-shop manager; Idempotency-Key).
 * A reason always; the POS return reference when the purchase carries a receipt reference (D3).
 * `full` returns everything that remains; otherwise `returned` states what was taken back.
 */
export const returnRequest = z
  .strictObject({
    reason: changeReason,
    posReference: identifierText(80).optional(),
    posTillId: identifierText(40).optional(),
    /**
     * The refund's own business date in the POS (owner decision 52, D5): required with `posReference`,
     * from the purchase's business date to the shop's business date today. Part of the refund's identity.
     */
    posBusinessDate: localDate.optional(),
    full: z.boolean().default(false),
    returned: changeInputs.optional(),
  })
  .refine((body) => body.full !== (body.returned !== undefined), {
    message: 'Send either full: true or the returned inputs',
  });

/** POST �/corrections (same-shop manager; Idempotency-Key): the purchase's actual inputs (D5). */
export const correctionRequest = z.strictObject({ reason: changeReason, actual: changeInputs });

/** POST �/returns/{changeId}/corrections: what that return actually took back (zero undoes it). */
export const returnCorrectionRequest = z.strictObject({ reason: changeReason, returned: changeInputs });

/** GET /v1/shops/{shopId}/purchases: by platform reference, or by POS receipt and business date. */
export const purchaseLookupQuery = z.union([
  z.object({ reference: z.string().trim().min(1).max(20) }),
  z.object({ receipt: identifierText(80), date: localDate, till: identifierText(40).optional() }),
]);

/** POST /v1/shops/{shopId}/reward-cases/{caseId}/resolution (same-shop manager). */
export const caseResolutionRequest = z.strictObject({
  outcome: z.enum(['kept_by_customer', 'settled_at_till', 'other', 'manager_released']),
  reason: text(500),
});

/** POST /v1/shops/{shopId}/reward-collections (cashier; Idempotency-Key): verify a short code. */
export const rewardCodeRequest = z.strictObject({ code: z.string().min(1).max(20) });

/** The collection QR's bearer token: `tc_` and 43 base64url characters (32 random bytes). */
export const collectionTokenShape = /^tc_[A-Za-z0-9_-]{43}$/;
export const collectionTokenRequest = z.strictObject({ token: z.string().regex(collectionTokenShape) });

/** POST /v1/reward-collections/{attemptId}/handover-report (cashier): handed over, not confirmed. */
export const handoverReportRequest = z.strictObject({ note: z.string().trim().min(1).max(500).optional() });

/**
 * POST /v1/me/rewards/{rewardId}/handover (customer; Idempotency-Key): answer one cashier's handover
 * report. `reviewId` is the review the customer was shown (`handover.reviewId` of the reward); the
 * answer resolves that review only (owner decision 52, P05-07).
 */
export const handoverAnswerRequest = z.strictObject({
  reviewId: z.uuid(),
  answer: z.enum(['received', 'not_received']),
});

/** GET /v1/shops/{shopId}/complaints?view=: the manager's complaint views (owner decision 52, P05-08). */
export const shopComplaintView = z.enum(['actionable', 'support', 'rejected', 'appeal_ended', 'resolved']);
export const shopComplaintsQuery = listPageQuery.extend({ view: shopComplaintView.default('actionable') });

/** GET /v1/shops/{shopId}/reward-cases?status=: open or resolved review cases, one page. */
export const rewardCasesQuery = listPageQuery.extend({
  status: z.enum(['open', 'resolved']).default('open'),
});

/** GET /v1/platform/support/complaints?view=: support's queue or its resolved complaints, one page. */
export const supportQueueQuery = listPageQuery.extend({ view: z.enum(['open', 'resolved']).default('open') });

/** POST /v1/me/rewards/{rewardId}/complaints (customer; Idempotency-Key): text only (D11). */
export const complaintRequest = z.strictObject({ shopId: z.uuid(), description: text(1000) });

/** A manager's or support's message on a complaint. */
export const complaintMessageRequest = z.strictObject({ message: text(1000) });

/** Uphold or reject, with a reason (D10). */
export const complaintDecisionRequest = z.strictObject({
  outcome: z.enum(['upheld', 'rejected']),
  reason: text(500),
});

/** POST /v1/platform/support/complaints/{id}/notes (support): investigation or pickup coordination. */
export const supportNoteRequest = z.strictObject({
  kind: z.enum(['note', 'pickup_note']),
  message: text(1000),
});

/** POST /v1/me/deletion-request (customer; Idempotency-Key): explicit confirmation (D15). */
export const deletionRequestBody = z.strictObject({
  confirm: z.literal(true),
  channel: z.enum(['app', 'web']),
});

/**
 * Proving who you are for a deletion request (owner decision 75, D8). No request carries a number: the server
 * sends the code to the account's own sign-in number. A credential is one confirmation: presented again it gives no
 * other proof (owner decision 75C). With AUTH_MODE=fake it names the confirmation, "fake-<persona>.<attempt>".
 */
export const deletionProofRequest = z.strictObject({ credential: z.string().min(1).max(8192) });
export const deletionProofPhoneRequest = z.strictObject({ locale: locale.default('en') });
export const deletionProofCodeAnswer = z.strictObject({
  challengeId: z.uuid(),
  code: z.string().min(1).max(20),
});
export const deletionProofResponse = z.object({ method: signInMethod, provedUntil: z.iso.datetime() });
export type DeletionProofResponse = z.infer<typeof deletionProofResponse>;

/**
 * A keyset page of the customer's or the shop's history, newest first (owner decision 53, P05-14 and
 * P05-18): the cursor names the history and the kind and ID of the last record shown.
 */
export const historyQuery = listPageQuery;

// ---------------------------------------------------------------------------------------
// Phase 06 checkpoint 2 (owner decision 59; docs/decisions/0022, section 3.4; data-api.md, Phase 06)
// ---------------------------------------------------------------------------------------

/**
 * PUT /v1/platform/flags/{key}/scopes/{scopeKind}/{scopeRef} (platform administrator with MFA;
 * Idempotency-Key). The reason is checked by the service (10 to 500 characters after trimming), so a missing
 * or short one gets its own code, `reason_required`.
 */
export const flagChangeRequest = z.strictObject({
  state: z.enum(['on', 'off', 'inherit']),
  expectedVersion: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  reason: z.string().max(2000).optional(),
});
export type FlagChangeRequest = z.infer<typeof flagChangeRequest>;

/** GET /v1/platform/flags/{key}/changes: newest first, one page. */
export const flagHistoryQuery = listPageQuery;

/** One weekly opening period: validated by @tornaki/domain/retail, which names each problem. */
export const openingPeriod = z.strictObject({
  weekday: z.number().int(),
  opensAt: z.string().max(5),
  closesAt: z.string().max(5),
});
export type OpeningPeriodInput = z.infer<typeof openingPeriod>;

/**
 * PUT /v1/retailers/{retailerId}/shops/{shopId}/opening-hours (owner with MFA; Idempotency-Key): the whole
 * week replaces the stored one, only if `expectedRevision` is still the stored week's revision.
 */
export const openingHoursRequest = z.strictObject({
  expectedRevision: z.string().regex(/^[0-9a-f]{16}$/),
  periods: z.array(openingPeriod).max(50),
});
export type OpeningHoursRequest = z.infer<typeof openingHoursRequest>;

// ---------------------------------------------------------------------------------------
// Phase 06 checkpoint 3: consent, preferences and devices (owner decision 61; docs/decisions/0022,
// sections 5 and 7.9). Customer routes only; the customer is always the signed-in user.
// ---------------------------------------------------------------------------------------

/** GET /v1/me/marketing: the customer's brands, one page (cursor list `marketing-brands`). */
export const marketingQuery = listPageQuery;

/**
 * POST /v1/me/brands/{brandId}/marketing-consent (Idempotency-Key): the explicit desired state, never a
 * toggle. Giving consent names the wording the customer was shown; its language is recorded as the one
 * displayed. A withdrawal needs no wording (owner decision 62, P06-09): one sent by an earlier client is
 * accepted, ignored and never recorded. Only the `settings` surface exists in checkpoint 3.
 */
export const marketingConsentRequest = z.discriminatedUnion('granted', [
  z.strictObject({ granted: z.literal(true), wordingId: z.uuid(), surface: z.enum(['settings']) }),
  z.strictObject({
    granted: z.literal(false),
    wordingId: z.uuid().optional(),
    surface: z.enum(['settings']),
  }),
]);
export type MarketingConsentRequest = z.infer<typeof marketingConsentRequest>;

/** POST /v1/me/brands/{brandId}/mute and /v1/me/programs/{programId}/mute (Idempotency-Key). */
export const muteRequest = z.strictObject({ muted: z.boolean() });
export type MuteRequest = z.infer<typeof muteRequest>;

/**
 * POST /v1/me/devices, from the app's own (mobile) session. Idempotent per installation and sequence; a
 * session older than another one stored for the installation, or a sequence not above the stored one, changes
 * nothing (`stale: true` with its reason). The zone is the
 * device's configured IANA zone, validated by the server: an invalid one is ignored, never stored. The
 * device's clock is never sent: the server stamps every observation.
 */
export const deviceRegistrationRequest = z.strictObject({
  installationId: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  registrationSequence: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  platform: z.enum(['android', 'ios']),
  pushToken: z
    .string()
    .min(8)
    .max(4096)
    .regex(/^[!-~]+$/)
    .nullable()
    .optional(),
  osPermission: z.enum(['granted', 'denied', 'unknown', 'unavailable']),
  timeZone: z.string().max(100).optional(),
  language: z.enum(['en', 'ar']).optional(),
  appVersion: z.string().regex(/^[0-9A-Za-z.+_-]{1,40}$/),
});
export type DeviceRegistrationRequest = z.infer<typeof deviceRegistrationRequest>;

export const installationIdParam = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);
