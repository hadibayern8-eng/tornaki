/**
 * One matrix of plan-feature configurations for both validators (owner decision 60, D2; finding P06-06):
 * `parsePlanFeature()` in packages/domain reads `JSON.parse(json)`, and PostgreSQL's
 * `plan_feature_value_valid(feature, json::jsonb)` reads the same text. The domain unit test and the
 * database integration test both require every case to give `valid`, so the two cannot drift apart.
 * Each value is written as JSON text so both sides parse exactly the same input.
 */
export interface PlanFeatureCase {
  feature: string;
  json: string;
  valid: boolean;
  why: string;
}

const AVAILABILITY = ['campaigns.promotional_push', 'campaigns.one_time_offers', 'offers.authoring'];

export const PLAN_FEATURE_CASES: readonly PlanFeatureCase[] = [
  // nearby.audience
  { feature: 'nearby.audience', json: '{"audience": "members"}', valid: true, why: 'enumeration' },
  {
    feature: 'nearby.audience',
    json: '{"audience": "members_and_eligible_non_members"}',
    valid: true,
    why: 'enumeration',
  },
  { feature: 'nearby.audience', json: '{"audience": null}', valid: false, why: 'explicit null (P06-06)' },
  { feature: 'nearby.audience', json: '{}', valid: false, why: 'missing property' },
  {
    feature: 'nearby.audience',
    json: '{"audience": "everyone"}',
    valid: false,
    why: 'unknown enumeration value',
  },
  {
    feature: 'nearby.audience',
    json: '{"audience": "Members"}',
    valid: false,
    why: 'enumeration is case-sensitive',
  },
  { feature: 'nearby.audience', json: '{"audience": 1}', valid: false, why: 'number instead of string' },
  {
    feature: 'nearby.audience',
    json: '{"audience": ["members"]}',
    valid: false,
    why: 'array instead of string',
  },
  {
    feature: 'nearby.audience',
    json: '{"audience": "members", "extra": 1}',
    valid: false,
    why: 'unexpected property',
  },
  {
    feature: 'nearby.audience',
    json: '{"audience": "members", "extra": null}',
    valid: false,
    why: 'unexpected null property',
  },
  // nearby.radius
  { feature: 'nearby.radius', json: '{"kind": "fixed", "meters": 1}', valid: true, why: 'lower bound' },
  { feature: 'nearby.radius', json: '{"kind": "up_to", "meters": 5000}', valid: true, why: 'upper bound' },
  {
    feature: 'nearby.radius',
    json: '{"kind": "up_to", "meters": 300.0}',
    valid: true,
    why: 'whole number written with a decimal',
  },
  {
    feature: 'nearby.radius',
    json: '{"kind": "fixed", "meters": 1e3}',
    valid: true,
    why: 'whole number in exponent form',
  },
  {
    feature: 'nearby.radius',
    json: '{"kind": null, "meters": 50}',
    valid: false,
    why: 'explicit null kind (P06-06)',
  },
  {
    feature: 'nearby.radius',
    json: '{"kind": "fixed", "meters": null}',
    valid: false,
    why: 'explicit null meters',
  },
  {
    feature: 'nearby.radius',
    json: '{"kind": null, "meters": null}',
    valid: false,
    why: 'every property null',
  },
  { feature: 'nearby.radius', json: '{"kind": "fixed"}', valid: false, why: 'missing meters' },
  { feature: 'nearby.radius', json: '{"meters": 50}', valid: false, why: 'missing kind' },
  {
    feature: 'nearby.radius',
    json: '{"kind": "fixed", "meters": 0}',
    valid: false,
    why: 'below the lower bound',
  },
  { feature: 'nearby.radius', json: '{"kind": "fixed", "meters": -50}', valid: false, why: 'negative' },
  {
    feature: 'nearby.radius',
    json: '{"kind": "fixed", "meters": 5001}',
    valid: false,
    why: 'above the upper bound',
  },
  { feature: 'nearby.radius', json: '{"kind": "fixed", "meters": 12.5}', valid: false, why: 'fraction' },
  {
    feature: 'nearby.radius',
    json: '{"kind": "fixed", "meters": 1e400}',
    valid: false,
    why: 'beyond double range',
  },
  {
    feature: 'nearby.radius',
    json: '{"kind": "fixed", "meters": "50"}',
    valid: false,
    why: 'numeric string',
  },
  {
    feature: 'nearby.radius',
    json: '{"kind": "fixed", "meters": "abc"}',
    valid: false,
    why: 'non-numeric string',
  },
  {
    feature: 'nearby.radius',
    json: '{"kind": "fixed", "meters": true}',
    valid: false,
    why: 'boolean instead of number',
  },
  { feature: 'nearby.radius', json: '{"kind": "nearest", "meters": 50}', valid: false, why: 'unknown kind' },
  {
    feature: 'nearby.radius',
    json: '{"kind": "fixed", "meters": 50, "unit": "m"}',
    valid: false,
    why: 'unexpected property',
  },
  // nearby.interval
  {
    feature: 'nearby.interval',
    json: '{"choices": ["7d"]}',
    valid: true,
    why: 'one choice (lower length bound)',
  },
  {
    feature: 'nearby.interval',
    json: '{"choices": ["24h", "3d", "7d", "every_qualifying_visit"]}',
    valid: true,
    why: 'four choices (upper length bound)',
  },
  { feature: 'nearby.interval', json: '{"choices": null}', valid: false, why: 'explicit null' },
  { feature: 'nearby.interval', json: '{}', valid: false, why: 'missing property' },
  { feature: 'nearby.interval', json: '{"choices": []}', valid: false, why: 'empty array' },
  {
    feature: 'nearby.interval',
    json: '{"choices": ["24h", "3d", "7d", "every_qualifying_visit", "7d"]}',
    valid: false,
    why: 'five elements',
  },
  { feature: 'nearby.interval', json: '{"choices": [null]}', valid: false, why: 'null element' },
  {
    feature: 'nearby.interval',
    json: '{"choices": ["7d", null]}',
    valid: false,
    why: 'null among valid elements',
  },
  { feature: 'nearby.interval', json: '{"choices": [7]}', valid: false, why: 'number element' },
  { feature: 'nearby.interval', json: '{"choices": [["7d"]]}', valid: false, why: 'nested array element' },
  { feature: 'nearby.interval', json: '{"choices": ["1h"]}', valid: false, why: 'unknown element' },
  { feature: 'nearby.interval', json: '{"choices": "7d"}', valid: false, why: 'string instead of array' },
  {
    feature: 'nearby.interval',
    json: '{"choices": {"0": "7d"}}',
    valid: false,
    why: 'object instead of array',
  },
  {
    feature: 'nearby.interval',
    json: '{"choices": ["7d"], "default": "7d"}',
    valid: false,
    why: 'unexpected property',
  },
  // messaging.sending_hours
  { feature: 'messaging.sending_hours', json: '{"mode": "opening_hours"}', valid: true, why: 'enumeration' },
  {
    feature: 'messaging.sending_hours',
    json: '{"mode": "selected_within_opening_hours"}',
    valid: true,
    why: 'enumeration',
  },
  { feature: 'messaging.sending_hours', json: '{"mode": null}', valid: false, why: 'explicit null (P06-06)' },
  { feature: 'messaging.sending_hours', json: '{}', valid: false, why: 'missing property' },
  {
    feature: 'messaging.sending_hours',
    json: '{"mode": "always"}',
    valid: false,
    why: 'unknown enumeration value',
  },
  {
    feature: 'messaging.sending_hours',
    json: '{"mode": true}',
    valid: false,
    why: 'boolean instead of string',
  },
  {
    feature: 'messaging.sending_hours',
    json: '{"mode": "opening_hours", "from": "09:00"}',
    valid: false,
    why: 'unexpected property',
  },
  {
    feature: 'messaging.sending_hours',
    json: '"opening_hours"',
    valid: false,
    why: 'string instead of object',
  },
  // reminders.inactivity
  { feature: 'reminders.inactivity', json: '{"kind": "fixed", "days": 1}', valid: true, why: 'lower bound' },
  {
    feature: 'reminders.inactivity',
    json: '{"kind": "fixed", "days": 365}',
    valid: true,
    why: 'upper bound',
  },
  {
    feature: 'reminders.inactivity',
    json: '{"kind": null, "days": 30}',
    valid: false,
    why: 'explicit null kind (P06-06)',
  },
  {
    feature: 'reminders.inactivity',
    json: '{"kind": "fixed", "days": null}',
    valid: false,
    why: 'explicit null days',
  },
  { feature: 'reminders.inactivity', json: '{"kind": "fixed"}', valid: false, why: 'missing days' },
  { feature: 'reminders.inactivity', json: '{"days": 30}', valid: false, why: 'missing kind' },
  {
    feature: 'reminders.inactivity',
    json: '{"kind": "choose", "days": 30}',
    valid: false,
    why: 'unknown kind',
  },
  {
    feature: 'reminders.inactivity',
    json: '{"kind": "fixed", "days": 0}',
    valid: false,
    why: 'below the lower bound',
  },
  {
    feature: 'reminders.inactivity',
    json: '{"kind": "fixed", "days": 366}',
    valid: false,
    why: 'above the upper bound',
  },
  { feature: 'reminders.inactivity', json: '{"kind": "fixed", "days": 30.5}', valid: false, why: 'fraction' },
  {
    feature: 'reminders.inactivity',
    json: '{"kind": "fixed", "days": "30"}',
    valid: false,
    why: 'numeric string',
  },
  {
    feature: 'reminders.inactivity',
    json: '{"kind": "fixed", "days": 30, "choices": [30]}',
    valid: false,
    why: 'unexpected property',
  },
  // the three availability features
  ...AVAILABILITY.flatMap((feature): PlanFeatureCase[] => [
    { feature, json: '{"available": true}', valid: true, why: 'true' },
    { feature, json: '{"available": false}', valid: true, why: 'false' },
    { feature, json: '{"available": null}', valid: false, why: 'explicit null' },
    { feature, json: '{}', valid: false, why: 'missing property' },
    { feature, json: '{"available": "yes"}', valid: false, why: 'string instead of boolean' },
    { feature, json: '{"available": 1}', valid: false, why: 'number instead of boolean' },
    { feature, json: '{"available": true, "extra": 1}', valid: false, why: 'unexpected property' },
  ]),
  // value and feature shapes
  { feature: 'offers.authoring', json: 'null', valid: false, why: 'JSON null value' },
  { feature: 'offers.authoring', json: 'true', valid: false, why: 'boolean value' },
  { feature: 'offers.authoring', json: '[{"available": true}]', valid: false, why: 'array value' },
  { feature: 'reports.everything', json: '{"available": true}', valid: false, why: 'unknown feature' },
];
