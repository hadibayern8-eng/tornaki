import type { PlanCode } from '../billing/catalog.js';
import {
  addLocalDays,
  isLocalDate,
  isLocalTime,
  isValidTimeZone,
  localDateOf,
  zonedToUtc,
} from './zoned-time.js';

/**
 * Loyalty program terms (business flow: Creating a loyalty program; Returns and reward
 * eligibility; Recommended plan features). Pure: validation, earning arithmetic, the program
 * window and lifecycle, and the paid-coverage limit on the end date. Nothing here reads a clock
 * or a database; callers pass `now` and the coverage facts.
 */

/**
 * Launch mechanics: the three Basic templates of the business flow's Program template catalog
 * (item stamp card, visit card, spend target; see templates.ts). The wheel (Growth) and branch
 * passports (Platinum) are pilot features and are not offered.
 */
export const PROGRAM_MECHANICS = ['stamps', 'visits', 'points'] as const;
export type ProgramMechanic = (typeof PROGRAM_MECHANICS)[number];

/** Mechanics each plan may publish at launch: Growth and Platinum inherit the Basic templates. */
export const PLAN_MECHANICS: Readonly<Record<PlanCode, readonly ProgramMechanic[]>> = {
  basic: ['stamps', 'visits', 'points'],
  growth: ['stamps', 'visits', 'points'],
  platinum: ['stamps', 'visits', 'points'],
};

/** One supported spend currency per spend-based program (USD, or LBP where supported). */
export const SPEND_CURRENCIES = ['USD', 'LBP'] as const;
export type SpendCurrency = (typeof SPEND_CURRENCIES)[number];
/** Minor units per major unit, for display only; amounts are always integer minor units. */
export const CURRENCY_MINOR_DIGITS: Readonly<Record<SpendCurrency, number>> = { USD: 2, LBP: 0 };

export const SHARING_MODES = ['sharing', 'exclusive'] as const;
export type SharingMode = (typeof SHARING_MODES)[number];

/** What happens to an uncollected reward when a return takes the customer below the threshold. */
export const RETURN_POLICIES = ['honor_until_deadline', 'pause_until_requalified'] as const;
export type ReturnPolicy = (typeof RETURN_POLICIES)[number];

export const PROGRAM_EMBLEMS = ['cup', 'bag', 'gift', 'star', 'heart', 'leaf', 'scissors', 'book'] as const;
export type ProgramEmblem = (typeof PROGRAM_EMBLEMS)[number];

/**
 * Item stamp card: each qualifying item earns `stampsPerItem` stamps; `threshold` stamps earn the
 * reward. Three qualifying items on one receipt earn three times as many stamps.
 */
export interface StampEarning {
  mechanic: 'stamps';
  threshold: number;
  stampsPerItem: number;
  /**
   * What counts as a qualifying item, shown in the terms and on the cashier tile ("Coffee cup").
   * Required for new programs; absent only on programs published before it existed.
   */
  qualifyingItem?: string;
}

/**
 * Visit card: one visit per qualifying transaction, whatever its item count. A transaction
 * qualifies when its spend, in the program currency, is greater than or equal to `minSpendMinor`
 * (owner decision 16, business-flow revision R13: the published minimum is inclusive, so $5.00
 * qualifies for a $5.00 minimum and $4.99 does not). Repeated transactions on the same day each
 * count; a distinct-day rule is a separate (Growth) template and is not offered.
 */
export interface VisitEarning {
  mechanic: 'visits';
  threshold: number;
  currency: SpendCurrency;
  minSpendMinor: number;
}

/**
 * Threshold points: every full `unitMinor` of qualifying spend in `currency` earns
 * `pointsPerUnit` points; `threshold` points earn the reward. Integer arithmetic only.
 */
export interface PointsEarning {
  mechanic: 'points';
  threshold: number;
  currency: SpendCurrency;
  unitMinor: number;
  pointsPerUnit: number;
}

export type EarningRule = StampEarning | VisitEarning | PointsEarning;

export type Reward =
  | { kind: 'item'; description: string }
  | { kind: 'discount'; description: string; percent: number }
  | { kind: 'discount'; description: string; amountMinor: number; currency: SpendCurrency };

/** The program window: whole local days in one zone, ending at the published local cutoff. */
export interface ProgramSchedule {
  timeZone: string;
  startDate: string;
  endDate: string;
  /** Local wall-clock time on the end date when earning and collection close, "HH:MM". */
  endCutoff: string;
}

/** Everything a customer relies on. After publication only content fields may change. */
export interface ProgramTerms {
  name: string;
  description: string;
  emblem: ProgramEmblem;
  earning: EarningRule;
  reward: Reward;
  sharing: SharingMode;
  returnPolicy: ReturnPolicy;
  schedule: ProgramSchedule;
}

export const PROGRAM_LIMITS = {
  nameMax: 60,
  descriptionMax: 400,
  rewardDescriptionMax: 80,
  thresholdMax: 1_000_000,
  stampsPerItemMax: 10,
  pointsPerUnitMax: 1_000,
  /** A percentage discount is a whole percent from 1 to this. */
  rewardPercentMax: 100,
  unitMinorMax: 100_000_000,
  discountAmountMax: 100_000_000,
  itemCountMax: 1_000,
  qualifyingItemMax: 60,
  /** The largest purchase amount accepted, in minor units: 10^12 (for example 1,000,000,000,000 LBP). */
  spendMinorMax: 1_000_000_000_000,
  minSpendMinorMax: 1_000_000_000_000,
  /**
   * Ledger quantities and balances are exact integers within ±(2^53 - 1), the range JavaScript,
   * JSON and the API carry exactly; the database enforces the same bound (docs/decisions/0015).
   * It is a representation limit, not a commercial one: no valid purchase reaches it.
   */
  ledgerQuantityMax: Number.MAX_SAFE_INTEGER,
  /** A program may not run longer than the longest paid term. */
  maxDays: 366,
} as const;

export type TermsProblem =
  | 'name_required'
  | 'name_too_long'
  | 'description_too_long'
  | 'emblem_unknown'
  | 'mechanic_unknown'
  | 'threshold_invalid'
  | 'stamps_per_item_invalid'
  | 'qualifying_item_required'
  | 'qualifying_item_too_long'
  | 'min_spend_invalid'
  | 'currency_unsupported'
  | 'unit_invalid'
  | 'points_per_unit_invalid'
  | 'reward_description_required'
  | 'reward_description_too_long'
  | 'reward_percent_invalid'
  | 'reward_amount_invalid'
  | 'reward_currency_mismatch'
  | 'sharing_unknown'
  | 'return_policy_unknown'
  | 'time_zone_invalid'
  | 'start_date_invalid'
  | 'end_date_invalid'
  | 'cutoff_invalid'
  | 'end_before_start'
  | 'program_too_long';

const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

const trimmed = (value: string) => value.trim();

const isSpendCurrency = (value: unknown): value is SpendCurrency =>
  typeof value === 'string' && (SPEND_CURRENCIES as readonly string[]).includes(value);

/**
 * Business-flow revision R15 (owner decision 34), the one implementation of the rule: a Visit
 * Card or Spend Target pays a fixed monetary reward in its spend currency. True only when both
 * currencies are supported and differ; an unsupported currency is reported on its own
 * (`currency_unsupported`, `reward_amount_invalid`). An item stamp card has no spend currency, so
 * its fixed reward may use any supported currency; item and percentage rewards carry none. Never
 * converts: it compares currency codes only.
 */
export function rewardCurrencyMismatch(
  earning: { mechanic: string; currency?: unknown },
  reward: { kind: string; currency?: unknown; percent?: unknown },
): boolean {
  if (earning.mechanic !== 'visits' && earning.mechanic !== 'points') return false;
  if (reward.kind !== 'discount' || 'percent' in reward) return false;
  return isSpendCurrency(earning.currency) && isSpendCurrency(reward.currency)
    ? earning.currency !== reward.currency
    : false;
}

/**
 * Validation of terms being authored: a draft created or updated, and a draft at publication.
 * Coverage and verification are separate. It applies the current authoring rules, R15 included,
 * so it is never used to judge a stored version snapshot: published versions are read with
 * `earningRuleOf` and `snapshotProblems` (versions.ts), which check form and agreement with the
 * program only, so a program published before a later rule stays valid history.
 */
export function termsProblems(terms: ProgramTerms): TermsProblem[] {
  const problems: TermsProblem[] = [];
  const name = trimmed(terms.name ?? '');
  if (name.length === 0) problems.push('name_required');
  if (name.length > PROGRAM_LIMITS.nameMax) problems.push('name_too_long');
  if ((terms.description ?? '').length > PROGRAM_LIMITS.descriptionMax) problems.push('description_too_long');
  if (!(PROGRAM_EMBLEMS as readonly string[]).includes(terms.emblem)) problems.push('emblem_unknown');

  const earning = terms.earning;
  if (!earning || !(PROGRAM_MECHANICS as readonly string[]).includes(earning.mechanic)) {
    problems.push('mechanic_unknown');
  } else {
    if (!isInt(earning.threshold, 1, PROGRAM_LIMITS.thresholdMax)) problems.push('threshold_invalid');
    if (earning.mechanic === 'stamps') {
      if (!isInt(earning.stampsPerItem, 1, PROGRAM_LIMITS.stampsPerItemMax))
        problems.push('stamps_per_item_invalid');
      const item = trimmed(earning.qualifyingItem ?? '');
      if (item.length === 0) problems.push('qualifying_item_required');
      if (item.length > PROGRAM_LIMITS.qualifyingItemMax) problems.push('qualifying_item_too_long');
    } else if (earning.mechanic === 'visits') {
      if (!(SPEND_CURRENCIES as readonly string[]).includes(earning.currency))
        problems.push('currency_unsupported');
      if (!isInt(earning.minSpendMinor, 1, PROGRAM_LIMITS.minSpendMinorMax))
        problems.push('min_spend_invalid');
    } else {
      if (!(SPEND_CURRENCIES as readonly string[]).includes(earning.currency))
        problems.push('currency_unsupported');
      if (!isInt(earning.unitMinor, 1, PROGRAM_LIMITS.unitMinorMax)) problems.push('unit_invalid');
      if (!isInt(earning.pointsPerUnit, 1, PROGRAM_LIMITS.pointsPerUnitMax))
        problems.push('points_per_unit_invalid');
    }
  }

  const reward = terms.reward;
  const rewardText = trimmed(reward?.description ?? '');
  if (rewardText.length === 0) problems.push('reward_description_required');
  if (rewardText.length > PROGRAM_LIMITS.rewardDescriptionMax) problems.push('reward_description_too_long');
  if (reward?.kind === 'discount') {
    if ('percent' in reward) {
      if (!isInt(reward.percent, 1, PROGRAM_LIMITS.rewardPercentMax)) problems.push('reward_percent_invalid');
    } else if (
      !isInt(reward.amountMinor, 1, PROGRAM_LIMITS.discountAmountMax) ||
      !(SPEND_CURRENCIES as readonly string[]).includes(reward.currency)
    ) {
      problems.push('reward_amount_invalid');
    }
  }
  if (earning && reward && rewardCurrencyMismatch(earning, reward)) problems.push('reward_currency_mismatch');

  if (!(SHARING_MODES as readonly string[]).includes(terms.sharing)) problems.push('sharing_unknown');
  if (!(RETURN_POLICIES as readonly string[]).includes(terms.returnPolicy))
    problems.push('return_policy_unknown');

  const schedule = terms.schedule;
  const zoneOk = isValidTimeZone(schedule?.timeZone);
  if (!zoneOk) problems.push('time_zone_invalid');
  const startOk = isLocalDate(schedule?.startDate ?? '');
  const endOk = isLocalDate(schedule?.endDate ?? '');
  if (!startOk) problems.push('start_date_invalid');
  if (!endOk) problems.push('end_date_invalid');
  if (!isLocalTime(schedule?.endCutoff ?? '')) problems.push('cutoff_invalid');
  if (zoneOk && startOk && endOk && isLocalTime(schedule.endCutoff)) {
    const window = programWindow(schedule);
    if (window.endsAt.getTime() <= window.startsAt.getTime()) problems.push('end_before_start');
    else if (addLocalDays(schedule.startDate, PROGRAM_LIMITS.maxDays) < schedule.endDate)
      problems.push('program_too_long');
  }
  return problems;
}

/** The program window in UTC: from 00:00 on the start date to the cutoff on the end date (exclusive). */
export function programWindow(schedule: ProgramSchedule): { startsAt: Date; endsAt: Date } {
  return {
    startsAt: zonedToUtc(schedule.startDate, '00:00', schedule.timeZone),
    endsAt: zonedToUtc(schedule.endDate, schedule.endCutoff, schedule.timeZone),
  };
}

export type ProgramPhase = 'draft' | 'scheduled' | 'active' | 'expired';

/** Lifecycle from the stored status and the injected clock; no worker has to run. */
export function programPhase(input: {
  status: 'draft' | 'published';
  startsAt: Date;
  endsAt: Date;
  now: Date;
}): ProgramPhase {
  if (input.status === 'draft') return 'draft';
  const now = input.now.getTime();
  if (now >= input.endsAt.getTime()) return 'expired';
  if (now < input.startsAt.getTime()) return 'scheduled';
  return 'active';
}

/**
 * The latest instant a program may end: the confirmed paid-through date, and no later than any
 * participating shop's confirmed removal date. An expected future renewal never counts.
 */
export function coverageLimit(input: {
  paidThrough: Date | null;
  shopRemovals: (Date | null)[];
}): Date | null {
  if (!input.paidThrough) return null;
  let limit = input.paidThrough.getTime();
  for (const removal of input.shopRemovals) if (removal) limit = Math.min(limit, removal.getTime());
  return new Date(limit);
}

/** The latest end date (local) whose cutoff falls within the coverage limit. */
export function maxEndDate(limit: Date | null, timeZone: string, endCutoff: string): string | null {
  if (!limit) return null;
  let date = localDateOf(limit, timeZone);
  if (zonedToUtc(date, endCutoff, timeZone).getTime() > limit.getTime()) date = addLocalDays(date, -1);
  return date;
}

export type ScheduleProblem = 'start_in_past' | 'beyond_paid_coverage' | 'no_paid_coverage';

/** Publication-time schedule checks against the clock and paid coverage. */
export function scheduleProblems(input: {
  schedule: ProgramSchedule;
  now: Date;
  limit: Date | null;
}): ScheduleProblem[] {
  const problems: ScheduleProblem[] = [];
  const today = localDateOf(input.now, input.schedule.timeZone);
  if (input.schedule.startDate < today) problems.push('start_in_past');
  if (!input.limit) problems.push('no_paid_coverage');
  else if (programWindow(input.schedule).endsAt.getTime() > input.limit.getTime())
    problems.push('beyond_paid_coverage');
  return problems;
}

export type ExtensionDecision =
  | { kind: 'extend'; newEndsAt: Date }
  | { kind: 'unchanged' }
  | {
      kind: 'refused';
      reason:
        | 'program_expired'
        | 'program_not_published'
        | 'shortening'
        | 'beyond_paid_coverage'
        | 'no_paid_coverage';
    };

/**
 * A live (scheduled or active) program may move its end date later within paid coverage. Never
 * shorter; never reopened once expired; asking for the current end date again changes nothing.
 */
export function decideExtension(input: {
  status: 'draft' | 'published';
  schedule: ProgramSchedule;
  currentEndsAt: Date;
  newEndDate: string;
  now: Date;
  limit: Date | null;
}): ExtensionDecision {
  if (input.status !== 'published') return { kind: 'refused', reason: 'program_not_published' };
  if (input.now.getTime() >= input.currentEndsAt.getTime())
    return { kind: 'refused', reason: 'program_expired' };
  const newEndsAt = zonedToUtc(input.newEndDate, input.schedule.endCutoff, input.schedule.timeZone);
  if (newEndsAt.getTime() === input.currentEndsAt.getTime()) return { kind: 'unchanged' };
  if (newEndsAt.getTime() < input.currentEndsAt.getTime()) return { kind: 'refused', reason: 'shortening' };
  if (!input.limit) return { kind: 'refused', reason: 'no_paid_coverage' };
  if (newEndsAt.getTime() > input.limit.getTime()) return { kind: 'refused', reason: 'beyond_paid_coverage' };
  return { kind: 'extend', newEndsAt };
}

/**
 * The inputs of ONE program for one purchase, validated on the server: what its rule reads and
 * what the ledger records. All integers; amounts in minor units of `currency`. A purchase that may
 * credit several programs states its facts as `PurchaseInputs` (selection.ts), and
 * `programEarningInputs` derives each program's own inputs from it, so an item count or an
 * eligible spend entered for one program never credits another.
 * - `itemCount`: this stamp card's qualifying items;
 * - `transactionSpendMinor`: the whole transaction's spend (visit card);
 * - `spendMinor`: the spend eligible under this spend target, which may be less than the transaction.
 */
export interface EarningInputs {
  itemCount?: number;
  transactionSpendMinor?: number;
  spendMinor?: number;
  currency?: string;
}

export type EarningRefusalReason =
  | 'missing_item_count'
  | 'missing_transaction_spend'
  | 'missing_spend'
  | 'currency_mismatch'
  | 'inputs_invalid'
  | 'below_minimum_spend'
  | 'nothing_earned'
  | 'quantity_out_of_range';

/**
 * The facts a mechanic reads from one program's inputs, and nothing else: what the ledger binds a
 * retry to and records. A program-specific field of another template (an item count sent to a
 * visit card) is a misrouted input and is refused; the transaction currency is simply not read
 * by an item stamp card.
 */
export function acceptedEarningInputs(
  mechanic: ProgramMechanic,
  inputs: EarningInputs,
): { ok: true; inputs: EarningInputs } | { ok: false } {
  const pick = (fields: (keyof EarningInputs)[], refused: (keyof EarningInputs)[]) => {
    if (refused.some((field) => inputs[field] !== undefined)) return { ok: false as const };
    const accepted: EarningInputs = {};
    for (const field of fields)
      if (inputs[field] !== undefined) Object.assign(accepted, { [field]: inputs[field] });
    return { ok: true as const, inputs: accepted };
  };
  if (mechanic === 'stamps') return pick(['itemCount'], ['transactionSpendMinor', 'spendMinor']);
  if (mechanic === 'visits') return pick(['transactionSpendMinor', 'currency'], ['itemCount', 'spendMinor']);
  return pick(['spendMinor', 'currency'], ['itemCount', 'transactionSpendMinor']);
}

export type EarningResult =
  { ok: true; quantity: number; inputs: EarningInputs } | { ok: false; reason: EarningRefusalReason };

/** Units earned by one purchase under a rule. Exact integer arithmetic only; never floating point. */
export function earnedUnits(rule: EarningRule, inputs: EarningInputs): EarningResult {
  if (rule.mechanic === 'stamps') {
    if (inputs.itemCount === undefined) return { ok: false, reason: 'missing_item_count' };
    if (!isInt(inputs.itemCount, 0, PROGRAM_LIMITS.itemCountMax))
      return { ok: false, reason: 'inputs_invalid' };
    const quantity = inputs.itemCount * rule.stampsPerItem;
    return quantity > 0
      ? { ok: true, quantity, inputs: { itemCount: inputs.itemCount } }
      : { ok: false, reason: 'nothing_earned' };
  }
  if (rule.mechanic === 'visits') {
    if (inputs.transactionSpendMinor === undefined || inputs.currency === undefined)
      return { ok: false, reason: 'missing_transaction_spend' };
    if (!isInt(inputs.transactionSpendMinor, 0, PROGRAM_LIMITS.spendMinorMax))
      return { ok: false, reason: 'inputs_invalid' };
    if (inputs.currency !== rule.currency) return { ok: false, reason: 'currency_mismatch' };
    // Inclusive: a transaction of exactly the published minimum qualifies.
    if (inputs.transactionSpendMinor < rule.minSpendMinor)
      return { ok: false, reason: 'below_minimum_spend' };
    return {
      ok: true,
      quantity: 1,
      inputs: { transactionSpendMinor: inputs.transactionSpendMinor, currency: inputs.currency },
    };
  }
  if (inputs.spendMinor === undefined || inputs.currency === undefined)
    return { ok: false, reason: 'missing_spend' };
  if (!isInt(inputs.spendMinor, 0, PROGRAM_LIMITS.spendMinorMax))
    return { ok: false, reason: 'inputs_invalid' };
  if (inputs.currency !== rule.currency) return { ok: false, reason: 'currency_mismatch' };
  // Only whole earning units count (the published full-unit rule): integer division.
  const units = BigInt(inputs.spendMinor) / BigInt(rule.unitMinor);
  const quantity = units * BigInt(rule.pointsPerUnit);
  if (quantity > BigInt(PROGRAM_LIMITS.ledgerQuantityMax))
    return { ok: false, reason: 'quantity_out_of_range' };
  return quantity > 0n
    ? {
        ok: true,
        quantity: Number(quantity),
        inputs: { spendMinor: inputs.spendMinor, currency: inputs.currency },
      }
    : { ok: false, reason: 'nothing_earned' };
}

/**
 * The earning rule recorded in a published version snapshot (`program_versions.terms`), read back
 * exactly as it was published. Returns null for anything that is not a complete rule, so a
 * damaged snapshot is never silently interpreted.
 */
export function earningRuleOf(value: unknown): EarningRule | null {
  if (!value || typeof value !== 'object') return null;
  const rule = value as Record<string, unknown>;
  const threshold = rule.threshold;
  if (!isInt(threshold, 1, PROGRAM_LIMITS.thresholdMax)) return null;
  const currency = rule.currency;
  const currencyOk =
    typeof currency === 'string' && (SPEND_CURRENCIES as readonly string[]).includes(currency);
  if (rule.mechanic === 'stamps') {
    if (!isInt(rule.stampsPerItem, 1, PROGRAM_LIMITS.stampsPerItemMax)) return null;
    const item = rule.qualifyingItem;
    return {
      mechanic: 'stamps',
      threshold,
      stampsPerItem: rule.stampsPerItem,
      ...(typeof item === 'string' && item.trim().length > 0 ? { qualifyingItem: item } : {}),
    };
  }
  if (rule.mechanic === 'visits') {
    if (!currencyOk || !isInt(rule.minSpendMinor, 1, PROGRAM_LIMITS.minSpendMinorMax)) return null;
    return {
      mechanic: 'visits',
      threshold,
      currency: currency as SpendCurrency,
      minSpendMinor: rule.minSpendMinor,
    };
  }
  if (rule.mechanic === 'points') {
    if (
      !currencyOk ||
      !isInt(rule.unitMinor, 1, PROGRAM_LIMITS.unitMinorMax) ||
      !isInt(rule.pointsPerUnit, 1, PROGRAM_LIMITS.pointsPerUnitMax)
    )
      return null;
    return {
      mechanic: 'points',
      threshold,
      currency: currency as SpendCurrency,
      unitMinor: rule.unitMinor,
      pointsPerUnit: rule.pointsPerUnit,
    };
  }
  return null;
}

/** Which fields may change after publication (business flow; phase 03 brief). */
export const CORRECTABLE_FIELDS = ['name', 'description', 'emblem'] as const;
export type CorrectableField = (typeof CORRECTABLE_FIELDS)[number];
