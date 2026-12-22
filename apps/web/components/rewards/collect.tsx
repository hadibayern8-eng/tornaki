'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { direction, errorMessage, isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { BrandLogo } from '../ui/brand';
import type { SessionClient } from '../../lib/session-client';
import { isCollectedAnswer, isCollectionPreview } from '@tornaki/domain/rewards';
import { PendingOperation, checked, operationOutcome } from '../../lib/pending-operation';
import { useAccount, type Account } from '../../lib/use-account';
import { AccountGate, AccountUnconfirmed } from '../session/account-gate';
import { newWebKey } from '../../lib/claim-model';

const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';
const TOKEN_SHAPE = /^tc_[A-Za-z0-9_-]{43}$/;
/**
 * Session storage slot for a scanned collection link while the customer signs in (it lives at most the
 * QR's five minutes). It holds a single-use, short-lived bearer token and is removed once used.
 */
const COLLECTION_SLOT = 'tornaki.collect.pending.v1';
const SLOT_MS = 10 * 60_000;

interface Preview {
  state: 'ready' | 'expired' | 'already_collected' | 'unavailable' | 'confirmed';
  /** The reward this link collects: only its confirmation completes the page (P05-20 C). */
  rewardId: string;
  reward: { programName: string; description: string };
  shop: { name: string };
  expiresAt: string;
  serverTime: string;
}

interface Confirmed {
  state: 'confirmed';
  reward: { programName: string; description: string };
  shop: { name: string };
  collectedAt: string | null;
}

type Step =
  | { kind: 'loading' }
  | { kind: 'preview'; preview: Preview; skewMs: number }
  | { kind: 'done'; confirmed: Confirmed }
  | { kind: 'failed'; code: string };

function readSlot(): string | null {
  try {
    const raw = window.sessionStorage.getItem(COLLECTION_SLOT);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { token?: string; savedAt?: number };
    if (!saved.token || !TOKEN_SHAPE.test(saved.token) || Date.now() - (saved.savedAt ?? 0) > SLOT_MS) {
      window.sessionStorage.removeItem(COLLECTION_SLOT);
      return null;
    }
    return saved.token;
  } catch {
    return null;
  }
}

function clearSlot() {
  try {
    window.sessionStorage.removeItem(COLLECTION_SLOT);
  } catch {
    // Storage unavailable: nothing was kept.
  }
}

/**
 * The customer's collection confirmation (owner decision 51, D7 steps 6 and 7; D14). The phone's own
 * camera opens the collection link; this page reads the token from the fragment once, removes it from
 * the address bar, keeps it only while the customer signs in, and confirms receipt for the signed-in
 * account. Only the reward's own customer is shown anything. A confirmation whose answer was lost is sent
 * again only as itself, so nothing is recorded twice.
 */
export function CollectPage({ locale }: { locale: Locale }) {
  const view = useAccount(API);
  const { client, account } = view;
  const [token, setToken] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const match = /(?:^#|&)t=([^&]+)/.exec(window.location.hash);
    const fromHash = match?.[1] && TOKEN_SHAPE.test(match[1]) ? match[1] : null;
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    if (fromHash) {
      try {
        window.sessionStorage.setItem(
          COLLECTION_SLOT,
          JSON.stringify({ token: fromHash, savedAt: Date.now() }),
        );
      } catch {
        // Without storage the page still works if the customer is already signed in.
      }
    }
    setToken(fromHash ?? readSlot());
  }, []);

  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  return (
    <div className="signin" dir={direction(locale)}>
      <header className="signin-header">
        <BrandLogo lockup="compact" treatment="primary" alt={t(locale, 'brand.name')} />
        <a className="language" href={`/${other}/collect/`} hrefLang={other} lang={other}>
          {other === 'ar' ? 'العربية' : 'English'}
        </a>
      </header>
      <main className="panel stack" aria-live="polite">
        <h1>{t(locale, 'collect.title')}</h1>
        {token === undefined || account === undefined || !client ? (
          view.presence === 'unconfirmed' ? (
            <AccountUnconfirmed locale={locale} view={view} />
          ) : (
            <p>{t(locale, 'collect.loading')}</p>
          )
        ) : token === null ? (
          <p>{t(locale, 'collect.noCode')}</p>
        ) : account === null ? (
          <>
            <p>{t(locale, 'collect.signIn')}</p>
            <a
              className="button button-primary"
              href={`/${locale}/sign-in/?next=${encodeURIComponent(`/${locale}/collect/`)}`}
            >
              {t(locale, 'nav.signIn')}
            </a>
          </>
        ) : (
          <AccountGate locale={locale} view={view}>
            <ConfirmFlow key={account.id} locale={locale} client={client} account={account} token={token} />
          </AccountGate>
        )}
      </main>
    </div>
  );
}

function ConfirmFlow({
  locale,
  client,
  account,
  token,
}: {
  locale: Locale;
  client: SessionClient;
  account: Account;
  token: string;
}) {
  const text = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params),
    [locale],
  );
  const [step, setStep] = useState<Step>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [, tick] = useState(0);
  /**
   * The confirmation of this link, for the reward its preview named (owner decision 54, P05-20 C). While
   * its outcome is unknown, the same token is sent again under the same key; only that reward's
   * confirmation ends it.
   */
  const operation = useRef(new PendingOperation<{ token: string; rewardId: string }>(newWebKey));
  /** Every call is this account's: under any other the session client refuses to send it. */
  const call = useCallback(
    <T,>(method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
      client.request<T>(method, path, body, headers, { account: account.id }),
    [client, account.id],
  );

  useEffect(() => {
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    call<unknown>('POST', '/v1/collections/preview', { token }).then(
      (value) => {
        if (!active) return;
        // A preview that does not name its reward cannot be confirmed: nothing to check an answer against.
        if (!isCollectionPreview(value)) {
          setStep({ kind: 'failed', code: 'generic' });
          return;
        }
        const preview = value as Preview;
        if (preview.state === 'confirmed') clearSlot();
        setStep({ kind: 'preview', preview, skewMs: Date.now() - new Date(preview.serverTime).getTime() });
      },
      (failure: { code?: string }) => {
        if (!active) return;
        if (failure?.code === 'collection_code_invalid') clearSlot();
        setStep({ kind: 'failed', code: failure?.code ?? 'generic' });
      },
    );
    return () => {
      active = false;
    };
  }, [call, token]);

  const confirm = async () => {
    if (busy || step.kind !== 'preview') return;
    const prepared = operation.current.prepare({ token, rewardId: step.preview.rewardId });
    const expected = prepared.request.rewardId;
    setBusy(true);
    setError(null);
    try {
      // Only a confirmation the customer can read ends the operation (owner decision 53, P05-16).
      const confirmed = checked<Confirmed>(
        await call<unknown>(
          'POST',
          '/v1/collections/confirm',
          { token: prepared.request.token },
          { 'idempotency-key': prepared.key },
        ),
        (value) => isCollectedAnswer(value, expected),
      );
      operation.current.close();
      clearSlot();
      setUncertain(false);
      setStep({ kind: 'done', confirmed });
    } catch (failure) {
      const outcome = operationOutcome(failure);
      operation.current.failed(outcome);
      setUncertain(outcome === 'unknown');
      setError(
        outcome === 'unknown'
          ? text('collect.uncertain')
          : errorMessage(locale, (failure as { code?: string }).code),
      );
    } finally {
      setBusy(false);
    }
  };

  const ltr = (value: string) => (locale === 'ar' ? isolateLtr(value) : value);
  if (step.kind === 'loading') return <p>{text('collect.loading')}</p>;
  if (step.kind === 'failed')
    return (
      <p className="alert alert-error" role="alert">
        {step.code === 'collection_code_invalid' ? text('collect.invalid') : errorMessage(locale, step.code)}
      </p>
    );
  if (step.kind === 'done') {
    const when = step.confirmed.collectedAt
      ? new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(step.confirmed.collectedAt))
      : '';
    return (
      <>
        <p className="alert alert-success" role="status">
          {text('collect.done')}
        </p>
        <p>{text('collect.doneAt', { shop: step.confirmed.shop.name, date: when })}</p>
      </>
    );
  }
  const { preview } = step;
  const seconds = Math.max(
    0,
    Math.ceil((new Date(preview.expiresAt).getTime() + step.skewMs - Date.now()) / 1000),
  );
  const expired = preview.state === 'expired' || (preview.state === 'ready' && seconds === 0 && !uncertain);
  return (
    <>
      <p>{text('collect.ready', { reward: preview.reward.description, shop: preview.shop.name })}</p>
      <p className="small muted">{preview.reward.programName}</p>
      {preview.state === 'confirmed' && <p className="alert alert-success">{text('collect.done')}</p>}
      {preview.state === 'already_collected' && <p className="alert alert-info">{text('collect.already')}</p>}
      {preview.state === 'unavailable' && (
        <p className="alert alert-warning">{text('collect.unavailable')}</p>
      )}
      {expired && <p className="alert alert-warning">{text('collect.expired')}</p>}
      {preview.state === 'ready' && !expired && (
        <p className="small">
          {text('collect.validFor', {
            time: ltr(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`),
          })}
        </p>
      )}
      {error && (
        <p className="alert alert-error" role="alert">
          {error}
        </p>
      )}
      {preview.state === 'ready' && (!expired || uncertain) && (
        <button
          type="button"
          className="button button-primary"
          disabled={busy}
          onClick={() => void confirm()}
        >
          {uncertain ? text('common.retry') : text('collect.confirm')}
        </button>
      )}
    </>
  );
}
