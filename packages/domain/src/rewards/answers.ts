import {
  isCount,
  isInstant,
  isListOf,
  isNullableCount,
  isNullableInstant,
  isNullableText,
  isObject,
  isText,
  isUuid,
  linkToken,
  oneOf,
  same,
} from '../answer-checks.js';
import { REWARD_LIMITS, SHORT_CODE_ALPHABET } from './collection.js';

export { isInstant, isUuid };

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

const SHORT_CODE = new RegExp(`^[${SHORT_CODE_ALPHABET}]{${REWARD_LIMITS.codeLength}}$`);
/** A calendar date (`YYYY-MM-DD`) that exists. */
const isDate = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export const REWARD_STATES = ['available', 'paused', 'collected', 'expired'] as const;

/**
 * The reward as every phase 05 answer describes it (`rewardView`). An item has no value; a discount has a
 * percentage, or an amount with its currency (the database's rule, migration 0006): without either it
 * would read as a discount of nothing (owner decision 65B).
 */
function isRewardFacts(value: unknown): boolean {
  if (!isObject(value)) return false;
  if (typeof value.programName !== 'string' || typeof value.description !== 'string') return false;
  const amount = value.amountMinor !== null || value.currency !== null;
  if (value.kind === 'item') return value.percent === null && !amount;
  if (value.kind !== 'discount') return false;
  return amount
    ? value.percent === null && isCount(value.amountMinor) && oneOf(value.currency, ['USD', 'LBP'])
    : typeof value.percent === 'number' && Number.isFinite(value.percent);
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

/** The states an attempt can be in once it is no longer reserved or shown as a QR. */
const ENDED = ['confirmed', 'expired', 'cancelled', 'handover_review', 'review_closed'] as const;
/**
 * The states each command can leave its attempt in, a replay included (it answers with the attempt as it
 * is now). A cancelled or reported attempt is never open again, and an issued QR never reads as merely
 * reserved. A verification names no states: its replay may find any.
 */
export const ATTEMPT_AFTER = {
  qr: ['qr_issued', ...ENDED],
  cancel: ENDED,
  report: ENDED,
} as const;

/**
 * Why it ended, as the API records it: an attempt that still holds the reward has no reason, the customer's
 * confirmation is the reason of a confirmed one only, and any other end has its own (owner decision 65C).
 */
function isEndOf(status: string, reason: unknown): boolean {
  if (['reserved', 'qr_issued', 'handover_review'].includes(status)) return reason === null;
  return isText(reason) && (reason === 'customer_confirmed') === (status === 'confirmed');
}

/**
 * The cashier's collection attempt: every command's answer (verification, QR, cancel, handover report) and
 * every read of it. `shopId` is the shop the cashier works in, always known (owner decision 65C, MDA-061);
 * `attemptId`, when given, the attempt asked about; `statuses` the states it can be in by now.
 *
 * An ended attempt says why it ended, because what may still be done depends on it, and only an expired one
 * may offer a fresh QR. An issued QR may have no `qrExpiresAt`: a read can meet the customer's confirmation
 * half-way.
 */
export function isAttemptAnswer(
  value: unknown,
  expect: { shopId: string; attemptId?: string; statuses?: readonly string[] },
) {
  if (!isObject(value)) return false;
  return (
    isUuid(value.attemptId) &&
    same(value.attemptId, expect.attemptId) &&
    value.shopId === expect.shopId &&
    typeof value.status === 'string' &&
    ATTEMPT_STATUSES.has(value.status) &&
    (expect.statuses === undefined || expect.statuses.includes(value.status)) &&
    isEndOf(value.status, value.endReason) &&
    isRewardFacts(value.reward) &&
    isInstant(value.collectionDeadline) &&
    typeof value.canReissue === 'boolean' &&
    (!value.canReissue || value.status === 'expired') &&
    isInstant(value.activeUntil) &&
    isNullableInstant(value.qrExpiresAt) &&
    isInstant(value.serverTime)
  );
}

/** The bearer token of a collection link (`linkToken`). */
const COLLECTION_TOKEN = /^tc_[A-Za-z0-9_-]{43}$/;

/**
 * POST /v1/reward-collections/{attemptId}/qr. The attempt is live with this QR (`qr` with its link and
 * expiry, the same as the attempt's), or the request had already issued one, which cannot be shown again
 * (`qr: null`, `lost`). The API says `null` in that case: an answer without the field is incomplete, not a
 * replay (owner decision 65B).
 */
export function readQrAnswer(
  value: unknown,
  expect: { shopId: string; attemptId: string },
): { qr: { url: string; expiresAt: string } | null; lost: boolean } | null {
  if (!isAttemptAnswer(value, { ...expect, statuses: ATTEMPT_AFTER.qr }) || !isObject(value)) return null;
  const qr = value.qr;
  if (qr === null) return { qr: null, lost: value.status === 'qr_issued' };
  if (
    !isObject(qr) ||
    typeof qr.url !== 'string' ||
    !COLLECTION_TOKEN.test(linkToken(qr.url, '/r/') ?? '') ||
    !isInstant(qr.expiresAt) ||
    qr.expiresAt !== value.qrExpiresAt
  )
    return null;
  if (value.status !== 'qr_issued') return null;
  return { qr: { url: qr.url, expiresAt: qr.expiresAt }, lost: false };
}

/**
 * A collection the customer confirmed: by the QR, or by answering "received" to a handover report. Always
 * the reward the customer was shown (owner decision 54, P05-20 C): the collection page sends the reward
 * its preview named, so an answer about another reward never reads as this one's collection.
 */
export function isCollectedAnswer(value: unknown, rewardId: string): boolean {
  if (!isObject(value)) return false;
  return (
    value.state === 'confirmed' &&
    isUuid(rewardId) &&
    value.rewardId === rewardId &&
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

/** Each status and the outcomes it can carry (`outcomeOf` in the API). */
const COMPLAINT_OUTCOMES: Record<string, readonly (string | null)[]> = {
  open: [null],
  rejected: ['rejected'],
  upheld: ['upheld'],
  closed: ['collected', 'rejected_final'],
};
const COMPLAINT_ACTIONS = [
  'filed',
  'response',
  'note',
  'pickup_note',
  'escalated',
  'taken_over',
  'customer_escalated',
  'upheld',
  'rejected',
  'pickup_available',
  'closed',
] as const;
const ACTION_ROLES = ['customer', 'manager', 'support', 'system'] as const;
const ESCALATION_CAUSES = ['first_response_missed', 'customer', 'subscription_expired'] as const;

/** Who reads the complaint: each audience has its own view (docs/architecture/data-api.md). */
export type ComplaintAudience = 'customer' | 'manager' | 'support';

/**
 * One entry of a complaint's history as `audience` may see it. Support's internal notes are support's
 * only: the customer and the manager never receive them (`visible_to_customer` is false for them).
 */
function isComplaintAction(value: unknown, audience: ComplaintAudience): boolean {
  if (!isObject(value)) return false;
  return (
    oneOf(value.kind, COMPLAINT_ACTIONS) &&
    (audience === 'support' || value.kind !== 'note') &&
    oneOf(value.by, ACTION_ROLES) &&
    isNullableText(value.message) &&
    isInstant(value.at)
  );
}

/**
 * The complaint as `audience` reads it, whole (owner decision 54, P05-20 A): every field its screens
 * use, each entry of its history, and the rules that tie them together (the status and its outcome,
 * the decision and its reason, the owner and the escalation), as the API and the database keep them.
 * The customer's view adds what the customer may do next; support's adds the retailer and the masked
 * phone; nothing of one audience's view is required of another's.
 */
export function isComplaintView(value: unknown, audience: ComplaintAudience): boolean {
  if (!isObject(value) || !isObject(value.shop) || !isObject(value.reward)) return false;
  const status = value.status;
  if (typeof status !== 'string' || !(status in COMPLAINT_OUTCOMES)) return false;
  const decided = status !== 'open';
  const escalation = value.escalation;
  const base =
    isUuid(value.id) &&
    isText(value.reference) &&
    oneOf(value.outcome, COMPLAINT_OUTCOMES[status] ?? []) &&
    oneOf(value.handledBy, ['retailer', 'support', null]) &&
    // An escalation is described exactly when support handles the complaint.
    (value.handledBy === 'support'
      ? isObject(escalation) &&
        oneOf(escalation.cause, ESCALATION_CAUSES) &&
        isInstant(escalation.dueAt) &&
        typeof escalation.recorded === 'boolean'
      : escalation === null) &&
    isUuid(value.shop.id) &&
    typeof value.shop.name === 'string' &&
    isUuid(value.reward.id) &&
    isRewardFacts(value.reward) &&
    oneOf(value.reward.state, REWARD_STATES) &&
    isInstant(value.reward.deadline) &&
    isText(value.reward.timeZone) &&
    isInstant(value.filedAt) &&
    isInstant(value.firstResponseDueAt) &&
    isNullableInstant(value.firstRespondedAt) &&
    // Decided exactly when it is no longer open, always with a reason.
    (decided ? isInstant(value.decidedAt) && isText(value.decisionReason) : value.decidedAt === null) &&
    (decided || value.decisionReason === null) &&
    typeof value.appealEnded === 'boolean' &&
    typeof value.description === 'string' &&
    isListOf(value.actions, (action) => isComplaintAction(action, audience)) &&
    isInstant(value.serverTime);
  if (!base) return false;
  if (audience === 'customer')
    return (
      typeof value.canEscalate === 'boolean' &&
      isNullableInstant(value.escalationAllowedUntil) &&
      // The escalation window follows a rejection only.
      (value.escalationAllowedUntil === null || status === 'rejected')
    );
  if (audience === 'support')
    return (
      isObject(value.retailer) &&
      typeof value.retailer.name === 'string' &&
      isObject(value.customer) &&
      (value.customer.maskedPhone === null || typeof value.customer.maskedPhone === 'string')
    );
  return true;
}

/**
 * A complaint command's answer: the complaint it was sent for (or, when filed, for this reward at this
 * shop), whole as its audience reads it. Its status is the server's: a replay answers with the complaint
 * as it is now, so any status the complaint can reach is this complaint's answer.
 */
export function isComplaintAnswer(
  value: unknown,
  expect: { audience: ComplaintAudience; complaintId?: string; rewardId?: string; shopId?: string },
): boolean {
  if (!isComplaintView(value, expect.audience)) return false;
  const view = value as { id: string; shop: { id: string }; reward: { id: string } };
  return (
    same(view.id, expect.complaintId) &&
    same(view.shop.id, expect.shopId) &&
    same(view.reward.id, expect.rewardId)
  );
}

/** The outcomes a reward case can end with (`reward_cases_outcome_check`), by the case's kind. */
const CASE_OUTCOMES: Record<string, readonly string[]> = {
  post_collection_return: ['kept_by_customer', 'settled_at_till', 'other'],
  unconfirmed_handover: [
    'customer_confirmed',
    'customer_denied',
    'manager_released',
    'reward_ended',
    'reward_paused',
  ],
};

/**
 * POST /v1/shops/{shopId}/reward-cases/{caseId}/resolution: that case, resolved with an outcome its kind
 * can have. A replay answers with the case as it is now, which may have been resolved otherwise.
 */
export function isCaseResolution(value: unknown, caseId: string): boolean {
  if (!isObject(value) || typeof value.kind !== 'string') return false;
  return (
    value.id === caseId &&
    value.status === 'resolved' &&
    oneOf(value.outcome, CASE_OUTCOMES[value.kind] ?? []) &&
    isInstant(value.resolvedAt) &&
    (value.reward === null || isRewardFacts(value.reward))
  );
}

// ---- Deletion intake (D15) -------------------------------------------------------------------------

/**
 * POST /v1/me/deletion-request: the deletion status the screens show, with the request received (the
 * one just made, or the one already open from either channel) and what is still pending.
 */
export function isDeletionAnswer(value: unknown): boolean {
  if (!isObject(value) || !isObject(value.request) || !isObject(value.pending)) return false;
  return (
    isText(value.request.reference) &&
    value.request.status === 'received' &&
    oneOf(value.request.channel, ['app', 'web']) &&
    isInstant(value.request.receivedAt) &&
    isCount(value.pending.pendingRewards) &&
    isCount(value.pending.openComplaints) &&
    isCount(value.pending.pendingOutageClaims) &&
    isText(value.processing) &&
    typeof value.recentlyAuthenticated === 'boolean'
  );
}

// ---- Returns and corrections (ADR 0021, section 2) -------------------------------------------------

/** Each mechanic and the input its purchase credit is measured in (`creditField`). */
const CREDIT_FIELDS: Record<string, string> = {
  stamps: 'itemCount',
  visits: 'transactionSpendMinor',
  points: 'spendMinor',
};

/**
 * One program's figures on a purchase: what it earned, what was corrected and returned, what remains, in
 * whole units or exact minor units of the program's currency. A stamp card counts items and has no
 * currency; `null` marks a figure the original purchase never stated (historical purchases).
 */
function isProgramFigures(value: unknown): boolean {
  if (!isObject(value) || typeof value.mechanic !== 'string') return false;
  const stamps = value.mechanic === 'stamps';
  return (
    isUuid(value.programId) &&
    typeof value.name === 'string' &&
    value.field === CREDIT_FIELDS[value.mechanic] &&
    (stamps ? value.currency === null : oneOf(value.currency, ['USD', 'LBP'])) &&
    typeof value.open === 'boolean' &&
    isNullableCount(value.original) &&
    isNullableCount(value.corrected) &&
    isCount(value.returned) &&
    // What remains is what was corrected less what was returned, and unknown with it.
    (value.corrected === null
      ? value.remaining === null
      : isCount(value.remaining) &&
        (value.remaining as number) === (value.corrected as number) - (value.returned as number)) &&
    isCount(value.creditedQuantity)
  );
}

const CHANGE_KINDS = ['return', 'correction', 'return_correction'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

/** One program's line of a change: the quantities before and after, the outcome, the reward's effect. */
function isChangeLine(value: unknown): boolean {
  if (!isObject(value)) return false;
  return (
    isUuid(value.programId) &&
    // A program whose name is no longer known reads as '' (the line is kept).
    typeof value.name === 'string' &&
    isCount(value.quantityBefore) &&
    isCount(value.quantityAfter) &&
    oneOf(value.outcome, ['recalculated', 'unchanged', 'program_ended']) &&
    oneOf(value.rewardEffect, ['none', 'honored', 'paused', 'resumed', 'review_opened'])
  );
}

/**
 * One recorded change of a purchase. A POS reference comes with its business date and that date's basis:
 * the refund's own date, or, for rows recorded before decision 52, the recording date.
 */
function isChange(value: unknown): boolean {
  if (!isObject(value)) return false;
  const pos = value.posReference;
  return (
    isUuid(value.id) &&
    oneOf(value.kind, CHANGE_KINDS) &&
    (value.correctsChangeId === null || isUuid(value.correctsChangeId)) &&
    // A return correction names the return it corrects; nothing else names one.
    (value.kind === 'return_correction') === (value.correctsChangeId !== null) &&
    isText(value.reason) &&
    (pos === null
      ? value.posBusinessDate === null && value.posDateBasis === null
      : isText(pos) &&
        isDate(value.posBusinessDate) &&
        oneOf(value.posDateBasis, ['pos_refund', 'recording_date'])) &&
    isInstant(value.recordedAt) &&
    typeof value.redemptionLinked === 'boolean' &&
    isListOf(value.lines, isChangeLine)
  );
}

/**
 * GET and command answers for one purchase on the returns screen, whole (owner decision 54, P05-20 B):
 * the purchase, every program's figures and every change with its lines, each entry checked.
 */
export function isPurchaseDetail(value: unknown, purchase: { kind: 'sale' | 'outage_claim'; id: string }) {
  if (!isObject(value) || !isObject(value.purchase)) return false;
  const summary = value.purchase;
  return (
    summary.id === purchase.id &&
    summary.kind === purchase.kind &&
    isNullableText(summary.reference) &&
    isNullableText(summary.receiptReference) &&
    isDate(summary.businessDate) &&
    isInstant(summary.purchasedAt) &&
    typeof summary.posReferenceRequired === 'boolean' &&
    // A POS reference is required exactly when the purchase carries a receipt reference (D3).
    summary.posReferenceRequired === (summary.receiptReference !== null) &&
    typeof summary.promotional === 'boolean' &&
    isDate(summary.shopBusinessDate) &&
    isListOf(value.programs, isProgramFigures) &&
    isListOf(value.changes, isChange)
  );
}

/**
 * A recorded return, correction or return correction: the change, and the purchase it was made on, whole.
 * The answer's purchase lists every change (the API reads them all), so the recorded change is among
 * them, of the command's kind, and a return correction corrects the return it was sent for. A replay
 * answers the same way, with the purchase as it is now.
 */
export function isPurchaseChangeAnswer(
  value: unknown,
  sent: {
    kind: 'sale' | 'outage_claim';
    id: string;
    command: ChangeKind;
    /** The return a return correction was sent for. */
    corrects?: string;
  },
): boolean {
  if (!isObject(value) || !isUuid(value.changeId) || typeof value.replayed !== 'boolean') return false;
  if (!isPurchaseDetail(value.purchase, sent)) return false;
  const changes = (
    value.purchase as { changes: { id: string; kind: string; correctsChangeId: string | null }[] }
  ).changes;
  const recorded = changes.find((change) => change.id === value.changeId);
  return (
    recorded !== undefined &&
    recorded.kind === sent.command &&
    (sent.command !== 'return_correction' || recorded.correctsChangeId === sent.corrects)
  );
}

// ---- The collection page's preview ------------------------------------------------------------------

/**
 * POST /v1/collections/preview: what the customer is asked to confirm. It names the reward, so that only
 * that reward's confirmation completes the page (P05-20 C).
 */
export function isCollectionPreview(value: unknown): boolean {
  if (!isObject(value) || !isObject(value.shop)) return false;
  return (
    oneOf(value.state, ['ready', 'expired', 'already_collected', 'unavailable', 'confirmed']) &&
    isUuid(value.rewardId) &&
    isRewardFacts(value.reward) &&
    typeof value.shop.name === 'string' &&
    isInstant(value.expiresAt) &&
    isInstant(value.serverTime)
  );
}
