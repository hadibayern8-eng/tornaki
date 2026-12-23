/**
 * Feature flags (owner decisions 58, D6, and 59, D14; business-flow revision R26; docs/decisions/0022,
 * section 3.4). The code catalog is the only source of keys. Each entry carries its activation gate:
 * `blocked` keys are off whatever any row says, so a value written straight into the database can never
 * activate an unauthorized feature. A gate moves from `blocked` to `available` only by a reviewed code change
 * citing the owner's authorization.
 *
 * Resolution for a context (market, plan, retailer): the most specific row that is not `inherit`, in the
 * order retailer → plan → market → global; no such row means off; the result is ANDed with the gate. A flag
 * then only narrows: it never overrides consent, mutes, device permissions, subscription or plan
 * entitlements, tenant isolation, financial restrictions, mandatory privacy controls, owner restrictions or
 * production release blockers (`featureAllowed`).
 */

export const FLAG_SCOPE_KINDS = ['global', 'market', 'plan', 'retailer'] as const;
export type FlagScopeKind = (typeof FLAG_SCOPE_KINDS)[number];
export const FLAG_STATES = ['on', 'off', 'inherit'] as const;
export type FlagState = (typeof FLAG_STATES)[number];

/** Narrowest first: the precedence of an explicit state. */
export const FLAG_PRECEDENCE: readonly FlagScopeKind[] = ['retailer', 'plan', 'market', 'global'];

export type AppEnvironment = 'local' | 'test' | 'staging' | 'production';

export interface FlagCatalogEntry {
  key: string;
  /** What the flag gates (English; the console shows a translated name by key). */
  feature: string;
  /** `available`: an administrator may turn it on (in `environments` only, when listed). */
  gate: 'available' | 'blocked';
  /** Why a blocked key is blocked, or what an available key still needs. */
  gateReason: string;
  environments?: readonly AppEnvironment[];
}

/**
 * Checkpoint 2 catalog. Every gated feature belongs to a later checkpoint that is not authorized, so each is
 * `blocked`, except the proximity fake adapter, which is `available` in local and test environments only
 * (ADR 0022, section 3.4). Real background geofencing stays blocked until separately authorized with
 * P06-D16 and P06-D17 met.
 */
export const FLAG_CATALOG: readonly FlagCatalogEntry[] = [
  {
    key: 'discovery.foreground',
    feature: 'Foreground discovery of nearby shops and offers',
    gate: 'blocked',
    gateReason: 'checkpoint_4_not_authorized',
  },
  {
    key: 'messaging.marketing_reminders',
    feature: 'Marketing reminders (inactivity, progress, near-completion, collection)',
    gate: 'blocked',
    gateReason: 'checkpoints_5_6_not_authorized',
  },
  {
    key: 'campaigns.promotional_push',
    feature: 'Promotional pushes for one-time offer campaigns',
    gate: 'blocked',
    gateReason: 'checkpoint_7_not_authorized',
  },
  {
    key: 'proximity.fake_adapter',
    feature: 'Proximity pilot through the fake adapter (synthetic events)',
    gate: 'available',
    gateReason: 'local_and_test_only',
    environments: ['local', 'test'],
  },
  {
    key: 'proximity.background_alerts',
    feature: 'Real background geofencing alerts',
    gate: 'blocked',
    gateReason: 'background_geofencing_not_authorized',
  },
];

export function catalogEntry(key: string): FlagCatalogEntry | undefined {
  return FLAG_CATALOG.find((entry) => entry.key === key);
}

/** Whether a key may be set on in this environment. Unknown keys never. */
export function activatable(key: string, env: AppEnvironment): boolean {
  const entry = catalogEntry(key);
  if (!entry || entry.gate !== 'available') return false;
  return entry.environments === undefined || entry.environments.includes(env);
}

const MARKET = /^[A-Z]{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PLAN_CODES = ['basic', 'growth', 'platinum'];

/** A scope reference's shape (existence of a market or retailer is the database's and the service's). */
export function validScope(kind: string, ref: string): kind is FlagScopeKind {
  switch (kind) {
    case 'global':
      return ref === 'global';
    case 'market':
      return MARKET.test(ref);
    case 'plan':
      return PLAN_CODES.includes(ref);
    case 'retailer':
      return UUID.test(ref);
    default:
      return false;
  }
}

export interface FlagRow {
  scopeKind: FlagScopeKind;
  scopeRef: string;
  state: FlagState;
  version: number;
}

export interface FlagContext {
  market?: string | null;
  plan?: string | null;
  retailerId?: string | null;
}

export type FlagResolution =
  | { enabled: false; reason: 'unknown_key' | 'blocked' | 'not_in_environment' | 'no_explicit_state' }
  | { enabled: boolean; reason: 'explicit'; decidedBy: { scopeKind: FlagScopeKind; scopeRef: string } };

/** The row that decides a context: the narrowest non-`inherit` row matching it. */
export function decidingRow(rows: readonly FlagRow[], context: FlagContext): FlagRow | undefined {
  const refOf: Record<FlagScopeKind, string | null | undefined> = {
    retailer: context.retailerId,
    plan: context.plan,
    market: context.market,
    global: 'global',
  };
  for (const kind of FLAG_PRECEDENCE) {
    const ref = refOf[kind];
    if (!ref) continue;
    const row = rows.find((candidate) => candidate.scopeKind === kind && candidate.scopeRef === ref);
    if (row && row.state !== 'inherit') return row;
  }
  return undefined;
}

/** The effective state of a key for a context, with the reason (the console's explanation). */
export function resolveFlag(
  key: string,
  rows: readonly FlagRow[],
  context: FlagContext,
  env: AppEnvironment,
): FlagResolution {
  const entry = catalogEntry(key);
  if (!entry) return { enabled: false, reason: 'unknown_key' };
  const row = decidingRow(rows, context);
  if (entry.gate === 'blocked') return { enabled: false, reason: 'blocked' };
  if (entry.environments && !entry.environments.includes(env))
    return { enabled: false, reason: 'not_in_environment' };
  if (!row) return { enabled: false, reason: 'no_explicit_state' };
  return {
    enabled: row.state === 'on',
    reason: 'explicit',
    decidedBy: { scopeKind: row.scopeKind, scopeRef: row.scopeRef },
  };
}

/** The conditions a flag can never override (ADR 0022, section 3.4, point 4). */
export const NEVER_OVERRIDDEN = [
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
] as const;
export type NeverOverridden = (typeof NEVER_OVERRIDDEN)[number];

/**
 * A gated feature is allowed only when its flag resolves on **and** every condition holds. Conditions not
 * supplied count as failed (fail closed). Returns the refusals in catalog order; empty means allowed.
 */
export function featureRefusals(
  flag: Pick<FlagResolution, 'enabled'>,
  conditions: Partial<Record<NeverOverridden, boolean>>,
): ('flag_off' | NeverOverridden)[] {
  const refusals: ('flag_off' | NeverOverridden)[] = flag.enabled ? [] : ['flag_off'];
  for (const condition of NEVER_OVERRIDDEN) if (conditions[condition] !== true) refusals.push(condition);
  return refusals;
}

/** Reason text: 10 to 500 characters after trimming, counted in code points (decision 58, D6). */
export function flagReason(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  const length = [...trimmed].length;
  return length >= 10 && length <= 500 ? trimmed : null;
}
