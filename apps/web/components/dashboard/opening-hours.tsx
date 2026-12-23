'use client';

import { useCallback, useEffect, useState } from 'react';
import { isolateLtr, type MessageKey } from '@tornaki/i18n';
import type { OpeningHoursProblem } from '@tornaki/domain/retail';
import { PendingOperation, operationOutcome } from '../../lib/pending-operation';
import type { ApiFailure } from '../../lib/session-client';
import { newIdempotencyKey, useDashboard } from './context';
import {
  WEEKDAYS,
  draftOf,
  overnight,
  periodsOf,
  problemsByPeriod,
  type OpeningHoursView,
  type WeekDraft,
  type Weekday,
} from './opening-hours-model';
import { ErrorNote } from './shell';

const MAX_PER_DAY = 3;

/**
 * Weekly opening hours of one shop (owner decision 59, D15), in the shop's own zone. The owner edits the
 * whole week and saves it with MFA; the API refuses a stale week (another save in between) and validates
 * every period. Saving again after an unconfirmed outcome resends the same request under the same key.
 */
export function OpeningHoursForm({ retailerId, shopId }: { retailerId: string; shopId: string }) {
  const { text, call, errorText } = useDashboard();
  const [view, setView] = useState<OpeningHoursView | null>(null);
  const [week, setWeek] = useState<WeekDraft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [serverProblems, setServerProblems] = useState<OpeningHoursProblem[] | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'warning'; message: string } | null>(
    null,
  );
  const [operation] = useState(() => new PendingOperation<Record<string, unknown>>(newIdempotencyKey));
  const path = `/v1/retailers/${retailerId}/shops/${shopId}/opening-hours`;

  const load = useCallback(async () => {
    try {
      const value = await call<OpeningHoursView>('GET', path);
      setView(value);
      setWeek(draftOf(value));
      setLoadError(null);
    } catch (failure) {
      setLoadError(errorText(failure));
    }
  }, [call, errorText, path]);
  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) return <ErrorNote error={loadError} />;
  if (!view || !week) return <p className="small muted">{text('common.loading')}</p>;
  const locked = busy || operation.unresolved !== null;
  const problems = problemsByPeriod(week, serverProblems ?? undefined);
  const edit = (next: WeekDraft) => {
    setWeek(next);
    setServerProblems(null);
    setNotice(null);
  };
  const update = (weekday: Weekday, index: number, field: 'opensAt' | 'closesAt', value: string) =>
    edit({
      ...week,
      [weekday]: week[weekday].map((period, i) => (i === index ? { ...period, [field]: value } : period)),
    });

  async function save() {
    if (!view || !week) return;
    setAttempted(true);
    setNotice(null);
    if (problemsByPeriod(week).size > 0) return;
    const prepared = operation.prepare({ expectedRevision: view.revision, periods: periodsOf(week).periods });
    setBusy(true);
    try {
      const saved = await call<OpeningHoursView>('PUT', path, prepared.request, {
        'idempotency-key': prepared.key,
      });
      if (typeof saved?.revision !== 'string' || !Array.isArray(saved.periods)) throw {};
      operation.close();
      setView(saved);
      setWeek(draftOf(saved));
      setAttempted(false);
      setNotice({ kind: 'success', message: text('hours.saved') });
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.failed(outcome);
      const refusal = (failure ?? {}) as ApiFailure;
      if (refusal.code === 'opening_hours_stale') {
        operation.close();
        await load();
        setNotice({ kind: 'warning', message: text('hours.stale') });
      } else if (refusal.code === 'opening_hours_invalid') {
        setServerProblems((refusal.details?.problems as OpeningHoursProblem[] | undefined) ?? []);
        setNotice({ kind: 'error', message: errorText(failure) });
      } else {
        setNotice({
          kind: 'error',
          message: outcome === 'unknown' ? text('hours.uncertain') : errorText(failure),
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="card stack"
      aria-labelledby={`hours-${shopId}`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h3 id={`hours-${shopId}`} style={{ margin: 0 }}>
        {text('hours.title')}
      </h3>
      <p className="small muted">{text('hours.zone', { zone: isolateLtr(view.timeZone) })}</p>
      {!view.configured && <p className="alert alert-info small">{text('hours.notConfigured')}</p>}
      <p className="small muted">{text('hours.hint')}</p>
      {WEEKDAYS.map((weekday) => (
        <fieldset
          key={weekday}
          className="stack"
          data-weekday={weekday}
          style={{ border: 0, padding: 0, margin: 0 }}
        >
          <legend>
            <strong>{text(`weekday.${weekday}` as MessageKey)}</strong>
          </legend>
          {week[weekday].length === 0 && <p className="small muted">{text('hours.closed')}</p>}
          {week[weekday].map((period, index) => {
            const id = `hours-${shopId}-${weekday}-${index}`;
            const shown = attempted || serverProblems ? (problems.get(`${weekday}:${index}`) ?? []) : [];
            return (
              <div key={index} className="stack">
                <div className="row" style={{ alignItems: 'flex-end' }}>
                  <div className="field">
                    <label htmlFor={`${id}-opens`}>{text('hours.opens')}</label>
                    <input
                      id={`${id}-opens`}
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      autoComplete="off"
                      placeholder="09:00"
                      size={6}
                      aria-invalid={shown.length > 0 ? true : undefined}
                      value={period.opensAt}
                      disabled={locked}
                      onChange={(event) => update(weekday, index, 'opensAt', event.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`${id}-closes`}>{text('hours.closes')}</label>
                    <input
                      id={`${id}-closes`}
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      autoComplete="off"
                      placeholder="18:00"
                      size={6}
                      aria-invalid={shown.length > 0 ? true : undefined}
                      value={period.closesAt}
                      disabled={locked}
                      onChange={(event) => update(weekday, index, 'closesAt', event.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="link-button"
                    disabled={locked}
                    onClick={() => edit({ ...week, [weekday]: week[weekday].filter((_, i) => i !== index) })}
                  >
                    {text('hours.removePeriod')}
                  </button>
                </div>
                {overnight(period) && <p className="small">{text('hours.overnight')}</p>}
                {shown.map((problem) => (
                  <p key={problem} className="alert alert-error small" role="alert">
                    {text(`hours.problem.${problem}` as MessageKey)}
                  </p>
                ))}
              </div>
            );
          })}
          {week[weekday].length < MAX_PER_DAY && (
            <button
              type="button"
              className="button button-secondary button-small"
              disabled={locked}
              onClick={() => edit({ ...week, [weekday]: [...week[weekday], { opensAt: '', closesAt: '' }] })}
            >
              {text('hours.addPeriod')}
            </button>
          )}
        </fieldset>
      ))}
      <p className="small muted">{text('hours.allDay')}</p>
      {notice && (
        <p
          className={`alert ${notice.kind === 'success' ? 'alert-success' : notice.kind === 'warning' ? 'alert-warning' : 'alert-error'}`}
          role={notice.kind === 'success' ? 'status' : 'alert'}
        >
          {notice.message}
        </p>
      )}
      <button type="submit" className="button button-primary" disabled={busy}>
        {text('hours.save')}
      </button>
    </form>
  );
}
