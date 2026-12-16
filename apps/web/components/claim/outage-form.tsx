'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { direction, errorMessage, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { normalizeReceiptReference, normalizeTillId } from '@tornaki/domain/checkout';
import { BrandLogo } from '../ui/brand';
import { browserSessionClient, type SessionClient } from '../../lib/session-client';
import { newWebKey } from '../../lib/claim-model';

/**
 * Outage receipt claim (business flow: Platform outage at the till; owner decision 41, D3 and D4).
 * A signed-in shopper sends the shop, purchase time, receipt reference, optional till and proof of
 * purchase. The proof goes only to the API, which stores it privately; the shop manager reviews it.
 * One operation key per submission, kept until the API answers, so a retry never submits twice.
 */
type Shop = { id: string; name: string; brand: string };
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
  const text = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params),
    [locale],
  );
  const clientRef = useRef<SessionClient | null>(null);
  const keyRef = useRef<string | null>(null);
  const [session, setSession] = useState<'loading' | 'out' | 'in'>('loading');
  const [shops, setShops] = useState<Shop[]>([]);
  const [mine, setMine] = useState<OutageClaim[]>([]);
  const [shopId, setShopId] = useState('');
  const [purchasedAt, setPurchasedAt] = useState('');
  const [receipt, setReceipt] = useState('');
  const [till, setTill] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const load = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    const [list, claims] = await Promise.all([
      client.request<{ shops: Shop[] }>('GET', '/v1/outage-claims/shops'),
      client.request<{ claims: OutageClaim[] }>('GET', '/v1/me/outage-claims'),
    ]);
    setShops(list.shops);
    setMine(claims.claims);
  }, []);

  useEffect(() => {
    const client = browserSessionClient(API);
    clientRef.current = client;
    void client
      .restore()
      .then(async (state) => {
        setSession(state ? 'in' : 'out');
        if (state) await load();
      })
      .catch(() => setSession('out'));
  }, [load]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const client = clientRef.current;
    if (!client || busy) return;
    setError(null);
    const reference = normalizeReceiptReference(receipt);
    const tillValue = till.trim() === '' ? null : normalizeTillId(till);
    if (!reference.ok || (tillValue && !tillValue.ok)) {
      setError(text('checkout.invalid.receipt'));
      return;
    }
    if (
      !shopId ||
      !purchasedAt ||
      !file ||
      !PROOF_TYPES.includes(file.type as (typeof PROOF_TYPES)[number])
    ) {
      setError(errorMessage(locale, file ? 'evidence_type_unsupported' : 'inputs_required'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError(errorMessage(locale, 'evidence_too_large'));
      return;
    }
    setBusy(true);
    keyRef.current ??= newWebKey();
    try {
      await client.request(
        'POST',
        '/v1/outage-claims',
        {
          shopId,
          purchasedAt: new Date(purchasedAt).toISOString(),
          receiptReference: reference.value,
          ...(tillValue && tillValue.ok ? { tillId: tillValue.value } : {}),
          evidence: { contentType: file.type, dataBase64: await toBase64(file) },
        },
        { 'idempotency-key': keyRef.current },
      );
      keyRef.current = null;
      setSent(true);
      await load();
    } catch (failure) {
      // Only a definite refusal starts a new operation; a network failure keeps the key for the retry.
      if ((failure as { code?: string }).code !== 'network') keyRef.current = null;
      setError(errorMessage(locale, (failure as { code?: string }).code));
    } finally {
      setBusy(false);
    }
  }

  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  return (
    <div className="signin" dir={direction(locale)}>
      <header className="signin-header">
        <BrandLogo lockup="compact" treatment="primary" alt={text('brand.name')} />
        <a className="language" href={`/${other}/outage/`} hrefLang={other} lang={other}>
          {other === 'ar' ? 'العربية' : 'English'}
        </a>
      </header>
      <main className="panel stack">
        <h1>{text('outage.title')}</h1>
        <p className="muted">{text('outage.intro')}</p>
        {session === 'out' && (
          <a
            className="button button-primary"
            href={`/${locale}/sign-in/?next=${encodeURIComponent(`/${locale}/outage/`)}`}
          >
            {text('nav.signIn')}
          </a>
        )}
        {session === 'in' && (
          <form className="stack" onSubmit={(event) => void submit(event)}>
            <label className="field">
              <span>{text('outage.shop')}</span>
              <select value={shopId} onChange={(event) => setShopId(event.target.value)} required>
                <option value="" />
                {shops.map((shop) => (
                  <option key={shop.id} value={shop.id}>
                    {shop.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{text('outage.purchasedAt')}</span>
              <input
                type="datetime-local"
                step={1}
                dir="ltr"
                value={purchasedAt}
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
                onChange={(event) => setTill(event.target.value)}
              />
            </label>
            <label className="field">
              <span>{text('outage.proof')}</span>
              <input
                type="file"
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
            {sent && !error && <p className="alert alert-success">{text('outage.sent')}</p>}
            <button type="submit" className="button button-primary" disabled={busy}>
              {text('outage.submit')}
            </button>
          </form>
        )}
        {mine.length > 0 && (
          <section className="stack">
            <h2>{text('outage.mine')}</h2>
            <ul className="stack">
              {mine.map((claim) => (
                <li key={claim.id}>
                  <bdi dir="ltr" className="ltr">
                    {claim.receiptReference}
                  </bdi>{' '}
                  · {text(`outage.status.${claim.status}` as MessageKey)}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
