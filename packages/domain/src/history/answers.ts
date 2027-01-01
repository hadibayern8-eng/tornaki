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
  oneOf,
  type Json,
} from '../answer-checks.js';
import { readListCursor } from '../list-cursor.js';
import {
  CURRENCY_MINOR_DIGITS,
  PROGRAM_LIMITS,
  RETURN_POLICIES,
  SHARING_MODES,
  SPEND_CURRENCIES,
  earningRuleOf,
  type EarningRule,
  type ReturnPolicy,
  type SharingMode,
  type SpendCurrency,
} from '../programs/terms.js';
import { isLocalDate, isValidTimeZone } from '../programs/zoned-time.js';

/**
 * The customer's history as the app keeps it (owner decision 82): a page of `GET /v1/me/history` and one
 * purchase of `GET /v1/me/history/purchases/{kind}/{id}`, each checked whole before anything of it is shown.
 *
 * The server decides: no balance, credit or state is worked out here. An answer that contradicts itself is
 * refused, so that a wrong record never replaces a good one. A kind this app does not know is kept as a plain
 * row that opens nothing; an answer from before owner decision 82 says less, and nothing is guessed for it.
 *
 * What contradicts itself is what the server can never have recorded (owner decision 82A): the order of its own
 * steps, and what its tables and the one transaction of each return or correction guarantee.
 */

export const PURCHASE_STATES = ['waiting', 'complete', 'cancelled'] as const;
/** How a purchase stands. `waiting` and `cancelled` counted nothing. */
export type PurchaseState = (typeof PURCHASE_STATES)[number];

export type RecordKind = 'sale' | 'outage_claim';
export interface PurchaseRef {
  kind: RecordKind;
  id: string;
}

export const CHANGE_KINDS = ['return', 'correction', 'return_correction'] as const;
export type PurchaseChangeKind = (typeof CHANGE_KINDS)[number];
const KNOWN_KINDS = [
  'purchase',
  'outage_purchase',
  ...CHANGE_KINDS,
  'reward_earned',
  'reward_collected',
  'complaint',
] as const;
export type HistoryKind = (typeof KNOWN_KINDS)[number];

/** One row of the history. Its identity is its kind and its ID together. */
export interface HistoryRecord {
  kind: HistoryKind | 'other';
  id: string;
  /** The kind and ID as the server names them: the row's identity, never shown. */
  identity: string;
  at: string;
  shop: string | null;
  program: string | null;
  /** The reward, the reason of a change or a report's state, by kind; null where it says nothing. */
  detail: string | null;
  reference: string | null;
  state: PurchaseState | null;
  /** The purchase a purchase or change row opens. */
  purchase: PurchaseRef | null;
  rewardId: string | null;
  /** The zone the row's times belong to: the shop's, or the program's. Null from an older API. */
  timeZone: string | null;
  purchasedAt: string | null;
  fullReturn: boolean | null;
}

export interface HistoryPage {
  records: HistoryRecord[];
  nextCursor: string | null;
}

export const recordIdentity = ({ kind, id }: { kind: string; id: string }) => `${kind}:${id}`;

const isName = (value: unknown): value is string => isText(value) && value.trim() !== '';
const isNullableName = (value: unknown) => value === null || isName(value);
const isZone = (value: unknown) => typeof value === 'string' && isValidTimeZone(value);
const time = (instant: unknown) => Date.parse(instant as string);
const isInteger = (value: unknown): value is number => Number.isSafeInteger(value);
const isRef = (value: unknown): value is PurchaseRef & Json =>
  isObject(value) && oneOf(value.kind, ['sale', 'outage_claim']) && isUuid(value.id);

/** A missing field reads as null: an answer from before the field existed. */
const known = <T>(value: T | undefined | null): T | null => value ?? null;

const isPurchaseRow = (kind: unknown) => kind === 'purchase' || kind === 'outage_purchase';

/** How what is said of a purchase stands to what is known: news or the same, an old answer, or impossible. */
export type Standing = 'current' | 'outdated' | 'contradiction';

/**
 * The one rule for how a purchase stands (owner decision 82A, C6-01): waiting ends once, in complete or in
 * cancelled, and both are final. So a waiting one told after that is an old answer, and the other end cannot be.
 */
export function standingOf(known: PurchaseState | null | undefined, said: PurchaseState): Standing {
  if (!known || known === 'waiting' || known === said) return 'current';
  return said === 'waiting' ? 'outdated' : 'contradiction';
}

/** What a row of each kind must say to be believed, beyond the facts of every row. */
function agreesWithItsKind(row: HistoryRecord): boolean {
  const { kind, id, at, shop, program, detail, state, purchase, rewardId, purchasedAt, fullReturn } = row;
  const isPurchase = isPurchaseRow(kind);
  if (!isPurchase && (state !== null || purchasedAt !== null)) return false;
  if (kind !== 'return' && fullReturn !== null) return false;
  if (isPurchase) {
    return (
      shop !== null &&
      rewardId === null &&
      (purchase === null || (purchase.id === id && purchase.kind === refKindOf(kind))) &&
      // A purchase is made before it is claimed, and before it is approved. An outage purchase is final.
      (purchasedAt === null || time(purchasedAt) <= time(at)) &&
      (kind === 'purchase' || state === null || state === 'complete')
    );
  }
  if (oneOf(kind, CHANGE_KINDS)) return shop !== null && rewardId === null;
  if (purchase !== null || program === null || detail === null) return false;
  if (kind === 'reward_earned') return rewardId === null || rewardId === id;
  return shop !== null && (kind === 'reward_collected' || rewardId === null);
}

const refKindOf = (kind: unknown): RecordKind => (kind === 'purchase' ? 'sale' : 'outage_claim');

/** One row, or null when it cannot be believed. */
function readRecord(value: unknown): HistoryRecord | null {
  if (!isObject(value) || !isText(value.kind) || !isUuid(value.id) || !isInstant(value.at)) return null;
  const { kind, id, at } = value;
  const identity = recordIdentity({ kind, id });
  const timeZone = known(value.timeZone);
  if (timeZone !== null && !isZone(timeZone)) return null;
  const nothing = { state: null, purchase: null, rewardId: null, purchasedAt: null, fullReturn: null };
  if (!oneOf(kind, KNOWN_KINDS)) {
    // Of a kind of the future only what every row has is read: when, and where.
    const shop = isName(value.shop) ? value.shop : null;
    const plain = { program: null, detail: null, reference: null, ...nothing };
    return { kind: 'other', id, identity, at, shop, timeZone: timeZone as string | null, ...plain };
  }
  const state = known(value.state);
  const purchase = known(value.purchase);
  const rewardId = known(value.rewardId);
  const purchasedAt = known(value.purchasedAt);
  const fullReturn = known(value.fullReturn);
  if (
    !isNullableName(value.shop) ||
    !isNullableName(value.program) ||
    !isNullableText(value.detail) ||
    !isNullableText(value.reference) ||
    !(state === null || oneOf(state, PURCHASE_STATES)) ||
    !(purchase === null || isRef(purchase)) ||
    !(rewardId === null || isUuid(rewardId)) ||
    !isNullableInstant(purchasedAt) ||
    !(fullReturn === null || typeof fullReturn === 'boolean')
  )
    return null;
  const row = {
    kind: kind as HistoryKind,
    id,
    identity,
    at,
    shop: value.shop as string | null,
    program: value.program as string | null,
    // How a purchase was claimed and an approval's own state are the server's words, never the customer's.
    detail: isPurchaseRow(kind) ? null : (value.detail as string | null),
    reference: value.reference as string | null,
    state: state as PurchaseState | null,
    purchase:
      purchase === null ? null : { kind: (purchase as PurchaseRef).kind, id: (purchase as PurchaseRef).id },
    rewardId: rewardId as string | null,
    timeZone: timeZone as string | null,
    purchasedAt: purchasedAt as string | null,
    fullReturn: fullReturn as boolean | null,
  };
  return agreesWithItsKind(row) ? row : null;
}

/** Records once each, in their order; null when one identity says two different things. */
function once(records: HistoryRecord[]): HistoryRecord[] | null {
  const seen = new Map<string, string>();
  const kept: HistoryRecord[] = [];
  for (const record of records) {
    const said = JSON.stringify(record);
    const before = seen.get(record.identity);
    if (before === undefined) kept.push(record);
    else if (before !== said) return null;
    seen.set(record.identity, said);
  }
  return kept;
}

/** One page of `GET /v1/me/history`, or null when it cannot be believed. */
export function readHistoryPage(value: unknown): HistoryPage | null {
  if (!isObject(value) || !Array.isArray(value.items)) return null;
  const rows = value.items.map(readRecord);
  if (rows.some((row) => row === null)) return null;
  const read = rows as HistoryRecord[];
  // Newest first: a page out of order would put a record where nobody looks for it.
  if (read.some((row, index) => index > 0 && time(row.at) > time(read[index - 1]?.at))) return null;
  const records = once(read);
  if (!records) return null;
  const next = value.nextCursor;
  if (next === null) return { records, nextCursor: null };
  // A page that promises another one continues from its own last record.
  const last = value.items.at(-1) as Json | undefined;
  const cursor = typeof next === 'string' ? readListCursor(next) : null;
  if (!last || cursor?.list !== `history-${String(last.kind)}` || cursor.id !== last.id) return null;
  return { records, nextCursor: next as string };
}

// ---- One purchase --------------------------------------------------------------------------------

/** The terms the purchase counted under: those of the program's version at the time. */
export interface OriginalTerms {
  earning: EarningRule;
  rewardTerms: {
    kind: 'item' | 'discount';
    description: string;
    percent: number | null;
    amountMinor: number | null;
    currency: SpendCurrency | null;
  };
  sharing: SharingMode;
  returnPolicy: ReturnPolicy;
  startsAt: string;
  /** The program's end under that version: a later extension is not in it. */
  endsAt: string;
  timeZone: string;
  /** Which shops took part is the version's; their names are today's. At most the first twenty. */
  shops: string[];
  shopCount: number;
}

export interface RecordProgram {
  programId: string;
  /** The program's name in the version the purchase counted under, and today's. */
  name: string;
  currentName: string;
  version: number;
  /** `credited`, waiting for the payment, or never counted because the purchase was cancelled. */
  status: 'credited' | 'provisional' | 'cancelled';
  /** What counted: qualifying items, or eligible spend in minor units. Null when it was not recorded. */
  counted: number | null;
  quantity: number;
  balanceBefore: number | null;
  balanceAfter: number | null;
  completedNow: boolean;
  rewardId: string | null;
  /** What the purchase counts for after its returns and corrections; null when nothing changed it. */
  countsNow: number | null;
  /** Null when that version can no longer be read. */
  terms: OriginalTerms | null;
}

export const CHANGE_OUTCOMES = ['recalculated', 'unchanged', 'program_ended'] as const;
export const REWARD_EFFECTS = ['none', 'honored', 'paused', 'resumed', 'review_opened'] as const;
export type RewardEffect = (typeof REWARD_EFFECTS)[number];

export interface ChangeLine {
  programId: string;
  /** The items or eligible spend this record moved, signed: more returned, or more bought. */
  delta: number | null;
  /** What the purchase counted for in the program before and after. */
  quantityBefore: number;
  quantityAfter: number;
  /** The customer's balance before and after; null when it did not move. */
  balanceBefore: number | null;
  balanceAfter: number | null;
  outcome: (typeof CHANGE_OUTCOMES)[number];
  rewardEffect: RewardEffect;
  rewardId: string | null;
  review: {
    status: 'open' | 'resolved';
    outcome: string | null;
    reason: string | null;
    resolvedAt: string | null;
  } | null;
}

export interface PurchaseChange {
  id: string;
  kind: PurchaseChangeKind;
  /** Null when it is not known whether anything of the purchase was kept, and for a correction. */
  fullReturn: boolean | null;
  /** The earlier return a corrected return is about. */
  corrects: string | null;
  reason: string;
  recordedAt: string;
  lines: ChangeLine[];
}

export interface PurchaseRecord {
  kind: RecordKind;
  id: string;
  state: PurchaseState;
  /** The shop's name when the purchase was claimed; null where it was not kept. */
  shopName: string | null;
  currentShopName: string;
  timeZone: string;
  reference: string | null;
  receiptReference: string | null;
  businessDate: string;
  purchasedAt: string;
  /** When the customer claimed it, or sent the receipt of an outage. */
  claimedAt: string;
  settledAt: string | null;
  cancelledAt: string | null;
  /** When a manager approved the receipt of an outage. */
  approvedAt: string | null;
  /** The amount the shop entered for the whole purchase, when it did. */
  amount: { minor: number; currency: SpendCurrency } | null;
  offer: { title: string; valueMinor: number; currency: SpendCurrency; earnsLoyalty: boolean } | null;
  programs: RecordProgram[];
  /** Oldest first. */
  changes: PurchaseChange[];
}

const isMoney = (minor: unknown, currency: unknown): boolean =>
  isCount(minor) && typeof currency === 'string' && Object.hasOwn(CURRENCY_MINOR_DIGITS, currency);

function isRewardTerms(value: unknown): boolean {
  if (!isObject(value) || !isName(value.description)) return false;
  const { kind, percent, amountMinor, currency } = value;
  if (kind === 'item') return percent === null && amountMinor === null && currency === null;
  if (kind !== 'discount') return false;
  return percent === null
    ? isCount(amountMinor) && amountMinor > 0 && oneOf(currency, SPEND_CURRENCIES)
    : isCount(percent) &&
        percent >= 1 &&
        percent <= PROGRAM_LIMITS.rewardPercentMax &&
        amountMinor === null &&
        currency === null;
}

const isTerms = (value: unknown): boolean =>
  value === null ||
  (isObject(value) &&
    earningRuleOf(value.earning) !== null &&
    isRewardTerms(value.rewardTerms) &&
    oneOf(value.sharing, SHARING_MODES) &&
    oneOf(value.returnPolicy, RETURN_POLICIES) &&
    isInstant(value.startsAt) &&
    isInstant(value.endsAt) &&
    time(value.startsAt) < time(value.endsAt) &&
    isZone(value.timeZone) &&
    isListOf(value.shops, isName) &&
    isCount(value.shopCount) &&
    value.shopCount >= value.shops.length);

/** A movement and the balances around it agree, or neither balance is known. */
const movesBy = (before: unknown, after: unknown, by: number): boolean =>
  before === null || after === null
    ? before === after
    : isInteger(before) && isInteger(after) && before + by === after;

const isProgram = (value: unknown): boolean =>
  isObject(value) &&
  isUuid(value.programId) &&
  isName(value.name) &&
  isName(value.currentName) &&
  isCount(value.version) &&
  value.version >= 1 &&
  oneOf(value.status, ['credited', 'provisional', 'cancelled']) &&
  isNullableCount(value.counted) &&
  isCount(value.quantity) &&
  movesBy(value.balanceBefore, value.balanceAfter, value.quantity) &&
  // Only what was counted moved a balance or completed anything.
  (value.status === 'credited' ||
    (value.balanceAfter === null && value.completedNow === false && value.rewardId === null)) &&
  typeof value.completedNow === 'boolean' &&
  (value.rewardId === null || isUuid(value.rewardId)) &&
  isNullableCount(value.countsNow) &&
  isTerms(value.terms);

interface Movement {
  from: number;
  to: number;
}

/**
 * The reward a program's changes touched is the one its customer has there, once and for good, under terms that
 * never change after publication (owner decision 82B, C6-05): it resumes at their threshold, every other effect
 * is below it, and only their own policy honors or pauses it.
 */
function rewardAgrees({ programId, rewardId, terms }: RecordProgram, changes: PurchaseChange[]): boolean {
  const touched = changes
    .flatMap(({ lines }) => lines)
    .filter((line) => line.programId === programId && line.rewardEffect !== 'none');
  const rewards = new Set([rewardId, ...touched.map((line) => line.rewardId)].filter((id) => id !== null));
  if (rewards.size > 1) return false;
  if (terms === null) return true;
  return touched.every(({ rewardEffect, balanceAfter }) => {
    const full = balanceAfter === null ? null : balanceAfter >= terms.earning.threshold;
    if (full !== null && full !== (rewardEffect === 'resumed')) return false;
    if (rewardEffect === 'review_opened') return true;
    return (rewardEffect === 'honored') === (terms.returnPolicy === 'honor_until_deadline');
  });
}

/**
 * A reward is of one program, for good (`program_rewards.program_id`; owner decision 82C, C6-07): wherever the
 * answer names it, as earned by the purchase or touched by a change, it is under that program.
 */
function rewardsHaveOneProgram({ programs, changes }: PurchaseRecord): boolean {
  const programOf = new Map<string, string>();
  return [...programs, ...changes.flatMap(({ lines }) => lines)].every(({ programId, rewardId }) => {
    if (rewardId === null) return true;
    const owner = programOf.get(rewardId) ?? programId;
    programOf.set(rewardId, owner);
    return owner === programId;
  });
}

/**
 * Where a count ends after the movements of one instant, whose order nobody recorded; null when they do not lead
 * from one to the next. One that moves nothing is taken where it fits, which never closes another way.
 */
function countAfter(count: number, movements: Movement[]): number | null {
  if (movements.length === 0) return count;
  const without = (index: number) => movements.filter((_, other) => other !== index);
  const still = movements.findIndex(({ from, to }) => from === count && to === count);
  if (still >= 0) return countAfter(count, without(still));
  for (const [index, { from, to }] of movements.entries()) {
    const end = from === count ? countAfter(to, without(index)) : null;
    if (end !== null) return end;
  }
  return null;
}

/**
 * What the purchase counts for in a program follows from its changes: the first starts from what it was credited
 * with, each goes on from the one before, and the last leaves what it counts now. The customer's balances do not
 * follow each other like this: other purchases move them in between.
 */
function countsFollow(program: RecordProgram, changes: PurchaseChange[]): boolean {
  const instants = new Map<number, Movement[]>();
  for (const { recordedAt, lines } of changes) {
    for (const { programId, quantityBefore, quantityAfter } of lines) {
      if (programId !== program.programId) continue;
      const movements = instants.get(time(recordedAt)) ?? [];
      instants.set(time(recordedAt), [...movements, { from: quantityBefore, to: quantityAfter }]);
    }
  }
  let count: number | null = program.quantity;
  for (const movements of instants.values()) {
    count = countAfter(count, movements);
    if (count === null) return false;
  }
  // Without a number for now nothing changed it. One may stand there when only other programs were changed.
  return program.countsNow === null ? instants.size === 0 : program.countsNow === count;
}

const isReview = (value: unknown): boolean =>
  value === null ||
  (isObject(value) &&
    oneOf(value.status, ['open', 'resolved']) &&
    isNullableText(value.outcome) &&
    isNullableText(value.reason) &&
    isNullableInstant(value.resolvedAt) &&
    // A resolution is recorded whole and once: when, with what outcome, and why.
    [value.outcome, value.reason, value.resolvedAt].every(
      (fact) => (fact === null) === (value.status === 'open'),
    ));

/** What happened to the reward names it, in the direction that can do it; a review says how it stands. */
const isEffect = ({ rewardEffect, rewardId, review, quantityBefore, quantityAfter }: ChangeLine): boolean =>
  rewardEffect === 'none'
    ? rewardId === null && review === null
    : rewardId !== null &&
      quantityAfter !== quantityBefore &&
      quantityAfter > quantityBefore === (rewardEffect === 'resumed') &&
      (review !== null) === (rewardEffect === 'review_opened');

/**
 * Whether the credit moved the way the change can move it (owner decision 82B, C6-05). More returned never adds,
 * more bought never takes away. Either may leave it as it was: what counts has thresholds and whole units.
 */
function movesItsWay({ kind, fullReturn }: PurchaseChange, line: ChangeLine): boolean {
  const { delta, quantityBefore, quantityAfter, outcome } = line;
  const moved = quantityAfter - quantityBefore;
  // A return takes back; only a correction has a direction.
  if (kind === 'return' && (moved > 0 || (delta !== null && delta < 0))) return false;
  // An ended program is never recalculated, and a purchase is not corrected in it.
  if (outcome === 'program_ended') return kind !== 'correction';
  if (fullReturn && quantityAfter !== 0) return false;
  if (delta === null || moved === 0) return true;
  return Math.sign(moved) === Math.sign(kind === 'correction' ? delta : -delta);
}

const isLine = (value: unknown): boolean =>
  isObject(value) &&
  isUuid(value.programId) &&
  (value.delta === null || isInteger(value.delta)) &&
  isCount(value.quantityBefore) &&
  isCount(value.quantityAfter) &&
  movesBy(value.balanceBefore, value.balanceAfter, value.quantityAfter - value.quantityBefore) &&
  oneOf(value.outcome, CHANGE_OUTCOMES) &&
  // Recalculated is what moved, and nothing else is (a rule of the table). An ended program never is.
  (value.outcome === 'recalculated') === (value.quantityBefore !== value.quantityAfter) &&
  (value.outcome !== 'program_ended' || value.balanceAfter === null) &&
  oneOf(value.rewardEffect, REWARD_EFFECTS) &&
  (value.rewardId === null || isUuid(value.rewardId)) &&
  isReview(value.review) &&
  isEffect(value as unknown as ChangeLine);

/** What one change did, in each program once. */
function areLines(change: Json, programs: ReadonlySet<unknown>): boolean {
  const { recordedAt, lines } = change;
  if (!isListOf(lines, isLine)) return false;
  const named = new Set((lines as Json[]).map(({ programId }) => programId));
  return (
    named.size === lines.length &&
    (lines as unknown as ChangeLine[]).every(
      (line) =>
        programs.has(line.programId) &&
        movesItsWay(change as unknown as PurchaseChange, line) &&
        // A review opens with its change, and closes after it.
        (!line.review?.resolvedAt || time(line.review.resolvedAt) >= time(recordedAt)),
    )
  );
}

/** The changes in their order. `final` is when the purchase itself had become final. */
function areChanges(value: unknown, programs: ReadonlySet<unknown>, final: number): boolean {
  if (!isListOf(value, isObject)) return false;
  const returns = new Set<unknown>();
  const seen = new Set<unknown>();
  // Only a final purchase is returned or corrected.
  let before = final;
  return (value as Json[]).every((change) => {
    const { id, kind, corrects } = change;
    const whole =
      isUuid(id) &&
      !seen.has(id) &&
      oneOf(kind, CHANGE_KINDS) &&
      (change.fullReturn === null || typeof change.fullReturn === 'boolean') &&
      (kind === 'return' || !change.fullReturn) &&
      // A corrected return names an earlier return of the same purchase, and nothing else names one.
      (kind === 'return_correction' ? returns.has(corrects) : corrects === null) &&
      isText(change.reason) &&
      isInstant(change.recordedAt) &&
      time(change.recordedAt) >= before &&
      areLines(change, programs);
    if (!whole) return false;
    seen.add(id);
    if (kind === 'return') returns.add(id);
    before = time(change.recordedAt);
    return true;
  });
}

/**
 * The times of a purchase agree with its state and with each other. A payment or a cancellation names the version
 * of the sale that the claim's own commit made, so it is sent, and dated, after the claim: one that was already
 * waiting names an older version and is refused (owner decision 82B, C6-R10).
 */
function timesAgree(value: Json): boolean {
  const { kind, state, purchasedAt, claimedAt, settledAt, cancelledAt, approvedAt } = value;
  if (![purchasedAt, claimedAt].every(isInstant)) return false;
  if (![settledAt, cancelledAt, approvedAt].every(isNullableInstant)) return false;
  if (time(claimedAt) < time(purchasedAt)) return false;
  if ((state === 'cancelled') !== (cancelledAt !== null)) return false;
  if (state !== 'complete' && settledAt !== null) return false;
  if ([settledAt, cancelledAt].some((end) => end !== null && time(end) < time(claimedAt))) return false;
  return kind === 'outage_claim'
    ? state === 'complete' && settledAt === null && approvedAt !== null && time(approvedAt) >= time(claimedAt)
    : approvedAt === null;
}

/** The answer about the purchase asked for, or null when it cannot be believed. */
export function readPurchaseRecord(value: unknown, asked: PurchaseRef): PurchaseRecord | null {
  if (!isObject(value) || !isObject(value.purchase)) return null;
  const { purchase, programs, changes } = value;
  if (purchase.kind !== asked.kind || purchase.id !== asked.id) return null;
  const { amount, offer, state } = purchase;
  const whole =
    oneOf(state, PURCHASE_STATES) &&
    isNullableName(purchase.shopName) &&
    isName(purchase.currentShopName) &&
    isZone(purchase.timeZone) &&
    isNullableText(purchase.reference) &&
    isNullableText(purchase.receiptReference) &&
    typeof purchase.businessDate === 'string' &&
    isLocalDate(purchase.businessDate) &&
    timesAgree(purchase) &&
    (amount === null || (isObject(amount) && isMoney(amount.minor, amount.currency))) &&
    (offer === null ||
      (isObject(offer) &&
        isName(offer.title) &&
        isMoney(offer.valueMinor, offer.currency) &&
        typeof offer.earnsLoyalty === 'boolean'));
  if (!whole || !isListOf(programs, isProgram)) return null;
  const ids = new Set((programs as Json[]).map((program) => program.programId));
  const statuses = { waiting: 'provisional', complete: 'credited', cancelled: 'cancelled' };
  const expected = statuses[state as PurchaseState];
  if (ids.size !== programs.length || (programs as Json[]).some((program) => program.status !== expected))
    return null;
  const { claimedAt, settledAt, approvedAt } = purchase;
  const final = Math.max(...[claimedAt, settledAt, approvedAt].map((at) => (at === null ? 0 : time(at))));
  if (!areChanges(changes, ids, final) || (state !== 'complete' && (changes as unknown[]).length > 0))
    return null;
  const record = { ...(purchase as unknown as PurchaseRecord), programs, changes } as PurchaseRecord;
  const agrees = (program: RecordProgram) =>
    countsFollow(program, record.changes) && rewardAgrees(program, record.changes);
  return record.programs.every(agrees) && rewardsHaveOneProgram(record) ? record : null;
}

/** What is known of a record before its purchase is read: from its row in the list, or from a notice about it. */
export type KnownRecord = Pick<
  HistoryRecord,
  'kind' | 'id' | 'at' | 'purchase' | 'purchasedAt' | 'fullReturn'
>;

const sameTime = (a: string, b: string) => time(a) === time(b);

/**
 * Whether a purchase is what its row in the list is about (owner decision 82A, C6-03). Only what can never change
 * is compared, and only what the row says; how a purchase stands is `standingOf`.
 */
export function isAbout(record: PurchaseRecord, row: KnownRecord): boolean {
  if (row.purchase?.kind !== record.kind || row.purchase.id !== record.id) return false;
  if (isPurchaseRow(row.kind)) {
    return (
      sameTime(row.at, record.approvedAt ?? record.claimedAt) &&
      (row.purchasedAt === null || sameTime(row.purchasedAt, record.purchasedAt))
    );
  }
  const change = record.changes.find(({ id }) => id === row.id);
  return (
    change?.kind === row.kind &&
    sameTime(change.recordedAt, row.at) &&
    (row.fullReturn === null || row.fullReturn === change.fullReturn)
  );
}

/** Whether a newer answer about a purchase keeps what an earlier one said and nobody can change. */
export function continues(record: PurchaseRecord, before: PurchaseRecord): boolean {
  return (
    sameTime(record.purchasedAt, before.purchasedAt) &&
    sameTime(record.claimedAt, before.claimedAt) &&
    // Returns and corrections are only ever added.
    before.changes.every(({ id, kind, recordedAt }) =>
      record.changes.some(
        (change) => change.id === id && change.kind === kind && sameTime(change.recordedAt, recordedAt),
      ),
    )
  );
}
