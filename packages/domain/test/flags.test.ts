import { describe, expect, it } from 'vitest';
import {
  activatable,
  catalogEntry,
  FLAG_CATALOG,
  featureRefusals,
  flagReason,
  NEVER_OVERRIDDEN,
  resolveFlag,
  validScope,
  type FlagRow,
} from '../src/flags.js';

/** FLG-04 and FLG-05, pure parts (owner decisions 58, D6, and 59, D14; ADR 0022, section 3.4). */
const RETAILER = '00000000-0000-4000-8000-00000000a001';
const row = (scopeKind: FlagRow['scopeKind'], scopeRef: string, state: FlagRow['state']): FlagRow => ({
  scopeKind,
  scopeRef,
  state,
  version: 1,
});
const context = { market: 'LB', plan: 'growth', retailerId: RETAILER };
const FAKE = 'proximity.fake_adapter';

describe('flag catalog and gates', () => {
  it('keys are unique and well formed; real background geofencing is blocked everywhere', () => {
    expect(new Set(FLAG_CATALOG.map((entry) => entry.key)).size).toBe(FLAG_CATALOG.length);
    for (const entry of FLAG_CATALOG) expect(entry.key).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$/);
    expect(catalogEntry('proximity.background_alerts')?.gate).toBe('blocked');
    for (const env of ['local', 'test', 'staging', 'production'] as const)
      expect(activatable('proximity.background_alerts', env)).toBe(false);
    expect(activatable(FAKE, 'test')).toBe(true);
    expect(activatable(FAKE, 'production')).toBe(false);
    expect(activatable('unknown.key', 'test')).toBe(false);
    // Every feature of a later, unauthorized checkpoint is blocked.
    for (const key of ['discovery.foreground', 'messaging.marketing_reminders', 'campaigns.promotional_push'])
      expect(catalogEntry(key)?.gate).toBe('blocked');
  });

  it('scope references have one shape per kind', () => {
    expect(validScope('global', 'global')).toBe(true);
    expect(validScope('global', 'LB')).toBe(false);
    expect(validScope('market', 'LB')).toBe(true);
    expect(validScope('market', 'lb')).toBe(false);
    expect(validScope('plan', 'platinum')).toBe(true);
    expect(validScope('plan', 'gold')).toBe(false);
    expect(validScope('retailer', RETAILER)).toBe(true);
    expect(validScope('retailer', RETAILER.toUpperCase())).toBe(false);
    expect(validScope('shop', RETAILER)).toBe(false);
  });

  it('reasons are 10 to 500 characters after trimming, counted in code points', () => {
    expect(flagReason('  enable for the pilot  ')).toBe('enable for the pilot');
    expect(flagReason('too short')).toBeNull();
    expect(flagReason('          ')).toBeNull();
    expect(flagReason('x'.repeat(500))).toHaveLength(500);
    expect(flagReason('x'.repeat(501))).toBeNull();
    expect(flagReason('تفعيل التجربة')).toBe('تفعيل التجربة');
    expect(flagReason('😀'.repeat(10))).not.toBeNull();
    expect(flagReason(undefined)).toBeNull();
  });
});

describe('resolution: retailer, then plan, then market, then global; otherwise off (FLG-04)', () => {
  it('no rows, or only inherit rows: off', () => {
    expect(resolveFlag(FAKE, [], context, 'test')).toEqual({ enabled: false, reason: 'no_explicit_state' });
    expect(
      resolveFlag(
        FAKE,
        [row('global', 'global', 'inherit'), row('retailer', RETAILER, 'inherit')],
        context,
        'test',
      ).enabled,
    ).toBe(false);
  });

  it('a narrower explicit state overrides a broader one', () => {
    expect(
      resolveFlag(FAKE, [row('global', 'global', 'on'), row('retailer', RETAILER, 'off')], context, 'test'),
    ).toEqual({
      enabled: false,
      reason: 'explicit',
      decidedBy: { scopeKind: 'retailer', scopeRef: RETAILER },
    });
    expect(
      resolveFlag(FAKE, [row('plan', 'growth', 'on'), row('market', 'LB', 'off')], context, 'test'),
    ).toMatchObject({
      enabled: true,
      decidedBy: { scopeKind: 'plan' },
    });
    expect(
      resolveFlag(FAKE, [row('market', 'LB', 'on'), row('plan', 'growth', 'inherit')], context, 'test'),
    ).toMatchObject({
      enabled: true,
      decidedBy: { scopeKind: 'market' },
    });
    // Rows for another market, plan or retailer do not apply.
    expect(
      resolveFlag(FAKE, [row('market', 'AE', 'on'), row('plan', 'platinum', 'on')], context, 'test').enabled,
    ).toBe(false);
    // A rollback is just another explicit state.
    expect(resolveFlag(FAKE, [row('global', 'global', 'off')], context, 'test')).toMatchObject({
      enabled: false,
      reason: 'explicit',
    });
  });

  it('unknown keys, blocked keys and keys outside their environment are off whatever the rows say (FLG-05)', () => {
    const allOn = [
      row('global', 'global', 'on'),
      row('market', 'LB', 'on'),
      row('plan', 'growth', 'on'),
      row('retailer', RETAILER, 'on'),
    ];
    expect(resolveFlag('not.in_catalog', allOn, context, 'test')).toEqual({
      enabled: false,
      reason: 'unknown_key',
    });
    expect(resolveFlag('proximity.background_alerts', allOn, context, 'test')).toEqual({
      enabled: false,
      reason: 'blocked',
    });
    expect(resolveFlag(FAKE, allOn, context, 'production')).toEqual({
      enabled: false,
      reason: 'not_in_environment',
    });
  });
});

describe('a flag never overrides (FLG-05)', () => {
  const all = Object.fromEntries(NEVER_OVERRIDDEN.map((condition) => [condition, true]));

  it('allowed only with the flag on and every condition met', () => {
    expect(featureRefusals({ enabled: true }, all)).toEqual([]);
    expect(featureRefusals({ enabled: false }, all)).toEqual(['flag_off']);
  });

  it('each protected condition refuses on its own, with every flag on', () => {
    for (const condition of NEVER_OVERRIDDEN)
      expect(featureRefusals({ enabled: true }, { ...all, [condition]: false })).toEqual([condition]);
    // Missing evidence fails closed.
    expect(featureRefusals({ enabled: true }, {})).toEqual([...NEVER_OVERRIDDEN]);
  });

  it('covers consent, withdrawal, mutes, device permission, subscription, plan, tenant, finance, privacy, owner and blockers', () => {
    expect([...NEVER_OVERRIDDEN]).toEqual([
      'marketing_consent',
      'not_marketing_withdrawn',
      'not_brand_or_program_muted',
      'device_permission',
      'subscription_eligible',
      'plan_entitlement',
      'tenant_isolation',
      'financial_restrictions',
      'privacy_controls',
      'owner_restrictions',
      'release_blockers_cleared',
    ]);
  });
});
