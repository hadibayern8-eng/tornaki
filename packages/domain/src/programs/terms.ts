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

/** Launch mechanics. The wheel (Growth) and branch passports (Platinum) are pilot features. */
export const PROGRAM_MECHANICS = ['stamps', 'points'] as const;
export type ProgramMechanic = (typeof PROGRAM_MECHANICS)[number];

/** Mechanics each plan may publish at launch: every plan has stamps and threshold points. */
export const PLAN_MECHANICS: Readonly<Record<PlanCode, readonly ProgramMechanic[]>> = {
  basic: ['stamps', 'points'],
  growth: ['stamps', 'points'],
  platinum: ['stamps', 'points'],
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

/** Stamps: each qualifying item earns `stampsPerItem` stamps; `threshold` stamps earn the reward. */
export interface StampEarning {
  mechanic: 'stamps';
  threshold: number;
  stampsPerItem: number;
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

export type EarningRule = StampEarning | PointsEarning;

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
  unitMinorMax: 100_000_000,
  discountAmountMax: 100_000_000,
  itemCountMax: 1_000,
  spendMinorMax: 1_000_000_000_000,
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
  | 'currency_unsupported'
  | 'unit_invalid'
  | 'points_per_unit_invalid'
  | 'reward_description_required'
  | 'reward_description_too_long'
  | 'reward_percent_invalid'
  | 'reward_amount_invalid'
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

/** Structural validation of draft or published terms. Coverage and verification are separate. */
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
      if (!isInt(reward.percent, 1, 100)) problems.push('reward_percent_invalid');
    } else if (
      !isInt(reward.amountMinor, 1, PROGRAM_LIMITS.discountAmountMax) ||
      !(SPEND_CURRENCIES as readonly string[]).includes(reward.currency)
    ) {
      problems.push('reward_amount_invalid');
    }
  }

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

/** What a cashier enters at checkout. All integers; spend in minor units. */
export interface EarningInputs {
  itemCount?: number;
  spendMinor?: number;
  currency?: string;
}

export type EarningResult =
  | { ok: true; quantity: number; inputs: EarningInputs }
  | {
      ok: false;
      reason:
        'missing_item_count' | 'missing_spend' | 'currency_mismatch' | 'inputs_invalid' | 'nothing_earned';
    };

/** Units earned by one purchase under a rule. Integer arithmetic only; never floating point. */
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
  if (inputs.spendMinor === undefined || inputs.currency === undefined)
    return { ok: false, reason: 'missing_spend' };
  if (!isInt(inputs.spendMinor, 0, PROGRAM_LIMITS.spendMinorMax))
    return { ok: false, reason: 'inputs_invalid' };
  if (inputs.currency !== rule.currency) return { ok: false, reason: 'currency_mismatch' };
  const units = BigInt(inputs.spendMinor) / BigInt(rule.unitMinor);
  const quantity = units * BigInt(rule.pointsPerUnit);
  if (quantity > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, reason: 'inputs_invalid' };
  return quantity > 0n
    ? {
        ok: true,
        quantity: Number(quantity),
        inputs: { spendMinor: inputs.spendMinor, currency: inputs.currency },
      }
    : { ok: false, reason: 'nothing_earned' };
}

/** Which fields may change after publication (business flow; phase 03 brief). */
export const CORRECTABLE_FIELDS = ['name', 'description', 'emblem'] as const;
export type CorrectableField = (typeof CORRECTABLE_FIELDS)[number];
