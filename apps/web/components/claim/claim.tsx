'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { direction, errorMessage, t, toAsciiDigits, type Locale, type MessageKey } from '@tornaki/i18n';
import { formatSpend, type SpendCurrency } from '@tornaki/domain/programs';
import { BrandLogo } from '../ui/brand';
import type { SessionClient } from '../../lib/session-client';
import {
  TERMINAL_CODES,
  heldByOther,
  isClaimReceipt,
  isScanAnswer,
  mustWarn,
  newWebKey,
  qrTokenFromHash,
  type PendingClaim,
} from '../../lib/claim-model';
import { browserClaimStore } from '../../lib/claim-store';
import { operationOutcome } from '../../lib/pending-operation';
import { useAccount, type Account } from '../../lib/use-account';
import { AccountGate, AccountUnconfirmed } from '../session/account-gate';
import { ReplaceWarning } from './replace-warning';

/**
 * The shopper's mobile-web claim (business flow: Customer signup and checkout; docs/decisions/0017).
 * The phone's own camera opens the claim link; this page registers the first scan, keeps the
 * private pending claim on this phone while the shopper signs in or signs up, and completes the
 * claim with the same account as the app. Everything is decided by the API; the page only shows
 * its committed answers. No analytics or third-party script runs here, and the page sends no
 * Referer (see the route's metadata).
 *
 * What it shows belongs to one account, or to nobody yet: `ClaimFlow` starts again for another one
 * (`useAccount`; owner decision 45, P04-13). The scanned purchase itself stays in this browser.
 *
 * Using a purchase code is final: it can be scanned once. So while a stored purchase has a claim whose
 * outcome is unknown, a new code waits in memory only, unused, until the shopper chooses
 * (`ReplaceWarning`; owner decision 47, P04-21).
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
type ApiFailure = {
  code?: string;
  status?: number;
  retryAfterSeconds?: number;
  details?: Record<string, unknown>;
};

type Step =
  | { kind: 'loading' }
  | { kind: 'empty' }
  /** `again`: the code may be tried again. `kept`: an unfinished purchase is still stored. */
  | { kind: 'failed'; code: string; again: boolean; kept: boolean }
  /** `held`: the unfinished purchase the shopper is asked about; null once it is no longer waiting. */
  | { kind: 'replace'; held: PendingClaim | null; changed: boolean }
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
  if (!response.ok) throw { ...(payload as ApiFailure), status: response.status };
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
  const view = useAccount(API);
  const { client, account } = view;
  /** The purchase code opened by the camera, until it is used or given up. Only ever in memory. */
  const incoming = useRef<string | null>(null);
  const [addressRead, setAddressRead] = useState(false);

  // The fragment is read once and removed at once.
  useEffect(() => {
    incoming.current ??= qrTokenFromHash(window.location.hash);
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    setAddressRead(true);
  }, []);

  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  return (
    <div className="signin" dir={direction(locale)}>
      <header className="signin-header">
        <BrandLogo lockup="compact" treatment="primary" alt={t(locale, 'brand.name')} />
        <a className="language" href={`/${other}/claim/`} hrefLang={other} lang={other}>
          {other === 'ar' ? 'العربية' : 'English'}
        </a>
      </header>
      <main className="panel stack" aria-live="polite">
        {client && account !== undefined && addressRead ? (
          <AccountGate locale={locale} view={view}>
            <div className="stack">
              <ClaimFlow
                key={account?.id ?? 'guest'}
                locale={locale}
                client={client}
                account={account}
                incoming={incoming}
              />
            </div>
          </AccountGate>
        ) : (
          <>
            <h1>{t(locale, 'claim.title')}</h1>
            {view.presence === 'unconfirmed' ? (
              <AccountUnconfirmed locale={locale} view={view} />
            ) : (
              <p>{t(locale, 'claim.loading')}</p>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function ClaimFlow({
  locale,
  client,
  account,
  incoming,
}: {
  locale: Locale;
  client: SessionClient;
  account: Account | null;
  incoming: RefObject<string | null>;
}) {
  const text = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params),
    [locale],
  );
  const accountId = account?.id ?? null;
  const [step, setStep] = useState<Step>({ kind: 'loading' });
  /** The claim this browser holds, with the one that was sent and has no definite answer yet. */
  const [pending, setPending] = useState<PendingClaim | null>(null);
  const [choice, setChoice] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  /** Set at once, unlike state: a double click sends one request. */
  const claiming = useRef(false);
  /** The same for a purchase code, which can be used only once. */
  const opening = useRef(false);
  /** The unfinished purchase the shopper agreed to replace. */
  const agreed = useRef<PendingClaim | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phoneStep, setPhoneStep] = useState<'none' | 'number' | 'code'>('none');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);

  /** Every signed-in call is this account's: under any other it is not sent, or the API refuses it. */
  const call = useCallback(
    <T,>(method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
      client.request<T>(method, path, body, headers, accountId ? { account: accountId } : {}),
    [client, accountId],
  );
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

  const showPurchase = useCallback(
    async (transactionId: string) => {
      const purchase = await call<{
        receipt: Receipt;
        settlement: Settlement;
        credits: { programId: string; status: string; balance: number | null; rewardId: string | null }[];
      }>('GET', `/v1/me/purchases/${transactionId}`);
      if (!isClaimReceipt(purchase.receipt)) throw {};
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
    },
    [call],
  );

  /**
   * Use the new purchase code, or reopen the stored claim. A code is not used while the shopper has not
   * agreed to replace the unfinished purchase stored now: another tab may have changed it since.
   */
  const start = useCallback(async () => {
    if (opening.current) return;
    opening.current = true;
    const qrToken = incoming.current;
    const store = browserClaimStore();
    try {
      const stored = await store.open();
      setPending(stored);
      if (qrToken && mustWarn(stored, agreed.current)) {
        setStep({ kind: 'replace', held: stored, changed: agreed.current !== null });
        return;
      }
      setStep({ kind: 'loading' });
      /** Its own completed claim shows its receipt, which settles an unknown outcome; else the purchase. */
      const show = async (held: PendingClaim, view: PendingView) => {
        if (view.status === 'completed' && accountId && !heldByOther(held, accountId)) {
          await showPurchase(view.transactionId);
          if (held.unresolved) await store.release(held);
        } else setStep({ kind: 'pending', view });
      };
      try {
        if (qrToken) {
          const scannedAt = Date.now();
          const scanned = await publicPost<{ pendingToken: string; claim: PendingView }>('/v1/claims/scan', {
            qrToken,
            ...(stored ? { pendingToken: stored.pendingToken } : {}),
          });
          // Only a complete answer replaces anything.
          if (!isScanAnswer(scanned)) throw {};
          const held = await store.remember(stored, {
            pendingToken: scanned.pendingToken,
            expiresAt: scanned.claim.expiresAt,
            scannedAt,
          });
          // Used: from now on this purchase is the stored one.
          incoming.current = null;
          setPending(held);
          await show(held, scanned.claim);
          return;
        }
        if (stored) {
          const read = await publicPost<{ claim: PendingView }>('/v1/claims/pending', {
            pendingToken: stored.pendingToken,
          });
          await show(stored, read.claim);
          return;
        }
        setStep({ kind: 'empty' });
      } catch (failure) {
        const codeValue = (failure as ApiFailure).code ?? 'generic';
        // A camera re-read of one's own claimed purchase shows its receipt.
        if (codeValue === 'already_processed' && qrToken && accountId) {
          try {
            const found = await call<{ receipt: Receipt; settlement: Settlement }>(
              'POST',
              '/v1/claims/lookup',
              { qrToken },
            );
            if (!isClaimReceipt(found.receipt)) throw {};
            setStep({ kind: 'done', receipt: found.receipt, settlement: found.settlement });
            return;
          } catch {
            // Someone else's purchase: the same answer as for anyone.
          }
        }
        if (TERMINAL_CODES.has(codeValue) && !qrToken && stored) await store.clear(stored);
        setStep({
          kind: 'failed',
          code: codeValue,
          // Never by itself: a lost answer may mean that the code was used.
          again: incoming.current !== null && operationOutcome(failure) !== 'refused',
          kept: qrToken !== null && stored?.unresolved !== undefined,
        });
      }
    } finally {
      opening.current = false;
    }
  }, [accountId, call, incoming, showPurchase]);

  useEffect(() => void start(), [start]);

  /** Leave the new code unused, and show the stored purchase exactly as it was. */
  async function returnToPrevious() {
    if (opening.current) return;
    opening.current = true;
    const stored = await browserClaimStore().open();
    opening.current = false;
    if (!stored) {
      setStep({ kind: 'replace', held: null, changed: false });
      return;
    }
    incoming.current = null;
    await start();
  }

  function continueWithNew(held: PendingClaim | null) {
    agreed.current = held;
    void start();
  }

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

  /** Claim with this choice, or send the unresolved claim again exactly as it was. */
  async function claim() {
    if (!accountId || !pending || claiming.current) return;
    claiming.current = true;
    setBusy(true);
    setError(null);
    const store = browserClaimStore();
    const wasUnknown = pending.unresolved !== undefined;
    let sent: PendingClaim = pending;
    try {
      const { claim: current, operation } = await store.begin(pending, accountId, choice, newWebKey);
      if (!operation) {
        // Another tab, or another account, sent a claim meanwhile: show that one, send nothing.
        setPending(current);
        return;
      }
      sent = current;
      const { key, programIds } = operation;
      const result = await call<{ receipt: Receipt }>(
        'POST',
        '/v1/claims',
        { pendingToken: current.pendingToken, ...(programIds ? { programIds } : {}) },
        { 'idempotency-key': key },
      );
      // Only a complete receipt proves the claim: until then everything needed to repeat it is kept.
      if (!isClaimReceipt(result.receipt)) throw {};
      await store.clear(sent);
      setPending(null);
      await showPurchase(result.receipt.transactionId).catch(() =>
        setStep({
          kind: 'done',
          receipt: result.receipt,
          settlement: result.receipt.kind === 'promotional' ? 'awaiting_payment' : 'complete',
        }),
      );
    } catch (failure) {
      const outcome = operationOutcome(failure);
      const codeValue = (failure as ApiFailure).code;
      if (outcome === 'unknown') {
        // Says so by itself, with the only step left.
        setPending(sent);
        return;
      }
      // A retry stopped before it was judged says nothing about the first attempt.
      if (outcome === 'refused' || !wasUnknown) setPending(await store.release(sent));
      if (codeValue === 'phone_verification_required') setPhoneStep('number');
      if (codeValue && TERMINAL_CODES.has(codeValue)) await store.clear(sent);
      setError(describe(failure));
    } finally {
      claiming.current = false;
      setBusy(false);
    }
  }

  async function startPhone(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const started = await call<{ challengeId: string }>('POST', '/v1/me/phone/challenges', {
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
    if (!challengeId || busy) return;
    setBusy(true);
    setError(null);
    try {
      await call('POST', `/v1/me/phone/challenges/${challengeId}/verify`, {
        code: toAsciiDigits(code),
      });
      setPhoneStep('none');
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  const signInHref = `/${locale}/sign-in/?next=${encodeURIComponent(`/${locale}/claim/`)}`;
  const unresolved = pending?.unresolved ?? null;
  const otherAccount = heldByOther(pending, accountId);

  if (step.kind === 'replace')
    return (
      <ReplaceWarning
        text={text}
        kind={step.held ? (heldByOther(step.held, accountId) ? 'otherAccount' : 'own') : 'finished'}
        changed={step.changed}
        onReturn={() => void returnToPrevious()}
        onContinue={() => continueWithNew(step.held)}
      />
    );

  return (
    <>
      <h1>{step.kind === 'done' ? text('claim.done.title') : text('claim.title')}</h1>
      {account && (
        <p className="muted small">{text('claim.signedInAs', { name: account.displayName ?? '' })}</p>
      )}
      {step.kind === 'loading' && <p>{text('claim.loading')}</p>}
      {step.kind === 'empty' && <p className="alert alert-info">{errorMessage(locale, 'claim_not_found')}</p>}
      {step.kind === 'failed' && (
        <>
          <p className="alert alert-error" role="alert">
            {errorMessage(locale, step.code)}
          </p>
          {step.kept && (
            <>
              <p>{text('claim.replace.kept')}</p>
              <button type="button" className="button button-primary" onClick={() => void returnToPrevious()}>
                {text('claim.replace.return')}
              </button>
            </>
          )}
          {step.again && (
            <button type="button" className="button button-secondary" onClick={() => void start()}>
              {text('common.retry')}
            </button>
          )}
        </>
      )}
      {step.kind === 'pending' && (
        <PendingPanel
          view={step.view}
          locale={locale}
          text={text}
          money={money}
          time={time}
          // What another account chose is its own (P04-17): only that a claim exists is said.
          choice={otherAccount ? null : unresolved ? unresolved.programIds : choice}
          locked={busy || unresolved !== null}
          onChoose={setChoice}
        />
      )}
      {step.kind === 'pending' && step.view.status !== 'expired' && otherAccount && (
        <>
          <p className="alert alert-warning" role="alert">
            {text('claim.otherAccount')}
          </p>
          <a className="button button-primary" href={signInHref}>
            {text('claim.signIn')}
          </a>
        </>
      )}
      {step.kind === 'pending' && step.view.status === 'open' && !otherAccount && (
        <>
          {unresolved && !busy && (
            <p className="alert alert-warning" role="alert">
              {text('claim.unknown')}
            </p>
          )}
          {error && (
            <p className="alert alert-error" role="alert">
              {error}
            </p>
          )}
          {account ? (
            phoneStep === 'none' ? (
              <button
                type="button"
                className="button button-primary"
                disabled={busy || (!unresolved && step.view.selection.options.length > 1 && !choice)}
                onClick={() => void claim()}
              >
                {text(unresolved ? 'common.retry' : 'claim.confirm')}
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
    </>
  );
}

function PendingPanel({
  view,
  text,
  money,
  time,
  choice,
  locked,
  onChoose,
}: {
  view: PendingView;
  locale: Locale;
  text: (key: MessageKey, params?: Record<string, string | number>) => string;
  money: (minor: number, currency: SpendCurrency) => string;
  time: (iso: string) => string;
  choice: string[] | null;
  /** While a claim is being sent, or its outcome is unknown, its choice cannot change. */
  locked: boolean;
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
                <input
                  type="radio"
                  name="choice"
                  checked={selected}
                  disabled={locked}
                  onChange={() => onChoose(ids)}
                />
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
