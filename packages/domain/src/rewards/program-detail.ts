import {
  isCount,
  isInstant,
  isListOf,
  isNullableCount,
  isNullableInstant,
  isObject,
  isText,
  oneOf,
} from '../answer-checks.js';
import { RETURN_POLICIES, SHARING_MODES, SPEND_CURRENCIES, earningRuleOf } from '../programs/terms.js';

/**
 * The answers behind the customer's loyalty cards (owner decision 66), checked before the app shows
 * them: a card, a date or a rule is never drawn from an incomplete answer or one about another program.
 */

/** A program with the customer's progress, as `GET /v1/me/wallet` and `/v1/me/programs/{id}` return it. */
export function isWalletProgram(value: unknown): boolean {
  return (
    isObject(value) &&
    [value.id, value.name, value.brand, value.reward, value.timeZone].every(isText) &&
    typeof value.balance === 'number' &&
    Number.isSafeInteger(value.balance) &&
    isCount(value.threshold) &&
    value.threshold > 0 &&
    oneOf(value.status, ['active', 'ended']) &&
    typeof value.completed === 'boolean' &&
    isInstant(value.endsAt) &&
    // Answers from before owner decision 66 carry no rule; a rule that is there must be whole.
    (value.earning === undefined || earningRuleOf(value.earning) !== null)
  );
}

/** A page of participating shops. */
export function isShopsPage(value: unknown): boolean {
  return (
    isObject(value) &&
    isListOf(value.shops, (shop) => isObject(shop) && isText(shop.id) && isText(shop.name)) &&
    (value.nextCursor === null || isText(value.nextCursor))
  );
}

function isRewardTerms(value: unknown): boolean {
  if (!isObject(value) || !isText(value.description)) return false;
  if (!isNullableCount(value.percent) || !isNullableCount(value.amountMinor)) return false;
  if (value.kind === 'item') return true;
  return (
    value.kind === 'discount' &&
    (value.percent !== null || (value.amountMinor !== null && oneOf(value.currency, SPEND_CURRENCIES)))
  );
}

/** `GET /v1/me/programs/{programId}`: this program, whole. */
export function isProgramDetail(value: unknown, programId: string): boolean {
  if (!isObject(value) || !isWalletProgram(value.program) || !isObject(value.program)) return false;
  const { reward } = value;
  return (
    value.program.id === programId &&
    value.program.earning !== undefined &&
    (reward === null ||
      (isObject(reward) &&
        isText(reward.id) &&
        reward.programId === programId &&
        oneOf(reward.state, ['available', 'paused', 'collected', 'expired']) &&
        isInstant(reward.deadline))) &&
    typeof value.description === 'string' &&
    isRewardTerms(value.rewardTerms) &&
    oneOf(value.sharing, SHARING_MODES) &&
    oneOf(value.program.returnPolicy, RETURN_POLICIES) &&
    isInstant(value.startsAt) &&
    isNullableInstant(value.extendedFrom) &&
    typeof value.earningOpen === 'boolean' &&
    isCount(value.shopCount) &&
    isShopsPage(value)
  );
}
