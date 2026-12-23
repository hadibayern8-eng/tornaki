'use client';

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { isolateLtr, type MessageKey } from '@tornaki/i18n';
import type { FlagScopeKind, FlagState } from '@tornaki/domain/flags';
import { usePagedList } from '../../lib/paged-list';
import { PendingOperation, checked, operationOutcome } from '../../lib/pending-operation';
import type { ApiFailure } from '../../lib/session-client';
import { PagedFooter } from '../ui/paged-footer';
import { formatDate } from '../ui/summaries';
import { newIdempotencyKey, useDashboard } from './context';
import {
  SCOPE_KINDS,
  defaultScopeRef,
  emptyFlagForm,
  explain,
  flagFormProblems,
  flagRequest,
  isFlagChangeAnswer,
  rollbackForm,
  scopeRow,
  type FlagCatalogView,
  type FlagChangeAnswer,
  type FlagForm,
  type FlagFormProblem,
  type FlagRequest,
  type FlagView,
} from './flags-model';
import { ErrorNote } from './shell';

interface FlagChange {
  id: string;
  scopeKind: FlagScopeKind;
  scopeRef: string;
  previousState: FlagState;
  newState: FlagState;
  newVersion: number;
  actor: { displayName: string | null };
  reason: string;
  occurredAt: string;
}

const PROBLEM: Record<FlagFormProblem, MessageKey | null> = {
  reason_short: 'flags.reason.short',
  reason_long: 'flags.reason.long',
  scope_ref: 'flags.scopeRef.retailerHint',
  not_activatable: 'flags.notActivatable',
  unchanged: 'error.flag_unchanged',
  unconfirmed: null,
};

const STATE_CHIP: Record<FlagState, string> = {
  on: 'chip-success',
  off: 'chip-neutral',
  inherit: 'chip-neutral',
};

/**
 * The console's one flag change without a confirmed result (owner decision 60, D3; P06-07). It belongs to
 * `AdminFlags`, which outlives the choice of flag, so choosing another flag can never discard it; and it
 * belongs to one account, because the whole dashboard starts again for another one (`AccountProvider`).
 */
interface FlagOperation {
  pending: PendingOperation<FlagRequest>;
  /** The change on its way or without a confirmed result: the only one that may be sent. */
  held: FlagRequest | null;
  hold: (request: FlagRequest | null) => void;
  /** Synchronous guard: one request at a time, whatever the order of clicks and renders. */
  sending: MutableRefObject<boolean>;
  /** False once the console has gone (another tab of the console is impossible meanwhile; another account). */
  live: () => boolean;
}

/**
 * Feature-flag administration in the platform console (owner decisions 58, D6, and 59, D14; revision R26).
 * Platform administrators with MFA only; the API enforces it. Every change names its scope, sends the
 * version it was based on and a mandatory reason, and asks for confirmation. A stale version is explained
 * and the latest state shown. While a change is on its way or its outcome is unknown, the flag, the
 * console's tabs and the form stay as they were and **Try again** resends that exact change under its key
 * (owner decision 60, D3); leaving the page asks first.
 */
export function AdminFlags({ onHold }: { onHold?: (held: boolean) => void }) {
  const { text, call, errorText } = useDashboard();
  const [catalog, setCatalog] = useState<FlagCatalogView | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending] = useState(() => new PendingOperation<FlagRequest>(newIdempotencyKey));
  const [held, hold] = useState<FlagRequest | null>(null);
  const sending = useRef(false);
  const mounted = useRef(true);
  /** Only the latest read of the catalog is shown: an earlier one arriving late is dropped. */
  const latestLoad = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latestLoad.current += 1;
    };
  }, []);
  useEffect(() => {
    onHold?.(held !== null);
  }, [held, onHold]);
  // The change lives in this page only (as for every dashboard command): leaving asks first.
  useEffect(() => {
    if (!held) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [held]);

  const load = useCallback(async () => {
    const at = ++latestLoad.current;
    try {
      const value = await call<FlagCatalogView>('GET', '/v1/platform/flags');
      if (at !== latestLoad.current) return;
      setCatalog(value);
      setLoadError(null);
      setSelected((current) => current ?? value.flags[0]?.key ?? null);
    } catch (failure) {
      if (at !== latestLoad.current) return;
      setLoadError(errorText(failure));
    }
  }, [call, errorText]);
  useEffect(() => {
    void load();
  }, [load]);

  /** Another flag, never while a change is on its way or without a confirmed result. */
  function choose(key: string) {
    if (pending.unresolved || sending.current) return;
    setSelected(key);
  }

  if (loadError) return <ErrorNote error={loadError} />;
  if (!catalog) return <p className="muted">{text('common.loading')}</p>;
  if (catalog.flags.length === 0) return <p className="muted">{text('flags.empty')}</p>;
  // A held change keeps its own flag on screen, whatever was chosen.
  const shownKey = held?.key ?? selected;
  const flag = catalog.flags.find((entry) => entry.key === shownKey) ?? (catalog.flags[0] as FlagView);
  const operation: FlagOperation = { pending, held, hold, sending, live: () => mounted.current };
  return (
    <div className="stack">
      <p className="small muted">{text('flags.intro')}</p>
      <p className="small">{text('flags.environment', { environment: isolateLtr(catalog.environment) })}</p>
      <div className="field">
        <label htmlFor="flag-key">{text('admin.flags')}</label>
        <select
          id="flag-key"
          value={flag.key}
          disabled={held !== null}
          aria-describedby={held ? 'flag-key-held' : undefined}
          onChange={(event) => choose(event.target.value)}
        >
          {catalog.flags.map((entry) => (
            <option key={entry.key} value={entry.key}>
              {text(`flags.feature.${entry.key}` as MessageKey)}
            </option>
          ))}
        </select>
        {held && (
          <p id="flag-key-held" className="small muted">
            {text('flags.held')}
          </p>
        )}
      </div>
      <FlagCard key={flag.key} flag={flag} catalog={catalog} onChanged={load} operation={operation} />
    </div>
  );
}

function FlagCard({
  flag,
  catalog,
  onChanged,
  operation,
}: {
  flag: FlagView;
  catalog: FlagCatalogView;
  onChanged: () => Promise<void>;
  operation: FlagOperation;
}) {
  const { text, call, errorText, locale, view } = useDashboard();
  const [form, setForm] = useState<FlagForm>(emptyFlagForm);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'warning'; message: string } | null>(
    null,
  );
  const { pending, held } = operation;
  const locked = busy || held !== null;
  const [context, setContext] = useState({
    market: catalog.scopes.markets[0] ?? '',
    plan: '',
    retailerId: '',
  });
  const history = usePagedList<FlagChange>(`${flag.key}`, async (cursor) => {
    const answer = await call<{ changes: FlagChange[]; nextCursor: string | null }>(
      'GET',
      `/v1/platform/flags/${encodeURIComponent(flag.key)}/changes?limit=10${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    return { items: answer.changes, nextCursor: answer.nextCursor };
  });
  const problems = flagFormProblems(flag, form);
  const row = scopeRow(flag, form.scopeKind, form.scopeRef.trim());
  const scopeName = (kind: FlagScopeKind, ref: string, label?: string | null) =>
    kind === 'global'
      ? text('flags.scope.global')
      : text(`flags.scope.${kind}` as MessageKey, { ref: isolateLtr(label ?? ref) });
  const stateName = (state: FlagState) => text(`flags.state.${state}` as MessageKey);
  const gateKey: MessageKey =
    flag.gate === 'blocked'
      ? 'flags.gate.blocked'
      : flag.activatable
        ? 'flags.gate.available'
        : 'flags.gate.notHere';
  const resolution = explain(flag, catalog.environment, context);
  const explanation =
    resolution.reason === 'explicit'
      ? text(resolution.enabled ? 'flags.explain.on' : 'flags.explain.off', {
          scope: scopeName(resolution.decidedBy.scopeKind, resolution.decidedBy.scopeRef),
        })
      : text(
          resolution.reason === 'blocked'
            ? 'flags.explain.blocked'
            : resolution.reason === 'not_in_environment'
              ? 'flags.explain.notHere'
              : 'flags.explain.none',
        );

  /**
   * Save, or Try again. While a change is on its way or has no confirmed result, that exact change (flag,
   * scope, expected version, state, reason, path and key) is the only one sent, whatever the form shows;
   * otherwise the form makes a new one, with a new key. Only a complete answer for that change closes it.
   */
  async function submit() {
    if (operation.sending.current) return;
    setAttempted(true);
    setNotice(null);
    const request = pending.unresolved ?? (problems.length === 0 ? flagRequest(flag, form) : null);
    const actorId = view.account?.id;
    if (!request || !actorId) return;
    const prepared = pending.prepare(request);
    const sent = prepared.request;
    operation.sending.current = true;
    operation.hold(sent);
    setBusy(true);
    try {
      const answer = checked<FlagChangeAnswer>(
        await call<unknown>('PUT', sent.path, sent.body, { 'idempotency-key': prepared.key }),
        (value) => isFlagChangeAnswer(value, sent, actorId),
      );
      pending.close();
      operation.hold(null);
      // An answer for a console that has gone (another account) changes nothing on screen.
      if (!operation.live()) return;
      setNotice({ kind: 'success', message: text('flags.saved', { version: answer.flag.version }) });
      setForm(emptyFlagForm());
      setAttempted(false);
      await onChanged();
      await history.reload();
    } catch (failure) {
      const outcome = operationOutcome(failure);
      pending.failed(outcome);
      // A retry stopped before being judged leaves an earlier unknown outcome unknown.
      operation.hold(pending.unresolved);
      if (!operation.live()) return;
      const refusal = (failure ?? {}) as ApiFailure;
      if (refusal.code === 'flag_version_stale') {
        const details = (refusal.details ?? {}) as { currentState?: FlagState; currentVersion?: number };
        setNotice({
          kind: 'warning',
          message: text('flags.stale', {
            state: details.currentState ? stateName(details.currentState) : '',
            version: details.currentVersion ?? '',
          }),
        });
        // Show what changed meanwhile: the latest rows and the change that made this version stale.
        await onChanged();
        await history.reload();
      } else {
        setNotice({
          kind: 'error',
          message: outcome === 'unknown' ? text('flags.uncertain') : errorText(failure),
        });
      }
    } finally {
      operation.sending.current = false;
      if (operation.live()) setBusy(false);
    }
  }

  return (
    <article className="card stack" aria-labelledby={`flag-${flag.key}`}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 id={`flag-${flag.key}`} style={{ margin: 0 }}>
          {text(`flags.feature.${flag.key}` as MessageKey)}
        </h2>
        <span
          className={`chip ${flag.gate === 'blocked' || !flag.activatable ? 'chip-warning' : 'chip-success'}`}
        >
          {text(gateKey)}
        </span>
      </div>
      <p className="small muted">
        <bdi dir="ltr">{flag.key}</bdi> ·{' '}
        {text('flags.gateReason', { reason: text(`flags.gate.${flag.gateReason}` as MessageKey) })}
      </p>

      <h3>{text('flags.scopes')}</h3>
      {flag.rows.length === 0 ? (
        <p className="small muted">{text('flags.noRows')}</p>
      ) : (
        <div className="table-scroll">
          <table className="data">
            <tbody>
              {flag.rows.map((entry) => (
                <tr key={`${entry.scopeKind}:${entry.scopeRef}`}>
                  <td>{scopeName(entry.scopeKind, entry.scopeRef, entry.scopeLabel)}</td>
                  <td>
                    <span className={`chip ${STATE_CHIP[entry.state]}`}>{stateName(entry.state)}</span>
                  </td>
                  <td className="small">{text('flags.version', { version: entry.version })}</td>
                  <td className="small muted">{formatDate(locale, entry.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <section className="stack" aria-labelledby={`explain-${flag.key}`}>
        <h3 id={`explain-${flag.key}`}>{text('flags.explain')}</h3>
        <div className="grid-2">
          <div className="field">
            <label htmlFor={`explain-market-${flag.key}`}>{text('flags.explain.market')}</label>
            <select
              id={`explain-market-${flag.key}`}
              value={context.market}
              onChange={(event) => setContext({ ...context, market: event.target.value })}
            >
              <option value="">{text('flags.any')}</option>
              {catalog.scopes.markets.map((market) => (
                <option key={market} value={market}>
                  {market}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`explain-plan-${flag.key}`}>{text('flags.explain.plan')}</label>
            <select
              id={`explain-plan-${flag.key}`}
              value={context.plan}
              onChange={(event) => setContext({ ...context, plan: event.target.value })}
            >
              <option value="">{text('flags.any')}</option>
              {catalog.scopes.plans.map((plan) => (
                <option key={plan} value={plan}>
                  {plan}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor={`explain-retailer-${flag.key}`}>{text('flags.explain.retailer')}</label>
          <input
            id={`explain-retailer-${flag.key}`}
            type="text"
            dir="ltr"
            autoComplete="off"
            value={context.retailerId}
            onChange={(event) => setContext({ ...context, retailerId: event.target.value })}
          />
        </div>
        <p className="alert alert-info" data-testid="flag-explanation" aria-live="polite">
          {explanation}
        </p>
      </section>

      <form
        className="stack"
        aria-labelledby={`change-${flag.key}`}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h3 id={`change-${flag.key}`}>{text('flags.change')}</h3>
        <div className="grid-2">
          <div className="field">
            <label htmlFor={`scope-kind-${flag.key}`}>{text('flags.scopeKind')}</label>
            <select
              id={`scope-kind-${flag.key}`}
              value={form.scopeKind}
              disabled={locked}
              onChange={(event) => {
                const kind = event.target.value as FlagScopeKind;
                setForm({
                  ...form,
                  scopeKind: kind,
                  scopeRef: defaultScopeRef(kind, catalog),
                  confirmed: false,
                });
              }}
            >
              {SCOPE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {text(kind === 'global' ? 'flags.scope.global' : (`flags.explain.${kind}` as MessageKey))}
                </option>
              ))}
            </select>
          </div>
          {form.scopeKind !== 'global' && (
            <div className="field">
              <label htmlFor={`scope-ref-${flag.key}`}>{text('flags.scopeRef')}</label>
              {form.scopeKind === 'retailer' ? (
                <input
                  id={`scope-ref-${flag.key}`}
                  type="text"
                  dir="ltr"
                  autoComplete="off"
                  aria-describedby={`scope-ref-hint-${flag.key}`}
                  value={form.scopeRef}
                  disabled={locked}
                  onChange={(event) => setForm({ ...form, scopeRef: event.target.value, confirmed: false })}
                />
              ) : (
                <select
                  id={`scope-ref-${flag.key}`}
                  value={form.scopeRef}
                  disabled={locked}
                  onChange={(event) => setForm({ ...form, scopeRef: event.target.value, confirmed: false })}
                >
                  {(form.scopeKind === 'market' ? catalog.scopes.markets : catalog.scopes.plans).map(
                    (ref) => (
                      <option key={ref} value={ref}>
                        {ref}
                      </option>
                    ),
                  )}
                </select>
              )}
              {form.scopeKind === 'retailer' && (
                <p id={`scope-ref-hint-${flag.key}`} className="small muted">
                  {text('flags.scopeRef.retailerHint')}
                </p>
              )}
            </div>
          )}
        </div>
        <p className="small">{text('flags.currentVersion', { version: row?.version ?? 0 })}</p>
        <fieldset className="field">
          <legend>{text('flags.newState')}</legend>
          <div className="row">
            {(['on', 'off', 'inherit'] as const).map((state) => (
              <label key={state} className="checkbox">
                <input
                  type="radio"
                  name={`state-${flag.key}`}
                  value={state}
                  checked={form.state === state}
                  disabled={locked || (state === 'on' && !flag.activatable)}
                  onChange={() => setForm({ ...form, state, confirmed: false })}
                />
                <span>{stateName(state)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="field">
          <label htmlFor={`reason-${flag.key}`}>{text('flags.reason')}</label>
          <textarea
            id={`reason-${flag.key}`}
            maxLength={600}
            aria-describedby={`reason-hint-${flag.key}`}
            value={form.reason}
            disabled={locked}
            onChange={(event) => setForm({ ...form, reason: event.target.value })}
          />
          <p id={`reason-hint-${flag.key}`} className="small muted">
            {text('flags.reason.hint')}
          </p>
        </div>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={form.confirmed}
            disabled={locked}
            onChange={(event) => setForm({ ...form, confirmed: event.target.checked })}
          />
          <span>{text('flags.confirm', { key: isolateLtr(flag.key) })}</span>
        </label>
        {attempted &&
          held === null &&
          problems
            .map((problem) => PROBLEM[problem])
            .filter((key): key is MessageKey => key !== null)
            .map((key) => (
              <p key={key} className="alert alert-error small" role="alert">
                {text(key)}
              </p>
            ))}
        {notice && (
          <p
            className={`alert ${notice.kind === 'success' ? 'alert-success' : notice.kind === 'warning' ? 'alert-warning' : 'alert-error'}`}
            role={notice.kind === 'success' ? 'status' : 'alert'}
          >
            {notice.message}
          </p>
        )}
        <button
          type="submit"
          className="button button-primary"
          disabled={busy || (held === null && attempted && problems.length > 0)}
        >
          {text(held !== null && pending.unknown ? 'common.retry' : 'flags.submit')}
        </button>
      </form>

      <section className="stack" aria-labelledby={`history-${flag.key}`}>
        <h3 id={`history-${flag.key}`}>{text('flags.history')}</h3>
        {history.items?.length === 0 && <p className="small muted">{text('flags.history.empty')}</p>}
        <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
          {history.items?.map((entry) => (
            <li key={entry.id} className="case-card stack">
              <p style={{ margin: 0 }}>
                {text('flags.history.entry', {
                  scope: scopeName(entry.scopeKind, entry.scopeRef),
                  from: stateName(entry.previousState),
                  to: stateName(entry.newState),
                  version: entry.newVersion,
                })}
              </p>
              <p className="small muted" style={{ margin: 0 }}>
                {text('flags.history.by', {
                  name: entry.actor.displayName ?? '—',
                  at: formatDate(locale, entry.occurredAt),
                })}
              </p>
              <p className="small" style={{ margin: 0 }}>
                {entry.reason}
              </p>
              <button
                type="button"
                className="link-button"
                disabled={locked}
                onClick={() => {
                  setNotice(null);
                  setAttempted(false);
                  setForm(rollbackForm(entry, text('flags.rollback.reason', { version: entry.newVersion })));
                }}
              >
                {text('flags.rollback', { state: stateName(entry.previousState) })}
              </button>
            </li>
          ))}
        </ul>
        <PagedFooter list={history} locale={locale} />
      </section>
    </article>
  );
}
