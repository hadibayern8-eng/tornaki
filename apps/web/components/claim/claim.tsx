'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { direction, errorMessage, t, toAsciiDigits, type Locale, type MessageKey } from '@tornaki/i18n';
import { formatSpend, type SpendCurrency } from '@tornaki/domain/programs';
import { BrandLogo } from '../ui/brand';
import { browserSessionClient, type SessionClient } from '../../lib/session-client';
import {
  TERMINAL_CODES,
  clearPending,
  newWebKey,
  operationFor,
  qrTokenFromHash,
  readPending,
  rememberPending,
  type PendingClaim,
} from '../../lib/claim-model';

/**
 * The shopper's mobile-web claim (business flow: Customer signup and checkout; docs/decisions/0017).
 * The phone's own camera opens the claim link; this page registers the first scan, keeps the
 * private pending claim on this phone while the shopper signs in or signs up, and completes the
 * claim with the same account as the app. Everything is decided by the API; the page only shows
 * its committed answers. No analytics or third-party script runs here, and the page sends no
 * Referer (see the route's metadata).
 */
type Program = { programId: string; name: string; quantity: number; threshold: number | null };
type Option = { kind: 'sharing_set' | 'exclusive'; programs: Program[] };
interface PendingView {
  transactionId: string;
  reference: string;
  shop: { name: string; brand: string };
  purchasedAt: string;
  expiresAt: string;
  status: 'open' | 'completed' | 'expired';
  saleStatus: string;
  selection: { automatic: boolean; options: Option[] };
  offer: { title: string; valueMinor: number; currency: SpendCurrency; earnsLoyalty: boolean } | null;
}
interface Receipt {
  transactionId: string;
  reference: string;
  shop: { name: string };
  kind: 'ordinary' | 'promotional';
  offer: { title: string; valueMinor: number; currency: SpendCurrency } | null;
  credits: {
    programId: string;
    name: string;
    quantity: number;
    status: 'credited' | 'provisional';
    balance: number | null;
    threshold: number | null;
    rewardId: string | null;
  }[];
}
type Settlement = 'awaiting_payment' | 'settled' | 'voided' | 'complete';
type ApiFailure = { code?: string; retryAfterSeconds?: number; details?: Record<string, unknown> };

type Step =
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'failed'; code: string }
  | { kind: 'pending'; view: PendingView }
  | { kind: 'done'; receipt: Receipt; settlement: Settlement };

const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';

async function publicPost<T>(path: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw { code: 'network' } satisfies ApiFailure;
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw payload as ApiFailure;
  return payload as T;
}

function Ltr({ children }: { children: string }) {
  return (
    <bdi dir="ltr" className="ltr">
      {children}
    </bdi>
  );
}

export function ClaimPage({ locale }: { locale: Locale }) {
  const text = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params),
    [locale],
  );
  const [step, setStep] = useState<Step>({ kind: 'loading' });
  const [signedIn, setSignedIn] = useState<{ name: string | null } | null>(null);
  const [choice, setChoice] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phoneStep, setPhoneStep] = useState<'none' | 'number' | 'code'>('none');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const clientRef = useRef<SessionClient | null>(null);
  const pendingRef = useRef<PendingClaim | null>(null);
  const qrRef = useRef<string | null>(null);

  const money = (minor: number, currency: SpendCurrency) => formatSpend(minor, currency, locale);
  const time = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  const describe = (failure: unknown) =>
    errorMessage(locale, (failure as ApiFailure)?.code, {
      seconds: (failure as ApiFailure)?.retryAfterSeconds ?? 60,
    });

  const showPurchase = useCallback(async (transactionId: string) => {
    const client = clientRef.current;
    if (!client) return;
    const purchase = await client.request<{
      receipt: Receipt;
      settlement: Settlement;
      credits: { programId: string; status: string; balance: number | null; rewardId: string | null }[];
    }>('GET', `/v1/me/purchases/${transactionId}`);
    // The receipt is immutable; settlement adds the balances recorded when payment was confirmed.
    const live = new Map(purchase.credits.map((credit) => [credit.programId, credit]));
    const receipt = {
      ...purchase.receipt,
      credits: purchase.receipt.credits.map((credit) => {
        const now = live.get(credit.programId);
        return now && now.status === 'credited'
          ? { ...credit, status: 'credited' as const, balance: now.balance, rewardId: now.rewardId }
          : credit;
      }),
    };
    setStep({ kind: 'done', receipt, settlement: purchase.settlement });
  }, []);

  // Start: read the fragment once, remove it, then register the scan or reopen the stored claim.
  useEffect(() => {
    const client = browserSessionClient(API);
    clientRef.current = client;
    const qrToken = qrTokenFromHash(window.location.hash);
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    qrRef.current = qrToken;
    void (async () => {
      const session = await client.restore().catch(() => null);
      setSignedIn(session ? { name: session.user.displayName } : null);
      const stored = readPending(window.localStorage, new Date());
      pendingRef.current = stored;
      try {
        if (qrToken) {
          const scanned = await publicPost<{ pendingToken: string; claim: PendingView }>('/v1/claims/scan', {
            qrToken,
            ...(stored ? { pendingToken: stored.pendingToken } : {}),
          });
          pendingRef.current = rememberPending(
            window.localStorage,
            stored,
            scanned.pendingToken,
            scanned.claim.expiresAt,
          );
          setStep({ kind: 'pending', view: scanned.claim });
          return;
        }
        if (stored) {
          const read = await publicPost<{ claim: PendingView }>('/v1/claims/pending', {
            pendingToken: stored.pendingToken,
          });
          if (read.claim.status === 'completed' && session) {
            await showPurchase(read.claim.transactionId);
            return;
          }
          setStep({ kind: 'pending', view: read.claim });
          return;
        }
        setStep({ kind: 'empty' });
      } catch (failure) {
        const codeValue = (failure as ApiFailure).code ?? 'generic';
        // A camera re-read of one's own claimed purchase shows its receipt.
        if (codeValue === 'already_processed' && qrToken && session) {
          try {
            const found = await client.request<{ receipt: Receipt; settlement: Settlement }>(
              'POST',
              '/v1/claims/lookup',
              { qrToken },
            );
            setStep({ kind: 'done', receipt: found.receipt, settlement: found.settlement });
            return;
          } catch {
            // Someone else's purchase: the same answer as for anyone.
          }
        }
        if (TERMINAL_CODES.has(codeValue) && !qrToken) clearPending(window.localStorage);
        setStep({ kind: 'failed', code: codeValue });
      }
    })();
  }, [showPurchase]);

  // A promotional purchase waits for the cashier's payment confirmation: re-read now and then.
  useEffect(() => {
    if (step.kind !== 'done' || step.settlement !== 'awaiting_payment') return;
    const id = step.receipt.transactionId;
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (document.visibilityState !== 'visible') return;
      if (attempts > 120) window.clearInterval(timer);
      void showPurchase(id).catch(() => undefined);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [step, showPurchase]);

  async function claim() {
    const client = clientRef.current;
    const pending = pendingRef.current;
    if (!client || !pending || busy) return;
    setBusy(true);
    setError(null);
    const { claim: updated, key } = operationFor(window.localStorage, pending, choice, newWebKey);
    pendingRef.current = updated;
    try {
      const result = await client.request<{ receipt: Receipt }>(
        'POST',
        '/v1/claims',
        { pendingToken: pending.pendingToken, ...(choice ? { programIds: choice } : {}) },
        { 'idempotency-key': key },
      );
      clearPending(window.localStorage);
      pendingRef.current = null;
      await showPurchase(result.receipt.transactionId).catch(() =>
        setStep({
          kind: 'done',
          receipt: result.receipt,
          settlement: result.receipt.kind === 'promotional' ? 'awaiting_payment' : 'complete',
        }),
      );
    } catch (failure) {
      const codeValue = (failure as ApiFailure).code;
      if (codeValue === 'phone_verification_required') setPhoneStep('number');
      if (codeValue && TERMINAL_CODES.has(codeValue)) clearPending(window.localStorage);
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  async function startPhone(event: FormEvent) {
    event.preventDefault();
    const client = clientRef.current;
    if (!client || busy) return;
    setBusy(true);
    setError(null);
    try {
      const started = await client.request<{ challengeId: string }>('POST', '/v1/me/phone/challenges', {
        phone: toAsciiDigits(phone),
        locale,
      });
      setChallengeId(started.challengeId);
      setPhoneStep('code');
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  async function verifyPhone(event: FormEvent) {
    event.preventDefault();
    const client = clientRef.current;
    if (!client || !challengeId || busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.request('POST', `/v1/me/phone/challenges/${challengeId}/verify`, {
        code: toAsciiDigits(code),
      });
      setPhoneStep('none');
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  const signInHref = `/${locale}/sign-in/?next=${encodeURIComponent(`/${locale}/claim/`)}`;

  return (
    <div className="signin" dir={direction(locale)}>
      <header className="signin-header">
        <BrandLogo lockup="compact" treatment="primary" alt={text('brand.name')} />
        <a className="language" href={`/${other}/claim/`} hrefLang={other} lang={other}>
          {other === 'ar' ? 'العربية' : 'English'}
        </a>
      </header>
      <main className="panel stack" aria-live="polite">
        <h1>{step.kind === 'done' ? text('claim.done.title') : text('claim.title')}</h1>
        {signedIn && <p className="muted small">{text('claim.signedInAs', { name: signedIn.name ?? '' })}</p>}
        {step.kind === 'loading' && <p>{text('claim.loading')}</p>}
        {step.kind === 'empty' && (
          <p className="alert alert-info">{errorMessage(locale, 'claim_not_found')}</p>
        )}
        {step.kind === 'failed' && (
          <p className="alert alert-error" role="alert">
            {errorMessage(locale, step.code)}
          </p>
        )}
        {step.kind === 'pending' && (
          <PendingPanel
            view={step.view}
            locale={locale}
            text={text}
            money={money}
            time={time}
            choice={choice}
            onChoose={setChoice}
          />
        )}
        {step.kind === 'pending' && step.view.status === 'open' && (
          <>
            {error && (
              <p className="alert alert-error" role="alert">
                {error}
              </p>
            )}
            {signedIn ? (
              phoneStep === 'none' ? (
                <button
                  type="button"
                  className="button button-primary"
                  disabled={busy || (step.view.selection.options.length > 1 && !choice)}
                  onClick={() => void claim()}
                >
                  {text('claim.confirm')}
                </button>
              ) : phoneStep === 'number' ? (
                <form className="stack" onSubmit={(event) => void startPhone(event)}>
                  <label className="field">
                    <span>{t(locale, 'signIn.phone.label')}</span>
                    <input
                      dir="ltr"
                      inputMode="tel"
                      autoComplete="tel"
                      value={phone}
                      onChange={(event) => setPhone(event.target.value)}
                    />
                  </label>
                  <button type="submit" className="button button-secondary" disabled={busy}>
                    {t(locale, 'signIn.phone.submit')}
                  </button>
                </form>
              ) : (
                <form className="stack" onSubmit={(event) => void verifyPhone(event)}>
                  <label className="field">
                    <span>{t(locale, 'signIn.code.submit')}</span>
                    <input
                      dir="ltr"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={code}
                      onChange={(event) => setCode(event.target.value)}
                    />
                  </label>
                  <button type="submit" className="button button-secondary" disabled={busy}>
                    {t(locale, 'signIn.code.submit')}
                  </button>
                </form>
              )
            ) : (
              <>
                <p className="muted">{text('claim.signInHint')}</p>
                <a className="button button-primary" href={signInHref}>
                  {text('claim.signIn')}
                </a>
              </>
            )}
          </>
        )}
        {step.kind === 'done' && (
          <ReceiptPanel receipt={step.receipt} settlement={step.settlement} text={text} money={money} />
        )}
      </main>
    </div>
  );
}

function PendingPanel({
  view,
  text,
  money,
  time,
  choice,
  onChoose,
}: {
  view: PendingView;
  locale: Locale;
  text: (key: MessageKey, params?: Record<string, string | number>) => string;
  money: (minor: number, currency: SpendCurrency) => string;
  time: (iso: string) => string;
  choice: string[] | null;
  onChoose: (ids: string[]) => void;
}) {
  const options = view.selection.options;
  return (
    <div className="stack">
      <p>
        <strong>{text('claim.at', { shop: view.shop.name })}</strong>
      </p>
      <p className="muted small">
        {text('claim.reference', { reference: '' })}
        <Ltr>{view.reference}</Ltr>
      </p>
      {view.status === 'open' && (
        <p className="muted small">{text('claim.deadline', { time: time(view.expiresAt) })}</p>
      )}
      {view.status === 'expired' && <p className="alert alert-warning">{text('error.claim_expired')}</p>}
      {view.offer && (
        <div className="card stack">
          <p>
            <strong>
              {text('claim.offer', {
                title: view.offer.title,
                value: money(view.offer.valueMinor, view.offer.currency),
              })}
            </strong>
          </p>
          <p className="muted small">
            {text(view.offer.earnsLoyalty ? 'claim.offer.loyalty' : 'claim.offer.noLoyalty')}
          </p>
          <p className="muted small">{text('claim.offer.verify')}</p>
        </div>
      )}
      {options.length === 0 && <p className="muted">{text('claim.nothing')}</p>}
      {options.length === 1 &&
        options[0]?.programs.map((program) => (
          <p key={program.programId}>
            {text('claim.earn', { quantity: program.quantity, program: program.name })}
          </p>
        ))}
      {options.length > 1 && (
        <fieldset className="stack">
          <legend>{text('claim.choose')}</legend>
          {options.map((option) => {
            const ids = option.programs.map((program) => program.programId);
            const label =
              option.kind === 'exclusive'
                ? text('claim.option.exclusive', { program: option.programs[0]?.name ?? '' })
                : text('claim.option.sharing', {
                    programs: option.programs.map((program) => program.name).join(' + '),
                  });
            const selected = choice !== null && [...choice].sort().join(',') === [...ids].sort().join(',');
            return (
              <label key={ids.join(',')} className="checkbox">
                <input type="radio" name="choice" checked={selected} onChange={() => onChoose(ids)} />
                <span>
                  {label} ·{' '}
                  {option.programs
                    .map((program) =>
                      text('claim.earn', { quantity: program.quantity, program: program.name }),
                    )
                    .join(', ')}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}

function ReceiptPanel({
  receipt,
  settlement,
  text,
  money,
}: {
  receipt: Receipt;
  settlement: Settlement;
  text: (key: MessageKey, params?: Record<string, string | number>) => string;
  money: (minor: number, currency: SpendCurrency) => string;
}) {
  const status: MessageKey =
    settlement === 'awaiting_payment'
      ? 'claim.done.approved'
      : settlement === 'settled'
        ? 'claim.done.settled'
        : settlement === 'voided'
          ? 'claim.done.voided'
          : 'claim.done.complete';
  return (
    <div className="stack" data-testid="claim-receipt">
      <p className={`alert ${settlement === 'voided' ? 'alert-warning' : 'alert-success'}`}>{text(status)}</p>
      <p>
        <strong>{text('claim.at', { shop: receipt.shop.name })}</strong>
      </p>
      <p className="muted small">
        {text('claim.reference', { reference: '' })}
        <Ltr>{receipt.reference}</Ltr>
      </p>
      {receipt.offer && (
        <p>
          {text('claim.offer', {
            title: receipt.offer.title,
            value: money(receipt.offer.valueMinor, receipt.offer.currency),
          })}
        </p>
      )}
      {receipt.credits.length === 0 && <p className="muted">{text('claim.nothing')}</p>}
      <ul className="stack">
        {receipt.credits.map((credit) => (
          <li key={credit.programId}>
            {credit.status === 'provisional' && settlement !== 'settled'
              ? text('claim.progress.pending', { program: credit.name, quantity: credit.quantity })
              : credit.balance !== null && credit.threshold !== null
                ? text('claim.progress', {
                    program: credit.name,
                    balance: credit.balance,
                    threshold: credit.threshold,
                  })
                : text('claim.earn', { quantity: credit.quantity, program: credit.name })}
            {credit.rewardId && <strong> · {text('claim.reward', { program: credit.name })}</strong>}
          </li>
        ))}
      </ul>
      <p className="muted small">{text('claim.install')}</p>
    </div>
  );
}
