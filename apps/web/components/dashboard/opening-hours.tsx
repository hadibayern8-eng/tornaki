'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isolateLtr, type MessageKey } from '@tornaki/i18n';
import type { OpeningHoursProblem, OpeningPeriod } from '@tornaki/domain/retail';
import { PendingOperation, checked, operationOutcome } from '../../lib/pending-operation';
import type { ApiFailure } from '../../lib/session-client';
import { newIdempotencyKey, useDashboard } from './context';
import {
  WEEKDAYS,
  draftOf,
  isOpeningHoursView,
  overnight,
  periodsOf,
  problemsByPeriod,
  sameWeek,
  type OpeningHoursView,
  type WeekDraft,
  type Weekday,
} from './opening-hours-model';
import { ErrorNote } from './shell';

const MAX_PER_DAY = 3;

/**
 * One shop's opening hours in the shop list, opened on request (owner decision 60, D4; P06-08). Nothing is
 * read until the owner opens the section, so the list costs no opening-hours request however many shops it
 * has. Once opened, the form stays mounted while the section is closed: unsaved edits survive, reopening
 * reads nothing again, and the week is still checked against the server's revision when saved. A save on
 * its way or without a confirmed result keeps the section open until it is confirmed or refused.
 */
export function OpeningHoursSection({ retailerId, shopId }: { retailerId: string; shopId: string }) {
  const { text } = useDashboard();
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const [held, setHeld] = useState(false);
  const panel = `hours-panel-${shopId}`;
  return (
    <div className="stack" data-shop-hours={shopId}>
      <button
        type="button"
        className="button button-secondary button-small"
        aria-expanded={open}
        aria-controls={panel}
        disabled={open && held}
        aria-describedby={open && held ? `${panel}-held` : undefined}
        onClick={() => {
          if (open && held) return;
          setOpen(!open);
          setOpened(true);
        }}
      >
        {text(open ? 'hours.hide' : 'hours.show')}
      </button>
      {open && held && (
        <p id={`${panel}-held`} className="small muted">
          {text('hours.held')}
        </p>
      )}
      {opened && (
        <div id={panel} hidden={!open}>
          <OpeningHoursForm retailerId={retailerId} shopId={shopId} onHold={setHeld} />
        </div>
      )}
    </div>
  );
}

/** One exact save: the shop's path and the whole week with the revision it was based on. */
interface HoursRequest {
  path: string;
  body: { expectedRevision: string; periods: OpeningPeriod[] };
}

/**
 * Weekly opening hours of one shop (owner decision 59, D15), in the shop's own zone. The owner edits the
 * whole week and saves it with MFA; the API refuses a stale week (another save in between) and validates
 * every period. Saving again after an unconfirmed outcome resends the same request under the same key, and
 * only a complete view of this shop ends it (owner decision 60, D4).
 */
export function OpeningHoursForm({
  retailerId,
  shopId,
  onHold,
}: {
  retailerId: string;
  shopId: string;
  onHold?: (held: boolean) => void;
}) {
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
  const [operation] = useState(() => new PendingOperation<HoursRequest>(newIdempotencyKey));
  /** The save on its way or without a confirmed result: the only one that may be sent. */
  const [held, setHeld] = useState<HoursRequest | null>(null);
  const sending = useRef(false);
  const mounted = useRef(true);
  /** Only the latest read is shown: an earlier one arriving late is dropped. */
  const latestRead = useRef(0);
  const path = `/v1/retailers/${retailerId}/shops/${shopId}/opening-hours`;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latestRead.current += 1;
    };
  }, []);
  useEffect(() => {
    onHold?.(held !== null);
  }, [held, onHold]);
  // The save lives in this page only (as for every dashboard command): leaving asks first.
  useEffect(() => {
    if (!held) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [held]);

  const show = useCallback((value: OpeningHoursView) => {
    setView(value);
    setWeek(draftOf(value));
    setServerProblems(null);
    setAttempted(false);
  }, []);

  const load = useCallback(async () => {
    const at = ++latestRead.current;
    setLoadError(null);
    try {
      const value = checked<OpeningHoursView>(await call<unknown>('GET', path), (answer) =>
        isOpeningHoursView(answer, shopId),
      );
      if (at !== latestRead.current) return;
      show(value);
    } catch (failure) {
      if (at !== latestRead.current) return;
      setLoadError(errorText(failure));
    }
  }, [call, errorText, path, shopId, show]);
  useEffect(() => {
    void load();
  }, [load]);

  if (loadError && !view)
    return (
      <div className="stack">
        <ErrorNote error={loadError} />
        <button type="button" className="button button-secondary button-small" onClick={() => void load()}>
          {text('common.retry')}
        </button>
      </div>
    );
  if (!view || !week) return <p className="small muted">{text('common.loading')}</p>;
  const locked = busy || held !== null;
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
    if (!view || !week || sending.current) return;
    setAttempted(true);
    setNotice(null);
    const fresh =
      problemsByPeriod(week).size === 0
        ? { path, body: { expectedRevision: view.revision, periods: periodsOf(week).periods } }
        : null;
    const request = operation.unresolved ?? fresh;
    if (!request) return;
    const prepared = operation.prepare(request);
    const sent = prepared.request;
    sending.current = true;
    setHeld(sent);
    setBusy(true);
    try {
      const saved = checked<OpeningHoursView>(
        await call<unknown>('PUT', sent.path, sent.body, { 'idempotency-key': prepared.key }),
        (answer) => isOpeningHoursView(answer, shopId),
      );
      operation.close();
      setHeld(null);
      if (!mounted.current) return;
      latestRead.current += 1;
      show(saved);
      // A replay answers with the week as it is now: if another save replaced this one since, say so.
      setNotice(
        sameWeek(saved.periods, sent.body.periods)
          ? { kind: 'success', message: text('hours.saved') }
          : { kind: 'warning', message: text('hours.replaced') },
      );
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.failed(outcome);
      // A retry stopped before being judged leaves an earlier unknown outcome unknown.
      setHeld(operation.unresolved);
      if (!mounted.current) return;
      const refusal = (failure ?? {}) as ApiFailure;
      if (refusal.code === 'opening_hours_stale') {
        operation.close();
        setHeld(null);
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
      sending.current = false;
      if (mounted.current) setBusy(false);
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
        {text(held !== null && operation.unknown ? 'common.retry' : 'hours.save')}
      </button>
    </form>
  );
}
