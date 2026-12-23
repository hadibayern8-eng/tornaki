import type { PlanCode } from './catalog.js';

/**
 * Plan feature entitlements and limits (owner decision 59, D13 and D18; docs/decisions/0022, sections 3.1
 * and 16.1; business flow, "Recommended plan features for review"). One row per plan version and feature in
 * `plan_features`; this module gives them meaning. A key it does not know, or a value of the wrong shape,
 * grants nothing (fail closed), and a feature with no row is unavailable. Subscription lifecycle
 * entitlements (earning, campaigns while frozen, collection) stay in `entitlements.ts`: a plan feature never
 * overrides them.
 *
 * Not defined yet, so unavailable until the owner answers: the Growth and Platinum inactivity choices
 * (P06-D08) and the report sets per plan (P06-D10).
 */
export const PLAN_FEATURE_KEYS = [
  'nearby.audience',
  'nearby.radius',
  'nearby.interval',
  'messaging.sending_hours',
  'reminders.inactivity',
  'campaigns.promotional_push',
  'campaigns.one_time_offers',
  'offers.authoring',
] as const;
export type PlanFeatureKey = (typeof PLAN_FEATURE_KEYS)[number];

export type NearbyInterval = '24h' | '3d' | '7d' | 'every_qualifying_visit';

export interface PlanFeatures {
  'nearby.audience'?: { audience: 'members' | 'members_and_eligible_non_members' };
  'nearby.radius'?: { kind: 'fixed' | 'up_to'; meters: number };
  'nearby.interval'?: { choices: NearbyInterval[] };
  'messaging.sending_hours'?: { mode: 'opening_hours' | 'selected_within_opening_hours' };
  'reminders.inactivity'?: { kind: 'fixed'; days: number };
  'campaigns.promotional_push'?: { available: boolean };
  'campaigns.one_time_offers'?: { available: boolean };
  'offers.authoring'?: { available: boolean };
}

const INTERVALS: readonly NearbyInterval[] = ['24h', '3d', '7d', 'every_qualifying_visit'];
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
// Own properties only, exactly these: the database's plan_feature_exact_keys() (0016) agrees.
const exactKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const wholeIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/**
 * The typed value of one feature, or null when the value is not valid for it. PostgreSQL's
 * `plan_feature_value_valid()` (migration 0016) accepts exactly the same values; both are checked against
 * one case matrix (tests/support/plan-feature-cases.ts).
 */
export function parsePlanFeature<K extends PlanFeatureKey>(key: K, value: unknown): PlanFeatures[K] | null {
  if (!isObject(value)) return null;
  const v = value;
  switch (key) {
    case 'nearby.audience':
      return exactKeys(v, ['audience']) &&
        (v.audience === 'members' || v.audience === 'members_and_eligible_non_members')
        ? ({ audience: v.audience } as PlanFeatures[K])
        : null;
    case 'nearby.radius':
      return exactKeys(v, ['kind', 'meters']) &&
        (v.kind === 'fixed' || v.kind === 'up_to') &&
        wholeIn(v.meters, 1, 5000)
        ? ({ kind: v.kind, meters: v.meters } as PlanFeatures[K])
        : null;
    case 'nearby.interval': {
      const choices = v.choices;
      return exactKeys(v, ['choices']) &&
        Array.isArray(choices) &&
        choices.length >= 1 &&
        choices.length <= 4 &&
        choices.every((choice) => INTERVALS.includes(choice as NearbyInterval))
        ? ({ choices: [...choices] } as PlanFeatures[K])
        : null;
    }
    case 'messaging.sending_hours':
      return exactKeys(v, ['mode']) &&
        (v.mode === 'opening_hours' || v.mode === 'selected_within_opening_hours')
        ? ({ mode: v.mode } as PlanFeatures[K])
        : null;
    case 'reminders.inactivity':
      return exactKeys(v, ['kind', 'days']) && v.kind === 'fixed' && wholeIn(v.days, 1, 365)
        ? ({ kind: 'fixed', days: v.days } as PlanFeatures[K])
        : null;
    case 'campaigns.promotional_push':
    case 'campaigns.one_time_offers':
    case 'offers.authoring':
      return exactKeys(v, ['available']) && typeof v.available === 'boolean'
        ? ({ available: v.available } as PlanFeatures[K])
        : null;
    default:
      return null;
  }
}

export function isPlanFeatureKey(value: unknown): value is PlanFeatureKey {
  return typeof value === 'string' && (PLAN_FEATURE_KEYS as readonly string[]).includes(value);
}

/**
 * The features of one plan version from its rows. Unknown keys and invalid values are left out and listed
 * in `ignored`, so a misconfiguration can only remove a feature, never grant one.
 */
export function planFeaturesFor(rows: readonly { feature: string; value: unknown }[]): {
  features: PlanFeatures;
  ignored: string[];
} {
  const features: PlanFeatures = {};
  const ignored: string[] = [];
  for (const row of rows) {
    if (!isPlanFeatureKey(row.feature)) {
      ignored.push(row.feature);
      continue;
    }
    const parsed = parsePlanFeature(row.feature, row.value);
    if (parsed === null) ignored.push(row.feature);
    else (features as Record<string, unknown>)[row.feature] = parsed;
  }
  return { features, ignored: ignored.sort() };
}

/** Whether a yes/no feature is available: only an explicit, valid `true` grants it. */
export function planFeatureAvailable(
  features: PlanFeatures,
  key: 'campaigns.promotional_push' | 'campaigns.one_time_offers' | 'offers.authoring',
): boolean {
  return features[key]?.available === true;
}

/** Catalog version 1, exactly as `0015_phase06_foundations` seeds it (compared by an integration test). */
export const PLAN_FEATURES_V1: Readonly<Record<PlanCode, PlanFeatures>> = {
  basic: {
    'nearby.audience': { audience: 'members' },
    'nearby.radius': { kind: 'fixed', meters: 50 },
    'nearby.interval': { choices: ['7d'] },
    'messaging.sending_hours': { mode: 'opening_hours' },
    'reminders.inactivity': { kind: 'fixed', days: 30 },
    'campaigns.promotional_push': { available: false },
    'campaigns.one_time_offers': { available: false },
    'offers.authoring': { available: false },
  },
  growth: {
    'nearby.audience': { audience: 'members' },
    'nearby.radius': { kind: 'up_to', meters: 300 },
    'nearby.interval': { choices: ['3d', '7d'] },
    'messaging.sending_hours': { mode: 'selected_within_opening_hours' },
    'campaigns.promotional_push': { available: false },
    'campaigns.one_time_offers': { available: false },
    'offers.authoring': { available: false },
  },
  platinum: {
    'nearby.audience': { audience: 'members_and_eligible_non_members' },
    'nearby.radius': { kind: 'up_to', meters: 1000 },
    'nearby.interval': { choices: ['24h', '3d', '7d', 'every_qualifying_visit'] },
    'messaging.sending_hours': { mode: 'selected_within_opening_hours' },
    'campaigns.promotional_push': { available: true },
    'campaigns.one_time_offers': { available: true },
    'offers.authoring': { available: true },
  },
};
