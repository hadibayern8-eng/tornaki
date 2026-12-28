import {
  isCount,
  isInstant,
  isListOf,
  isNullableInstant,
  isNullableText,
  isObject,
  isText,
  oneOf,
  type Json,
} from '../answer-checks.js';
import { goesRound, readListCursor } from '../list-cursor.js';
import {
  PROGRAM_LIMITS,
  RETURN_POLICIES,
  SHARING_MODES,
  SPEND_CURRENCIES,
  earningRuleOf,
} from '../programs/terms.js';
import { isValidTimeZone } from '../programs/zoned-time.js';
import { REWARD_STATES } from './answers.js';
import type { RewardState } from './collection.js';

/**
 * The answers behind the customer's loyalty cards (owner decisions 66 and 66A), checked whole before the
 * app keeps or shows any of them: a card, a date, an amount or a rule is never drawn from an incomplete
 * answer, one that contradicts itself, or one about another record.
 *
 * What the server decides is taken as it says: a state is never worked out again from a date, and a
 * published term is not judged by today's authoring rules. Only fields the app uses are asked for, so an
 * answer from before a field existed stays usable.
 */

const COMPLAINT_STATUSES = ['open', 'rejected', 'upheld', 'closed'] as const;

/** Words to show: something other than spaces. */
const isName = (value: unknown): value is string => isText(value) && value.trim() !== '';
const isZone = (value: unknown) => typeof value === 'string' && isValidTimeZone(value);
const isWithin = (value: unknown, max: number) => isCount(value) && value >= 1 && value <= max;
const time = (instant: unknown) => Date.parse(instant as string);

/** No two entries under one identity say different things. The same entry twice is harmless. */
function agree(entries: readonly unknown[], identity: string): boolean {
  const seen = new Map<unknown, string>();
  return entries.every((entry) => {
    const key = (entry as Json)[identity];
    const said = JSON.stringify(entry);
    const before = seen.get(key) ?? said;
    seen.set(key, said);
    return before === said;
  });
}

/** The identities already shown before a page. */
type Shown = ReadonlySet<unknown>;
const NONE: Shown = new Set();

/**
 * Where the next page starts: a cursor of one of `lists`, as the API reads it (`readListCursor`), or null
 * after the last one. A page that promises another one gets further than itself (`after`) and what was
 * `shown` (`goesRound`), so the pages come to an end.
 */
function isNextCursor(
  value: unknown,
  lists: readonly string[],
  after: string | null,
  rows: readonly unknown[],
  shown: Shown,
): boolean {
  if (value === null) return true;
  if (typeof value !== 'string') return false;
  const cursor = readListCursor(value);
  const read = { cursors: new Set([after]), records: shown };
  return cursor !== null && lists.includes(cursor.list) && !goesRound(value, rows, read);
}

/** The cursor list of a wallet read without a view: every program, past ones among them. */
const WHOLE_WALLET = 'wallet';

/**
 * Whether a cursor continues the wallet read without a view. An API from before owner decision 66 ignores
 * `view` and answers this way; only the route without a view accepts such a cursor.
 */
export const continuesWholeWallet = (cursor: string | null): boolean =>
  cursor !== null && readListCursor(cursor)?.list === WHOLE_WALLET;

/** What a reward is worth, within the published limits: an item, a percentage, or an amount of money. */
function isRewardWorth({ kind, percent, amountMinor, currency }: Json): boolean {
  if (kind === 'item') return percent === null && amountMinor === null && currency === null;
  if (kind !== 'discount') return false;
  return percent === null
    ? isWithin(amountMinor, PROGRAM_LIMITS.discountAmountMax) && oneOf(currency, SPEND_CURRENCIES)
    : isWithin(percent, PROGRAM_LIMITS.rewardPercentMax) && amountMinor === null && currency === null;
}

const sameWorth = (a: Json, b: Json) =>
  a.kind === b.kind &&
  a.percent === b.percent &&
  a.amountMinor === b.amountMinor &&
  a.currency === b.currency;

/** The question a handover report puts to the customer, if one waits. */
function isHandover(handover: unknown): boolean {
  if (handover === null) return true;
  return (
    isObject(handover) &&
    isText(handover.reviewId) &&
    isInstant(handover.reportedAt) &&
    isNullableText(handover.shop)
  );
}

/** A reward as the wallet, its program and its own page describe it. */
export function isRewardSummary(value: unknown): boolean {
  return (
    isObject(value) &&
    isText(value.id) &&
    isText(value.programId) &&
    isName(value.programName) &&
    isName(value.description) &&
    isRewardWorth(value) &&
    oneOf(value.state, REWARD_STATES) &&
    isInstant(value.earnedAt) &&
    isInstant(value.deadline) &&
    isNullableInstant(value.individualDeadline) &&
    // An extension is the deadline itself, told apart because it passes the program's end.
    (value.extendedUntil === null ||
      (isInstant(value.extendedUntil) && time(value.extendedUntil) === time(value.deadline))) &&
    isZone(value.timeZone) &&
    // Collected at a known moment, or not collected.
    (value.state === 'collected' ? isInstant(value.collectedAt) : value.collectedAt === null) &&
    isHandover(value.handover) &&
    (value.complaint === null ||
      (isObject(value.complaint) &&
        isText(value.complaint.id) &&
        isText(value.complaint.reference) &&
        oneOf(value.complaint.status, COMPLAINT_STATUSES)))
  );
}

/** Whether `reward` is the reward of `program`, told in the program's own time. */
const isRewardOf = (reward: Json, program: Json) =>
  reward.programId === program.id &&
  reward.timeZone === program.timeZone &&
  // Never before the program's end (`rewardDeadline`).
  time(reward.deadline) >= time(program.endsAt);

/** The published rule, whole, and the same target as the card. */
function isEarningOf(earning: unknown, program: Json): boolean {
  const rule = earningRuleOf(earning);
  if (!rule || !isObject(earning) || rule.threshold !== program.threshold) return false;
  if (program.mechanic !== undefined && program.mechanic !== rule.mechanic) return false;
  return earning.qualifyingItem === undefined || isName(earning.qualifyingItem);
}

/** A program with the customer's progress, as `GET /v1/me/wallet` and `/v1/me/programs/{id}` return it. */
export function isWalletProgram(value: unknown): boolean {
  return (
    isObject(value) &&
    isText(value.id) &&
    [value.name, value.brand, value.reward].every(isName) &&
    // An emblem without a drawing shows the shop: any name will do.
    (value.emblem === undefined || typeof value.emblem === 'string') &&
    isZone(value.timeZone) &&
    // Below nothing after a return, and above the target, are both possible.
    Number.isSafeInteger(value.balance) &&
    isWithin(value.threshold, PROGRAM_LIMITS.thresholdMax) &&
    oneOf(value.status, ['active', 'ended']) &&
    typeof value.completed === 'boolean' &&
    isInstant(value.endsAt) &&
    // Answers from before owner decision 66 carry no rule; a rule that is there must be whole.
    (value.earning === undefined || isEarningOf(value.earning, value))
  );
}

/**
 * One page of `GET /v1/me/wallet?view=…`, read after the cursor `after` (null for the first page), with the
 * programs already `shown` before it. Every reward belongs to a program of the same page: the server reads
 * both from one row. The next cursor is of that view, or of the whole wallet when the API knows no views;
 * later pages stay in the list they started in.
 */
export function isWalletPage(
  value: unknown,
  { view, after, shown = NONE }: { view: 'current' | 'past'; after: string | null; shown?: Shown },
): boolean {
  if (!isObject(value) || !isInstant(value.serverTime)) return false;
  const { programs, rewards } = value;
  if (!isListOf(programs, isWalletProgram) || !isListOf(rewards, isRewardSummary)) return false;
  if (!agree(programs, 'id') || !agree(rewards, 'programId') || !agree(rewards, 'id')) return false;
  const own = `wallet-${view}`;
  const lists = after === null ? [own, WHOLE_WALLET] : [continuesWholeWallet(after) ? WHOLE_WALLET : own];
  const byId = new Map(programs.map((program) => [(program as Json).id, program as Json]));
  return (
    rewards.every((reward) => {
      const program = byId.get((reward as Json).programId);
      return program !== undefined && isRewardOf(reward as Json, program);
    }) && isNextCursor(value.nextCursor, lists, after, programs, shown)
  );
}

/** A page of participating shops, read after the cursor `after`, with the shops already `shown` before it. */
export function isShopsPage(value: unknown, after: string | null = null, shown: Shown = NONE): boolean {
  return (
    isObject(value) &&
    isListOf(value.shops, (shop) => isObject(shop) && isText(shop.id) && isName(shop.name)) &&
    agree(value.shops, 'id') &&
    isNextCursor(value.nextCursor, ['program-shops'], after, value.shops, shown)
  );
}

/** The first shops, and how many there are: more only when another page follows. */
function isFirstShops(value: Json): boolean {
  if (!isShopsPage(value) || !isCount(value.shopCount)) return false;
  const listed = new Set((value.shops as Json[]).map((shop) => shop.id)).size;
  return value.nextCursor === null ? value.shopCount === listed : value.shopCount > listed;
}

function isProgramReward(reward: unknown, program: Json, terms: Json): boolean {
  if (reward === null) return true;
  return (
    isRewardSummary(reward) &&
    isObject(reward) &&
    isRewardOf(reward, program) &&
    // The reward earned is the one published.
    sameWorth(reward, terms)
  );
}

/** `GET /v1/me/programs/{programId}`: this program, whole. */
export function isProgramDetail(value: unknown, programId: string): boolean {
  if (!isObject(value) || !isWalletProgram(value.program) || !isObject(value.program)) return false;
  const { program, rewardTerms } = value;
  return (
    program.id === programId &&
    program.earning !== undefined &&
    typeof value.description === 'string' &&
    isObject(rewardTerms) &&
    isName(rewardTerms.description) &&
    isRewardWorth(rewardTerms) &&
    isProgramReward(value.reward, program, rewardTerms) &&
    oneOf(value.sharing, SHARING_MODES) &&
    oneOf(program.returnPolicy, RETURN_POLICIES) &&
    isInstant(value.startsAt) &&
    time(value.startsAt) < time(program.endsAt) &&
    isNullableInstant(value.extendedFrom) &&
    (value.extendedFrom === null || time(value.extendedFrom) < time(program.endsAt)) &&
    typeof value.earningOpen === 'boolean' &&
    isFirstShops(value) &&
    isInstant(value.serverTime)
  );
}

/**
 * The facts of its program that a reward's page may carry (owner decision 68): an answer from before them
 * has none, and each one that is there must be whole. A reward the retailer honors after a return is never
 * paused.
 */
function hasProgramFacts(reward: Json): boolean {
  const { brand, balance, threshold, earning, returnPolicy } = reward;
  return (
    (brand === undefined || isName(brand)) &&
    (balance === undefined || Number.isSafeInteger(balance)) &&
    (threshold === undefined || isWithin(threshold, PROGRAM_LIMITS.thresholdMax)) &&
    (earning === undefined || (threshold !== undefined && isEarningOf(earning, { threshold }))) &&
    (returnPolicy === undefined || oneOf(returnPolicy, RETURN_POLICIES)) &&
    !(returnPolicy === 'honor_until_deadline' && reward.state === 'paused')
  );
}

/**
 * `GET /v1/me/rewards/{rewardId}`: this reward, with where it can be collected and its reviews. It also
 * brings the reward's card up to date, so it is checked like the card's own answers. A pickup code is
 * timed by its `serverTime`: an answer without one is no use (owner decision 68B, C2-03).
 */
export function isRewardDetail(value: unknown, rewardId: string): boolean {
  return (
    isRewardSummary(value) &&
    isObject(value) &&
    value.id === rewardId &&
    isInstant(value.serverTime) &&
    hasProgramFacts(value) &&
    isNullableText(value.collectedShop) &&
    isListOf(value.shops, (shop) => isObject(shop) && isText(shop.id) && isName(shop.name)) &&
    isListOf(
      value.cases,
      (entry) =>
        isObject(entry) &&
        [entry.id, entry.kind, entry.status].every(isText) &&
        isNullableText(entry.outcome) &&
        isNullableText(entry.reason),
    )
  );
}

/**
 * Whether a program belongs with the past ones, from what one server answer says about it: the rule of
 * `GET /v1/me/wallet?view=past` (`wallet.service.ts`), for the answers that do not name a view. Past is
 * a collected reward, or nothing left to collect: no reward by the program's end, or one whose effective
 * deadline passed, with no handover question waiting. No clock is read: `status` and `state` are the
 * server's, and an expired reward already means that the program ended and no extension is left.
 * `apps/api/test/program-detail.int.test.ts` holds this rule against the query.
 */
export function isPastProgram(
  status: 'active' | 'ended',
  reward: { state: RewardState; handover: unknown } | null,
): boolean {
  if (!reward) return status === 'ended';
  return reward.state === 'collected' || (reward.state === 'expired' && reward.handover === null);
}
