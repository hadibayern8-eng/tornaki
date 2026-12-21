'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { direction, errorMessage, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { normalizeReceiptReference, normalizeTillId } from '@tornaki/domain/checkout';
import { BrandLogo } from '../ui/brand';
import type { ApiFailure, SessionClient } from '../../lib/session-client';
import { newWebKey } from '../../lib/claim-model';
import { isRecorded, type OutageRequest } from '../../lib/outage-submission';
import { operationOutcome, PendingOperation } from '../../lib/pending-operation';
import { useAccount } from '../../lib/use-account';
import { Ltr } from '../ui/ltr';
import { AccountGate, AccountUnconfirmed } from '../session/account-gate';
import { OutageShops, type OutageShop } from './outage-shops';

/**
 * Outage receipt claim (business flow: Platform outage at the till; owner decision 41, D3 and D4).
 * A signed-in shopper sends the shop, purchase time, receipt reference, optional till and proof of
 * purchase. The proof goes only to the API, which stores it privately; the shop manager reviews it.
 * While it is unknown whether a claim arrived, the form is locked and only that claim can be sent again
 * (`PendingOperation`). A reload loses that state: the shopper's own claims, listed below the form, then
 * show whether it arrived, and the API refuses the same receipt twice.
 *
 * Everything private (details, proof, unresolved claim, claim history) lives in `OutageClaimForm`, one
 * per account: see `useAccount` (owner decision 45, P04-13).
 */
type OutageClaim = {
  id: string;
  status: 'pending' | 'approved' | 'rejected' | 'needs_support';
  receiptReference: string;
  submittedAt: string;
};

const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';
const PROOF_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function OutageForm({ locale }: { locale: Locale }) {
  const view = useAccount(API);
  const { client, account } = view;
  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  return (
    <div className="signin" dir={direction(locale)}>
      <header className="signin-header">
        <BrandLogo lockup="compact" treatment="primary" alt={t(locale, 'brand.name')} />
        <a className="language" href={`/${other}/outage/`} hrefLang={other} lang={other}>
          {other === 'ar' ? 'العربية' : 'English'}
        </a>
      </header>
      <main className="panel stack">
        <h1>{t(locale, 'outage.title')}</h1>
        <p className="muted">{t(locale, 'outage.intro')}</p>
        {account === undefined && <AccountUnconfirmed locale={locale} view={view} />}
        {account === null && (
          <a
            className="button button-primary"
            href={`/${locale}/sign-in/?next=${encodeURIComponent(`/${locale}/outage/`)}`}
          >
            {t(locale, 'nav.signIn')}
          </a>
        )}
        {client && account && (
          <AccountGate locale={locale} view={view}>
            <div className="stack">
              <OutageClaimForm key={account.id} locale={locale} client={client} accountId={account.id} />
            </div>
          </AccountGate>
        )}
      </main>
    </div>
  );
}

function OutageClaimForm({
  locale,
  client,
  accountId,
}: {
  locale: Locale;
  client: SessionClient;
  accountId: string;
}) {
  const text = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params),
    [locale],
  );
  /** Every call is this account's: under any other it is not sent, or the API refuses it. */
  const call = useCallback(
    <T,>(method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
      client.request<T>(method, path, body, headers, { account: accountId }),
    [client, accountId],
  );
  const submission = useRef(new PendingOperation<OutageRequest>(newWebKey));
  /** Set at once, unlike state: a double click sends one request. */
  const sending = useRef(false);
  const [mine, setMine] = useState<OutageClaim[]>([]);
  const [shop, setShop] = useState<OutageShop | null>(null);
  const [purchasedAt, setPurchasedAt] = useState('');
  const [receipt, setReceipt] = useState('');
  const [till, setTill] = useState('');
  const [file, setFile] = useState<File | null>(null);
  /** A new value empties the file input, which only the browser can clear. */
  const [fileInput, setFileInput] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [unknown, setUnknown] = useState(false);

  /** The shopper's own claims. Losing this answer never changes what is known about a submission. */
  const loadMine = useCallback(async () => {
    const answer = await call<{ claims?: OutageClaim[] }>('GET', '/v1/me/outage-claims').catch(() => null);
    if (answer?.claims) setMine(answer.claims);
  }, [call]);
  const loadShops = useCallback(
    (query: string) =>
      call<{ shops: OutageShop[]; nextCursor: string | null }>('GET', `/v1/outage-claims/shops?${query}`),
    [call],
  );

  useEffect(() => {
    void loadMine();
  }, [loadMine]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const request = submission.current.unresolved ?? (await typedRequest());
      if (request) await send(request);
    } catch {
      // The proof could not be read from the device: nothing was sent.
      setError(errorMessage(locale, undefined));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  /** The request the form describes, or null after saying what is missing. */
  async function typedRequest(): Promise<OutageRequest | null> {
    const reference = normalizeReceiptReference(receipt);
    const tillValue = till.trim() === '' ? null : normalizeTillId(till);
    if (!reference.ok || (tillValue && !tillValue.ok)) {
      setError(text('checkout.invalid.receipt'));
      return null;
    }
    if (!shop) {
      setError(text('outage.shop.needed'));
      return null;
    }
    if (!purchasedAt || !file) {
      setError(text('outage.fieldsNeeded'));
      return null;
    }
    if (!PROOF_TYPES.includes(file.type as (typeof PROOF_TYPES)[number])) {
      setError(errorMessage(locale, 'evidence_type_unsupported'));
      return null;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError(errorMessage(locale, 'evidence_too_large'));
      return null;
    }
    return {
      shopId: shop.id,
      purchasedAt: new Date(purchasedAt).toISOString(),
      receiptReference: reference.value,
      ...(tillValue && tillValue.ok ? { tillId: tillValue.value } : {}),
      evidence: { contentType: file.type, dataBase64: await toBase64(file) },
    };
  }

  async function send(typed: OutageRequest) {
    const { key, request } = submission.current.prepare(typed);
    try {
      const answer = await call('POST', '/v1/outage-claims', request, { 'idempotency-key': key });
      if (!isRecorded(answer)) throw {};
      submission.current.close();
      setNotice('outage.sent');
      setPurchasedAt('');
      setReceipt('');
      setTill('');
      setFile(null);
      setFileInput((count) => count + 1);
    } catch (failure) {
      const outcome = operationOutcome(failure);
      submission.current.failed(outcome);
      // Unknown says so by itself; otherwise the API's reason. A repeated receipt is listed below.
      if (outcome !== 'unknown')
        setError(
          errorMessage(locale, (failure as ApiFailure).code, {
            seconds: (failure as ApiFailure).retryAfterSeconds ?? 0,
          }),
        );
    }
    setUnknown(submission.current.unresolved !== null);
    void loadMine();
  }

  /** The shopper gives up the unresolved claim and starts another, after being told where to look. */
  function change() {
    submission.current.close();
    setUnknown(false);
    setError(null);
    setNotice('outage.unknown.changed');
    void loadMine();
  }

  /** Nothing can be edited while a claim is being sent or its outcome is unknown. */
  const locked = busy || unknown;
  return (
    <>
      <form className="stack" onSubmit={(event) => void submit(event)}>
        <OutageShops locale={locale} chosen={shop} onChoose={setShop} load={loadShops} disabled={locked} />
        <label className="field">
          <span>{text('outage.purchasedAt')}</span>
          <input
            type="datetime-local"
            step={1}
            dir="ltr"
            value={purchasedAt}
            disabled={locked}
            onChange={(event) => setPurchasedAt(event.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>{text('outage.receipt')}</span>
          <input
            dir="ltr"
            autoComplete="off"
            value={receipt}
            disabled={locked}
            onChange={(event) => setReceipt(event.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>{text('outage.till')}</span>
          <input
            dir="ltr"
            autoComplete="off"
            value={till}
            disabled={locked}
            onChange={(event) => setTill(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{text('outage.proof')}</span>
          <input
            key={fileInput}
            type="file"
            disabled={locked}
            accept="image/jpeg,image/png,application/pdf"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            required
          />
        </label>
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
        {unknown && !busy && (
          <p className="alert alert-warning" role="alert">
            {text('outage.unknown')}
          </p>
        )}
        {notice && !error && (
          <p className={`alert ${notice === 'outage.sent' ? 'alert-success' : 'alert-info'}`} role="status">
            {text(notice)}
          </p>
        )}
        <button type="submit" className="button button-primary" disabled={busy}>
          {text(unknown ? 'common.retry' : 'outage.submit')}
        </button>
        {unknown && (
          <button type="button" className="button button-secondary" disabled={busy} onClick={change}>
            {text('outage.unknown.change')}
          </button>
        )}
      </form>
      {mine.length > 0 && (
        <section className="stack">
          <h2>{text('outage.mine')}</h2>
          <ul className="stack">
            {mine.map((claim) => (
              <li key={claim.id}>
                <Ltr>{claim.receiptReference}</Ltr> · {text(`outage.status.${claim.status}` as MessageKey)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
