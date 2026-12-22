import { REWARD_LIMITS, SHORT_CODE_ALPHABET } from './collection.js';

/**
 * The successful answers of the phase 05 commands, checked before a client ends the operation that
 * sent them (owner decision 53, P05-16; docs/architecture/data-api.md, "Phase 05 API"). Shared by the
 * web and the app so both accept exactly the same answers.
 *
 * A status of 200 or 201 says the request was judged, not that the client can read what was decided: an
 * empty, cut-off or malformed body, or one that names another record, is no answer. The client then
 * keeps the operation's key and exact request, as for a lost answer, and Try again sends that request
 * again, which the server answers from what it already recorded. These checks are about the answer's
 * shape and its association with the request; the transport only delivers bodies, and the server
 * decides every state.
 */

type Json = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHORT_CODE = new RegExp(`^[${SHORT_CODE_ALPHABET}]{${REWARD_LIMITS.codeLength}}$`);
/** An instant with its date, time and zone (the API sends `Date.toISOString()`). */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
export const isInstant = (value: unknown): value is string =>
  typeof value === 'string' && INSTANT.test(value) && !Number.isNaN(Date.parse(value));
const isNullableInstant = (value: unknown) => value === null || isInstant(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isCount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const same = (value: unknown, expected: string | undefined) => expected === undefined || value === expected;

/** The reward as every phase 05 answer describes it (`rewardView`). */
function isRewardFacts(value: unknown): boolean {
  if (!isObject(value)) return false;
  return (
    typeof value.programName === 'string' &&
    typeof value.description === 'string' &&
    (value.kind === 'item' || value.kind === 'discount') &&
    (value.percent === null || typeof value.percent === 'number') &&
    (value.amountMinor === null || isCount(value.amountMinor)) &&
    (value.currency === null || value.currency === 'USD' || value.currency === 'LBP')
  );
}

// ---- The customer's short code (ADR 0021, section 7) ------------------------------------------------

export type IssuedCode =
  /** A fresh code, shown until `expiresAt`. */
  | { kind: 'fresh'; code: string; expiresAt: string; serverTime: string }
  /**
   * The request had already issued a code, which cannot be shown again (only its digest is kept): the
   * customer asks for a new one deliberately (a new key). `active` says whether that code still works.
   */
  | { kind: 'recovered'; active: boolean; expiresAt: string | null; serverTime: string };

/**
 * POST /v1/me/rewards/{rewardId}/code. A fresh code (`recovered: false`, a six-character code that is
 * live until after the server's time) or a recovered request (`recovered: true`, `code: null`); anything
 * else is no answer (null).
 */
export function readIssuedCode(value: unknown): IssuedCode | null {
  if (!isObject(value) || !isInstant(value.serverTime) || typeof value.active !== 'boolean') return null;
  if (value.recovered === false) {
    if (typeof value.code !== 'string' || !SHORT_CODE.test(value.code) || value.active !== true) return null;
    if (!isInstant(value.expiresAt) || Date.parse(value.expiresAt) <= Date.parse(value.serverTime))
      return null;
    return { kind: 'fresh', code: value.code, expiresAt: value.expiresAt, serverTime: value.serverTime };
  }
  if (value.recovered === true) {
    if (value.code !== null || !isNullableInstant(value.expiresAt)) return null;
    return {
      kind: 'recovered',
      active: value.active,
      expiresAt: value.expiresAt as string | null,
      serverTime: value.serverTime,
    };
  }
  return null;
}

// ---- Collection: the cashier's attempt and the customer's confirmation -----------------------------

const ATTEMPT_STATUSES = new Set([
  'reserved',
  'qr_issued',
  'confirmed',
  'expired',
  'cancelled',
  'handover_review',
  'review_closed',
]);

/**
 * The cashier's collection attempt (verification, QR, cancel, handover report). `attemptId`, when
 * given, is the attempt the command was sent for; `statuses` the states that command can leave it in.
 */
export function isAttemptAnswer(value: unknown, expect: { attemptId?: string; statuses?: string[] } = {}) {
  if (!isObject(value)) return false;
  return (
    isUuid(value.attemptId) &&
    same(value.attemptId, expect.attemptId) &&
    typeof value.status === 'string' &&
    ATTEMPT_STATUSES.has(value.status) &&
    (expect.statuses === undefined || expect.statuses.includes(value.status)) &&
    (value.endReason === null || typeof value.endReason === 'string') &&
    isRewardFacts(value.reward) &&
    isInstant(value.collectionDeadline) &&
    typeof value.canReissue === 'boolean' &&
    isInstant(value.activeUntil) &&
    isNullableInstant(value.qrExpiresAt) &&
    isInstant(value.serverTime)
  );
}

/** The collection link in a QR answer: the web base, `/r/#t=` and the bearer token. */
const COLLECTION_LINK = /#t=tc_[A-Za-z0-9_-]{43}$/;

/**
 * POST /v1/reward-collections/{attemptId}/qr. The attempt is live with this QR (`qr` with its link and
 * expiry), or the request had already issued one, which cannot be shown again (`qr: null`, `lost`).
 */
export function readQrAnswer(
  value: unknown,
  attemptId: string,
): { qr: { url: string; expiresAt: string } | null; lost: boolean } | null {
  if (!isAttemptAnswer(value, { attemptId }) || !isObject(value)) return null;
  const qr = value.qr;
  if (qr === null || qr === undefined) return { qr: null, lost: value.status === 'qr_issued' };
  if (
    !isObject(qr) ||
    typeof qr.url !== 'string' ||
    !COLLECTION_LINK.test(qr.url) ||
    !isInstant(qr.expiresAt)
  )
    return null;
  if (value.status !== 'qr_issued') return null;
  return { qr: { url: qr.url, expiresAt: qr.expiresAt }, lost: false };
}

/** A collection the customer confirmed: by the QR, or by answering "received" to a handover report. */
export function isCollectedAnswer(value: unknown, rewardId?: string): boolean {
  if (!isObject(value)) return false;
  return (
    value.state === 'confirmed' &&
    isUuid(value.rewardId) &&
    same(value.rewardId, rewardId) &&
    isRewardFacts(value.reward) &&
    isInstant(value.collectedAt) &&
    isObject(value.shop) &&
    typeof value.shop.name === 'string' &&
    typeof value.replayed === 'boolean'
  );
}

/**
 * POST /v1/me/rewards/{rewardId}/handover: the answer to the review the customer was shown, for that
 * reward and that review only (owner decision 52, P05-07): "received" collects, "not received" releases.
 */
export function isHandoverAnswer(
  value: unknown,
  sent: { rewardId: string; reviewId: string; answer: 'received' | 'not_received' },
): boolean {
  if (!isObject(value) || value.reviewId !== sent.reviewId || value.rewardId !== sent.rewardId) return false;
  if (sent.answer === 'received') return isCollectedAnswer(value, sent.rewardId);
  return value.state === 'released' && isRewardFacts(value.reward) && typeof value.replayed === 'boolean';
}

// ---- Complaints (ADR 0021, section 6) --------------------------------------------------------------

const COMPLAINT_STATUSES = new Set(['open', 'rejected', 'upheld', 'closed']);

/**
 * A complaint as the customer, the shop's manager or support sees it after a command: the complaint it
 * was sent for (or, when filed, for this reward at this shop). Its status is the server's: a replay
 * answers with the complaint as it is now.
 */
export function isComplaintAnswer(
  value: unknown,
  expect: { complaintId?: string; rewardId?: string; shopId?: string },
): boolean {
  if (!isObject(value) || !isObject(value.shop) || !isObject(value.reward)) return false;
  return (
    isUuid(value.id) &&
    same(value.id, expect.complaintId) &&
    isText(value.reference) &&
    typeof value.status === 'string' &&
    COMPLAINT_STATUSES.has(value.status) &&
    isUuid(value.shop.id) &&
    same(value.shop.id, expect.shopId) &&
    isUuid(value.reward.id) &&
    same(value.reward.id, expect.rewardId) &&
    isInstant(value.filedAt) &&
    isInstant(value.firstResponseDueAt) &&
    isNullableInstant(value.firstRespondedAt) &&
    isNullableInstant(value.decidedAt) &&
    isInstant(value.serverTime)
  );
}

/** POST /v1/shops/{shopId}/reward-cases/{caseId}/resolution: that case, resolved with an outcome. */
export function isCaseResolution(value: unknown, caseId: string): boolean {
  if (!isObject(value)) return false;
  return (
    value.id === caseId &&
    value.status === 'resolved' &&
    isText(value.outcome) &&
    isInstant(value.resolvedAt) &&
    (value.reward === null || isRewardFacts(value.reward))
  );
}

// ---- Deletion intake (D15) -------------------------------------------------------------------------

/** POST /v1/me/deletion-request: the received request and what is still pending. */
export function isDeletionAnswer(value: unknown): boolean {
  if (!isObject(value) || !isObject(value.request) || !isObject(value.pending)) return false;
  return (
    isText(value.request.reference) &&
    isText(value.request.status) &&
    isInstant(value.request.receivedAt) &&
    isCount(value.pending.pendingRewards) &&
    isCount(value.pending.openComplaints) &&
    isCount(value.pending.pendingOutageClaims)
  );
}

// ---- Returns and corrections (ADR 0021, section 2) -------------------------------------------------

/** A recorded return, correction or return correction: the change, and the purchase it was made on. */
export function isPurchaseChangeAnswer(
  value: unknown,
  purchase: { kind: 'sale' | 'outage_claim'; id: string },
): boolean {
  if (!isObject(value) || !isObject(value.purchase) || !isObject(value.purchase.purchase)) return false;
  const summary = value.purchase.purchase;
  return (
    isUuid(value.changeId) &&
    typeof value.replayed === 'boolean' &&
    summary.id === purchase.id &&
    summary.kind === purchase.kind &&
    typeof summary.shopBusinessDate === 'string' &&
    Array.isArray(value.purchase.programs) &&
    Array.isArray(value.purchase.changes)
  );
}
