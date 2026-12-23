'use client';

import { useCallback, useEffect, useState } from 'react';
import { isolateLtr, type MessageKey } from '@tornaki/i18n';
import type { FlagScopeKind, FlagState } from '@tornaki/domain/flags';
import { usePagedList } from '../../lib/paged-list';
import { PendingOperation, operationOutcome } from '../../lib/pending-operation';
import type { ApiFailure } from '../../lib/session-client';
import { PagedFooter } from '../ui/paged-footer';
import { formatDate } from '../ui/summaries';
import { newIdempotencyKey, useDashboard } from './context';
import {
  SCOPE_KINDS,
  defaultScopeRef,
  emptyFlagForm,
  explain,
  flagChangeBody,
  flagFormProblems,
  rollbackForm,
  scopeRow,
  type FlagCatalogView,
  type FlagForm,
  type FlagFormProblem,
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
 * Feature-flag administration in the platform console (owner decisions 58, D6, and 59, D14; revision R26).
 * Platform administrators with MFA only; the API enforces it. Every change names its scope, sends the
 * version it was based on and a mandatory reason, and asks for confirmation. A stale version is explained
 * and the latest state shown; an unconfirmed outcome is retried under the same key only.
 */
export function AdminFlags() {
  const { text, call, errorText } = useDashboard();
  const [catalog, setCatalog] = useState<FlagCatalogView | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const value = await call<FlagCatalogView>('GET', '/v1/platform/flags');
      setCatalog(value);
      setLoadError(null);
      setSelected((current) => current ?? value.flags[0]?.key ?? null);
    } catch (failure) {
      setLoadError(errorText(failure));
    }
  }, [call, errorText]);
  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) return <ErrorNote error={loadError} />;
  if (!catalog) return <p className="muted">{text('common.loading')}</p>;
  if (catalog.flags.length === 0) return <p className="muted">{text('flags.empty')}</p>;
  const flag = catalog.flags.find((entry) => entry.key === selected) ?? (catalog.flags[0] as FlagView);
  return (
    <div className="stack">
      <p className="small muted">{text('flags.intro')}</p>
      <p className="small">{text('flags.environment', { environment: isolateLtr(catalog.environment) })}</p>
      <div className="field">
        <label htmlFor="flag-key">{text('admin.flags')}</label>
        <select id="flag-key" value={flag.key} onChange={(event) => setSelected(event.target.value)}>
          {catalog.flags.map((entry) => (
            <option key={entry.key} value={entry.key}>
              {text(`flags.feature.${entry.key}` as MessageKey)}
            </option>
          ))}
        </select>
      </div>
      <FlagCard key={flag.key} flag={flag} catalog={catalog} onChanged={load} />
    </div>
  );
}

function FlagCard({
  flag,
  catalog,
  onChanged,
}: {
  flag: FlagView;
  catalog: FlagCatalogView;
  onChanged: () => Promise<void>;
}) {
  const { text, call, errorText, locale } = useDashboard();
  const [form, setForm] = useState<FlagForm>(emptyFlagForm);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'warning'; message: string } | null>(
    null,
  );
  const [operation] = useState(() => new PendingOperation<Record<string, unknown>>(newIdempotencyKey));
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

  async function submit() {
    setAttempted(true);
    setNotice(null);
    if (problems.length > 0) return;
    const { path, body } = flagChangeBody(flag, form);
    const prepared = operation.prepare({ path, body });
    setBusy(true);
    try {
      const result = await call<{ flag: { version: number } }>(
        'PUT',
        prepared.request.path as string,
        prepared.request.body,
        {
          'idempotency-key': prepared.key,
        },
      );
      if (typeof result?.flag?.version !== 'number') throw {};
      operation.close();
      setNotice({ kind: 'success', message: text('flags.saved', { version: result.flag.version }) });
      setForm(emptyFlagForm());
      setAttempted(false);
      await onChanged();
      await history.reload();
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.failed(outcome);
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
      setBusy(false);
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
              disabled={busy || operation.unresolved !== null}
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
                  disabled={busy || operation.unresolved !== null}
                  onChange={(event) => setForm({ ...form, scopeRef: event.target.value, confirmed: false })}
                />
              ) : (
                <select
                  id={`scope-ref-${flag.key}`}
                  value={form.scopeRef}
                  disabled={busy || operation.unresolved !== null}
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
                  disabled={busy || operation.unresolved !== null || (state === 'on' && !flag.activatable)}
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
            disabled={busy || operation.unresolved !== null}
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
            disabled={busy}
            onChange={(event) => setForm({ ...form, confirmed: event.target.checked })}
          />
          <span>{text('flags.confirm', { key: isolateLtr(flag.key) })}</span>
        </label>
        {attempted &&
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
          disabled={busy || (attempted && problems.length > 0)}
        >
          {text('flags.submit')}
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
                disabled={busy || operation.unresolved !== null}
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
