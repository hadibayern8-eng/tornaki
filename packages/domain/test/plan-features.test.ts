import { describe, expect, it } from 'vitest';
import {
  PLAN_FEATURE_KEYS,
  PLAN_FEATURES_V1,
  parsePlanFeature,
  planFeatureAvailable,
  planFeaturesFor,
  type PlanFeatureKey,
} from '../src/billing/plan-features.js';
import { PLAN_FEATURE_CASES } from '../../../tests/support/plan-feature-cases.js';

/** Plan features (owner decision 59, D13 and D18; business flow, "Recommended plan features for review"). */
describe('approved plan values (catalog version 1)', () => {
  it('seeds the confirmed radii, intervals, audiences, sending hours and Platinum-only features', () => {
    expect(PLAN_FEATURES_V1.basic['nearby.radius']).toEqual({ kind: 'fixed', meters: 50 });
    expect(PLAN_FEATURES_V1.growth['nearby.radius']).toEqual({ kind: 'up_to', meters: 300 });
    expect(PLAN_FEATURES_V1.platinum['nearby.radius']).toEqual({ kind: 'up_to', meters: 1000 });
    expect(PLAN_FEATURES_V1.basic['nearby.interval']?.choices).toEqual(['7d']);
    expect(PLAN_FEATURES_V1.growth['nearby.interval']?.choices).toEqual(['3d', '7d']);
    expect(PLAN_FEATURES_V1.platinum['nearby.interval']?.choices).toEqual([
      '24h',
      '3d',
      '7d',
      'every_qualifying_visit',
    ]);
    expect(PLAN_FEATURES_V1.basic['nearby.audience']?.audience).toBe('members');
    expect(PLAN_FEATURES_V1.growth['nearby.audience']?.audience).toBe('members');
    expect(PLAN_FEATURES_V1.platinum['nearby.audience']?.audience).toBe('members_and_eligible_non_members');
    expect(PLAN_FEATURES_V1.basic['messaging.sending_hours']?.mode).toBe('opening_hours');
    for (const plan of ['basic', 'growth'] as const)
      for (const key of [
        'campaigns.promotional_push',
        'campaigns.one_time_offers',
        'offers.authoring',
      ] as const)
        expect(planFeatureAvailable(PLAN_FEATURES_V1[plan], key)).toBe(false);
    for (const key of [
      'campaigns.promotional_push',
      'campaigns.one_time_offers',
      'offers.authoring',
    ] as const)
      expect(planFeatureAvailable(PLAN_FEATURES_V1.platinum, key)).toBe(true);
  });

  it('leaves the undecided values out: Growth and Platinum inactivity (P06-D08), report sets (P06-D10)', () => {
    expect(PLAN_FEATURES_V1.basic['reminders.inactivity']).toEqual({ kind: 'fixed', days: 30 });
    expect(PLAN_FEATURES_V1.growth['reminders.inactivity']).toBeUndefined();
    expect(PLAN_FEATURES_V1.platinum['reminders.inactivity']).toBeUndefined();
    expect(PLAN_FEATURE_KEYS.some((key) => key.startsWith('reports.'))).toBe(false);
  });

  it('every seeded value parses back to itself', () => {
    for (const features of Object.values(PLAN_FEATURES_V1))
      for (const [key, value] of Object.entries(features))
        expect(parsePlanFeature(key as (typeof PLAN_FEATURE_KEYS)[number], value)).toEqual(value);
  });
});

describe('invalid configuration never grants anything', () => {
  it('unknown keys and malformed values are ignored, never granted', () => {
    const { features, ignored } = planFeaturesFor([
      { feature: 'offers.authoring', value: { available: 'yes' } },
      { feature: 'campaigns.promotional_push', value: { available: true, extra: 1 } },
      { feature: 'reports.everything', value: { available: true } },
      { feature: 'nearby.radius', value: { kind: 'up_to', meters: 1000.5 } },
      { feature: 'nearby.interval', value: { choices: ['1h'] } },
      { feature: 'reminders.inactivity', value: { kind: 'fixed', days: 0 } },
      { feature: 'nearby.audience', value: { audience: 'everyone' } },
      { feature: 'messaging.sending_hours', value: 'opening_hours' },
      { feature: 'campaigns.one_time_offers', value: { available: true } },
    ]);
    expect(features).toEqual({ 'campaigns.one_time_offers': { available: true } });
    expect(ignored).toEqual([
      'campaigns.promotional_push',
      'messaging.sending_hours',
      'nearby.audience',
      'nearby.interval',
      'nearby.radius',
      'offers.authoring',
      'reminders.inactivity',
      'reports.everything',
    ]);
    expect(planFeatureAvailable(features, 'offers.authoring')).toBe(false);
    expect(planFeatureAvailable({}, 'campaigns.promotional_push')).toBe(false);
  });

  // The same matrix runs against PostgreSQL in packages/db/test/phase06-foundations-schema.int.test.ts
  // (owner decision 60, D2; P06-06), so the two validators agree case by case.
  it.each(PLAN_FEATURE_CASES.map((c) => [c.feature, c.json, c.valid, c.why] as const))(
    '%s %s → valid %s (%s)',
    (feature, json, valid) => {
      const parsed = parsePlanFeature(feature as PlanFeatureKey, JSON.parse(json));
      expect(parsed !== null).toBe(valid);
      if (valid) expect(parsed).toEqual(JSON.parse(json));
      expect(Object.keys(planFeaturesFor([{ feature, value: JSON.parse(json) }]).features)).toEqual(
        valid ? [feature] : [],
      );
    },
  );

  it('a property inherited from a prototype never counts as present', () => {
    const inherited = Object.create({ available: true }) as Record<string, unknown>;
    inherited.extra = true;
    expect(parsePlanFeature('offers.authoring', inherited)).toBeNull();
  });
});
