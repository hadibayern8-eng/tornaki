import {
  flagReason,
  resolveFlag,
  type AppEnvironment,
  type FlagResolution,
  type FlagRow,
  type FlagScopeKind,
  type FlagState,
} from '@tornaki/domain/flags';

/**
 * The platform console's feature-flag form (owner decision 59, D14; ADR 0022, section 3.4). Pure, so the
 * form's rules are tested without a browser. The server decides; this only prevents sending what it would
 * refuse and explains the effective state with the same resolver the server uses.
 */
export interface FlagRowView extends FlagRow {
  scopeLabel: string | null;
  updatedAt: string;
}

export interface FlagView {
  key: string;
  feature: string;
  gate: 'available' | 'blocked';
  gateReason: string;
  environments: AppEnvironment[] | null;
  activatable: boolean;
  rows: FlagRowView[];
}

export interface FlagCatalogView {
  environment: AppEnvironment;
  scopes: { markets: string[]; plans: string[] };
  flags: FlagView[];
}

export interface FlagForm {
  scopeKind: FlagScopeKind;
  scopeRef: string;
  state: FlagState;
  reason: string;
  confirmed: boolean;
}

export const SCOPE_KINDS: readonly FlagScopeKind[] = ['global', 'market', 'plan', 'retailer'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const emptyFlagForm = (): FlagForm => ({
  scopeKind: 'global',
  scopeRef: 'global',
  state: 'off',
  reason: '',
  confirmed: false,
});

/** The scope reference a kind starts with. */
export function defaultScopeRef(kind: FlagScopeKind, catalog: FlagCatalogView): string {
  if (kind === 'global') return 'global';
  if (kind === 'market') return catalog.scopes.markets[0] ?? '';
  if (kind === 'plan') return catalog.scopes.plans[0] ?? '';
  return '';
}

/** The stored row of a scope, if any: its version is the change's `expectedVersion` (0 when absent). */
export function scopeRow(flag: FlagView, kind: FlagScopeKind, ref: string): FlagRowView | undefined {
  return flag.rows.find((row) => row.scopeKind === kind && row.scopeRef === ref);
}

export type FlagFormProblem =
  'reason_short' | 'reason_long' | 'scope_ref' | 'not_activatable' | 'unchanged' | 'unconfirmed';

/** What stops this form from being sent, in display order; empty when it may be sent. */
export function flagFormProblems(flag: FlagView, form: FlagForm): FlagFormProblem[] {
  const problems: FlagFormProblem[] = [];
  const ref = form.scopeRef.trim();
  if (form.scopeKind === 'retailer' ? !UUID.test(ref) : ref.length === 0) problems.push('scope_ref');
  if (form.state === 'on' && !flag.activatable) problems.push('not_activatable');
  const current = scopeRow(flag, form.scopeKind, ref)?.state ?? 'inherit';
  if (current === form.state) problems.push('unchanged');
  if (flagReason(form.reason) === null)
    problems.push([...form.reason.trim()].length < 10 ? 'reason_short' : 'reason_long');
  if (!form.confirmed) problems.push('unconfirmed');
  return problems;
}

/** The request body for a form that passed `flagFormProblems`. */
export function flagChangeBody(flag: FlagView, form: FlagForm) {
  const ref = form.scopeRef.trim();
  return {
    path: `/v1/platform/flags/${encodeURIComponent(flag.key)}/scopes/${form.scopeKind}/${encodeURIComponent(ref)}`,
    body: {
      state: form.state,
      expectedVersion: scopeRow(flag, form.scopeKind, ref)?.version ?? 0,
      reason: form.reason.trim(),
    },
  };
}

/**
 * One flag change exactly as it is sent (owner decision 60, D3; P06-07): the flag and scope it targets,
 * the method's path and the body with the expected version, the state and the reason. Kept whole while
 * the change is on its way or has no confirmed result, so **Try again** sends this and nothing else,
 * under its idempotency key (`PendingOperation`), whatever the screen shows meanwhile.
 */
export interface FlagRequest {
  key: string;
  scopeKind: FlagScopeKind;
  scopeRef: string;
  path: string;
  body: { state: FlagState; expectedVersion: number; reason: string };
}

/** The change a form describes now, for a form that passed `flagFormProblems`. */
export function flagRequest(flag: FlagView, form: FlagForm): FlagRequest {
  const { path, body } = flagChangeBody(flag, form);
  return { key: flag.key, scopeKind: form.scopeKind, scopeRef: form.scopeRef.trim(), path, body };
}

export interface FlagChangeAnswer {
  flag: FlagRowView & { key: string };
  change: {
    id: string;
    key: string;
    scopeKind: FlagScopeKind;
    scopeRef: string;
    previousState: FlagState;
    newState: FlagState;
    previousVersion: number;
    newVersion: number;
    actor: { id: string; displayName: string | null };
    reason: string;
    occurredAt: string;
  };
}

const STATES: readonly unknown[] = ['on', 'off', 'inherit'];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Whether a successful answer is the record of this exact change (owner decision 60, D3; P06-07; the
 * convention of owner decision 53, P05-16): the same flag and scope, the requested state at the next
 * version after the expected one, the reason as the server stores it (trimmed), made by the signed-in
 * account. A replay answers with the change first recorded, so it passes too. Anything else (empty,
 * malformed, cut off, another flag, scope, version or actor) leaves the outcome unknown: the operation
 * keeps its request and key.
 */
export function isFlagChangeAnswer(
  value: unknown,
  sent: FlagRequest,
  actorId: string,
): value is FlagChangeAnswer {
  if (!isRecord(value) || !isRecord(value.flag) || !isRecord(value.change)) return false;
  const { flag, change } = value;
  const next = sent.body.expectedVersion + 1;
  return (
    flag.key === sent.key &&
    flag.scopeKind === sent.scopeKind &&
    flag.scopeRef === sent.scopeRef &&
    flag.state === sent.body.state &&
    flag.version === next &&
    typeof flag.updatedAt === 'string' &&
    typeof change.id === 'string' &&
    change.id.length > 0 &&
    change.key === sent.key &&
    change.scopeKind === sent.scopeKind &&
    change.scopeRef === sent.scopeRef &&
    change.newState === sent.body.state &&
    STATES.includes(change.previousState) &&
    change.previousState !== change.newState &&
    change.previousVersion === sent.body.expectedVersion &&
    change.newVersion === next &&
    change.reason === sent.body.reason &&
    typeof change.occurredAt === 'string' &&
    isRecord(change.actor) &&
    change.actor.id === actorId
  );
}

/** The effective state for a chosen context, with the same resolver the server uses. */
export function explain(
  flag: FlagView,
  environment: AppEnvironment,
  context: { market: string; plan: string; retailerId: string },
): FlagResolution {
  return resolveFlag(
    flag.key,
    flag.rows,
    {
      market: context.market || null,
      plan: context.plan || null,
      retailerId: UUID.test(context.retailerId.trim()) ? context.retailerId.trim() : null,
    },
    environment,
  );
}

/** A rollback: the same scope back to the state before a change, with a reason that cites it. */
export function rollbackForm(
  change: { scopeKind: FlagScopeKind; scopeRef: string; previousState: FlagState },
  prefix: string,
): FlagForm {
  return {
    scopeKind: change.scopeKind,
    scopeRef: change.scopeRef,
    state: change.previousState,
    reason: prefix,
    confirmed: false,
  };
}
