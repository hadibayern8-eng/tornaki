'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  NOTHING_CONFIRMED,
  confirmPreferences,
  isMarketingPage,
  latestPreference,
  preferenceAccepted,
  preferenceApplied,
  preferenceRequest,
  preferenceResult,
  type BrandPreferenceView,
  type MarketingPageView,
  type MarketingWordingView,
  type PreferenceCommand,
  type ProgramPreferenceView,
} from '@tornaki/domain/messaging';
import { errorMessage, isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { newWebKey } from '../../lib/claim-model';
import { usePagedList } from '../../lib/paged-list';
import { PendingOperation, checked, operationOutcome } from '../../lib/pending-operation';
import type { ApiFailure } from '../../lib/session-client';
import { PagedFooter } from '../ui/paged-footer';

/** A brand as a list read returned it; `readAt` orders that read among this screen's answers. */
type Brand = BrandPreferenceView & { id: string; readAt: number; programs: ProgramPreferenceView[] };
type Call = <T>(method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<T>;

/** The one command whose answer is awaited or was lost; nothing else may be sent meanwhile. */
type Pending =
  | { status: 'sending'; command: PreferenceCommand }
  | { status: 'unknown'; command: PreferenceCommand; checked?: 'not_applied' | 'not_found' }
  | { status: 'checking'; command: PreferenceCommand };

/** Check reads at most this many pages of 20 brands; beyond them it says that it did not find the brand. */
const MAX_CHECK_PAGES = 50;

type Notice = { kind: 'success' | 'error' | 'info'; text: string } | null;

const PREF_ERRORS = new Set([
  'brand_not_found',
  'program_not_found',
  'wording_unknown',
  'wording_not_approved',
]);

/**
 * The customer's marketing preferences on the web (owner decision 61; docs/ux/screens.md, Account ·
 * Preferences): consent per brand, brand and program mutes, the wording and the approved channels. Every
 * change is an explicit desired state sent under one operation key. While its outcome is unknown (a lost or
 * malformed answer, a 5xx, a gateway), nothing else can be sent; Retry resends exactly that request under its
 * key (it can never become the opposite), and Check reads what is saved. The screen shows the newest state known
 * here (preference-view.ts, owner decision 62, P06-11): a retry that a newer change replaced shows that newer
 * state and says so. Page-bound: the operation lives in memory only and belongs to this account (the
 * component is keyed by it).
 */
export function Preferences({ locale, call }: { locale: Locale; call: Call }) {
  const text = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params),
    [locale],
  );
  const ltr = (value: string) => (locale === 'ar' ? isolateLtr(value) : value);
  const [wordings, setWordings] = useState<MarketingWordingView[] | null>(null);
  const [consentAvailable, setConsentAvailable] = useState(false);
  const [confirmed, setConfirmed] = useState(NOTHING_CONFIRMED);
  /** Orders this screen's list reads (when they begin) and confirmed answers (when they arrive). */
  const order = useRef(0);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const operation = useRef(new PendingOperation<{ path: string; body: Record<string, unknown> }>(newWebKey));
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const readPage = useCallback(
    async (cursor: string | null) => {
      const page = checked<MarketingPageView>(
        await call(
          'GET',
          `/v1/me/marketing?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        ),
        isMarketingPage,
      );
      return page;
    },
    [call],
  );
  const brands = usePagedList<Brand>('preferences', async (cursor) => {
    const readAt = (order.current += 1);
    const page = await readPage(cursor);
    if (!cursor) {
      setWordings(page.wordings);
      setConsentAvailable(page.consentAvailable);
    }
    return {
      items: page.brands.map((brand) => ({ ...brand, id: brand.brandId, readAt })),
      nextCursor: page.nextCursor,
    };
  });
  const wording = wordings?.find((candidate) => candidate.language === locale) ?? null;

  /** Turning marketing on needs the wording it agrees to; turning it off never does. */
  const canConsent = consentAvailable && wording !== null;

  const actionText = (command: PreferenceCommand) => {
    const brand = 'brandName' in command ? ltr(command.brandName) : '';
    if (command.kind === 'consent')
      return text(command.granted ? 'prefs.action.consentOn' : 'prefs.action.consentOff', { brand });
    if (command.kind === 'brandMute')
      return text(command.muted ? 'prefs.action.brandMute' : 'prefs.action.brandUnmute', { brand });
    return text(command.muted ? 'prefs.action.programMute' : 'prefs.action.programUnmute', {
      program: ltr(command.programName),
    });
  };
  const describe = (failure: unknown) => {
    const { code, retryAfterSeconds } = (failure ?? {}) as ApiFailure;
    return code && PREF_ERRORS.has(code)
      ? text(`prefs.error.${code}` as MessageKey)
      : errorMessage(locale, code, { seconds: retryAfterSeconds ?? 60 });
  };

  /** Show a confirmed answer, without reading the list again. */
  function settle(command: PreferenceCommand, value: unknown) {
    const answer = value as {
      brand?: BrandPreferenceView;
      program?: ProgramPreferenceView;
      changed: boolean;
      superseded: boolean;
    };
    const at = (order.current += 1);
    setConfirmed((known) =>
      confirmPreferences(
        known,
        {
          ...(answer.brand ? { brand: answer.brand } : {}),
          ...(answer.program ? { programs: [answer.program] } : {}),
        },
        at,
      ),
    );
    const brand = 'brandName' in command ? ltr(command.brandName) : '';
    const { outcome, state } = preferenceResult(command, answer);
    const key: MessageKey = outcome === 'unchanged' ? 'prefs.saved.unchanged' : `prefs.${outcome}.${state}`;
    setNotice({
      kind: outcome === 'superseded' ? 'info' : 'success',
      text: text(key, {
        brand: brand || ltr(command.kind === 'programMute' ? command.programName : ''),
        program: command.kind === 'programMute' ? ltr(command.programName) : '',
      }),
    });
  }

  async function send(command: PreferenceCommand) {
    // A second click, or another control, while one change is unresolved sends nothing.
    if (pending && !(pending.status === 'unknown' && sameCommand(pending.command, command))) return;
    const prepared = operation.current.prepare(preferenceRequest(command));
    setPending({ status: 'sending', command });
    setNotice(null);
    try {
      const value = checked(
        await call('POST', prepared.request.path, prepared.request.body, { 'idempotency-key': prepared.key }),
        (answer) => preferenceAccepted(command, answer),
      );
      if (!live.current) return;
      operation.current.close();
      setPending(null);
      settle(command, value);
    } catch (failure) {
      if (!live.current) return;
      const outcome = operationOutcome(failure);
      operation.current.failed(outcome);
      if (outcome === 'unknown') {
        setPending({ status: 'unknown', command });
        return;
      }
      // Judged and refused, or never judged: nothing was recorded; the next press is a new operation.
      if (outcome === 'refused') operation.current.close();
      setPending(operation.current.unresolved ? { status: 'unknown', command } : null);
      setNotice({
        kind: 'error',
        text: text('prefs.refused', { reason: describe(failure) }),
      });
    }
  }

  /** Read what is saved until the brand is found, show it, and settle the unknown change if it matches. */
  async function check(command: PreferenceCommand) {
    setPending({ status: 'checking', command });
    setNotice(null);
    try {
      let cursor: string | null = null;
      let applied: boolean | null = null;
      for (let pages = 0; pages < MAX_CHECK_PAGES; pages += 1) {
        const readAt = (order.current += 1);
        const page: MarketingPageView = await readPage(cursor);
        if (!live.current) return;
        setConfirmed((known) =>
          page.brands.reduce(
            (all, brand) => confirmPreferences(all, { brand, programs: brand.programs }, readAt),
            known,
          ),
        );
        applied = preferenceApplied(command, page.brands);
        if (applied !== null || !page.nextCursor) break;
        cursor = page.nextCursor;
      }
      if (applied) {
        operation.current.close();
        setPending(null);
        setNotice({ kind: 'success', text: text('prefs.checked.applied') });
        return;
      }
      const found = applied === false;
      setPending({ status: 'unknown', command, checked: found ? 'not_applied' : 'not_found' });
      setNotice({
        kind: 'info',
        text: text(found ? 'prefs.checked.notApplied' : 'prefs.checked.notFound'),
      });
    } catch (failure) {
      if (!live.current) return;
      setPending({ status: 'unknown', command });
      setNotice({ kind: 'error', text: describe(failure) });
    }
  }

  function dismiss() {
    operation.current.close();
    setPending(null);
    setNotice(null);
    void brands.reload();
  }

  const busy = pending !== null;
  const items = (brands.items ?? []).map((brand) => latestPreference(brand, brand.readAt, confirmed));

  return (
    <section className="stack" aria-labelledby="prefs-title" data-testid="preferences">
      <h1 id="prefs-title">{text('prefs.title')}</h1>
      <p>{text('prefs.intro')}</p>
      <p className="small">{text('prefs.channels')}</p>
      <p className="small">{text('prefs.consentVsMute')}</p>
      <p className="small muted">{text('prefs.transactional')}</p>
      <p className="small muted">{text('prefs.device.web')}</p>
      {wordings !== null &&
        (consentAvailable && wording ? (
          <div className="case-card stack" data-testid="consent-wording" data-wording-id={wording.id}>
            <strong>{text('prefs.wording.title')}</strong>
            <p lang={wording.language}>{wording.body}</p>
            {wording.legalStatus === 'synthetic_v0' && (
              <p className="small muted">{text('prefs.wording.synthetic')}</p>
            )}
          </div>
        ) : (
          <p className="alert alert-info">{text('prefs.wording.unavailable')}</p>
        ))}
      {pending?.status === 'unknown' && (
        <div className="alert alert-warning stack" role="alert" data-testid="prefs-uncertain">
          <p>{text('prefs.uncertain', { action: actionText(pending.command) })}</p>
          <div className="row">
            <button
              type="button"
              className="button button-primary"
              onClick={() => void send(pending.command)}
            >
              {text('prefs.retry')}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void check(pending.command)}
            >
              {text('prefs.check')}
            </button>
            {pending.checked && (
              <button type="button" className="button button-secondary" onClick={dismiss}>
                {text('prefs.dismiss')}
              </button>
            )}
          </div>
        </div>
      )}
      {(pending?.status === 'sending' || pending?.status === 'checking') && (
        <p className="small muted" aria-live="polite">
          {text('prefs.saving')}
        </p>
      )}
      {notice && (
        <p
          className={`alert ${notice.kind === 'success' ? 'alert-success' : notice.kind === 'error' ? 'alert-error' : 'alert-info'}`}
          role={notice.kind === 'error' ? 'alert' : 'status'}
          data-testid="prefs-notice"
        >
          {notice.text}
        </p>
      )}
      {busy && pending?.status === 'unknown' && <p className="small muted">{text('prefs.locked')}</p>}
      {brands.items === null && brands.loading && <p>{text('prefs.loading')}</p>}
      {brands.items?.length === 0 && <p>{text('prefs.empty')}</p>}
      {items.map((brand) => (
        <article
          key={brand.brandId}
          className="case-card stack"
          data-testid="brand-preference"
          data-brand-id={brand.brandId}
          data-consented={String(brand.consented)}
          data-muted={String(brand.brandMuted)}
        >
          <h2>{ltr(brand.brandName)}</h2>
          <p>
            <strong>{text(brand.consented ? 'prefs.consent.on' : 'prefs.consent.off')}</strong>
            {brand.consented && brand.consentedAt && (
              <span className="small muted">
                {' · '}
                {text('prefs.consent.since', {
                  date: new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
                    dateStyle: 'medium',
                  }).format(new Date(brand.consentedAt)),
                })}
              </span>
            )}
          </p>
          {brand.brandMuted && <p className="small">{text('prefs.brand.mutedNote')}</p>}
          <div className="row">
            <button
              type="button"
              className={brand.consented ? 'button button-secondary' : 'button button-primary'}
              disabled={busy || (!brand.consented && !canConsent)}
              onClick={() => {
                const about = {
                  kind: 'consent',
                  brandId: brand.brandId,
                  brandName: brand.brandName,
                } as const;
                if (brand.consented) void send({ ...about, granted: false });
                else if (wording) void send({ ...about, granted: true, wordingId: wording.id });
              }}
            >
              {text(brand.consented ? 'prefs.consent.turnOff' : 'prefs.consent.turnOn', {
                brand: ltr(brand.brandName),
              })}
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() =>
                void send({
                  kind: 'brandMute',
                  brandId: brand.brandId,
                  brandName: brand.brandName,
                  muted: !brand.brandMuted,
                })
              }
            >
              {text(brand.brandMuted ? 'prefs.brand.unmute' : 'prefs.brand.mute', {
                brand: ltr(brand.brandName),
              })}
            </button>
          </div>
          {brand.programs.length > 0 && (
            <div className="stack">
              <h3>{text('prefs.programs')}</h3>
              {brand.programs.map((program) => (
                <div
                  key={program.programId}
                  className="row"
                  data-testid="program-preference"
                  data-program-id={program.programId}
                  data-muted={String(program.muted)}
                >
                  <span>
                    {ltr(program.name)} ·{' '}
                    {text(program.muted ? 'prefs.program.muted' : 'prefs.program.active')}
                  </span>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() =>
                      void send({
                        kind: 'programMute',
                        programId: program.programId,
                        programName: program.name,
                        brandId: brand.brandId,
                        muted: !program.muted,
                      })
                    }
                  >
                    {text(program.muted ? 'prefs.program.unmute' : 'prefs.program.mute', {
                      program: ltr(program.name),
                    })}
                  </button>
                </div>
              ))}
            </div>
          )}
        </article>
      ))}
      <PagedFooter list={brands} locale={locale} />
    </section>
  );
}

function sameCommand(a: PreferenceCommand, b: PreferenceCommand): boolean {
  return JSON.stringify(preferenceRequest(a)) === JSON.stringify(preferenceRequest(b));
}
