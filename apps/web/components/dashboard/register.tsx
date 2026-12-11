'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useDashboard } from './context';
import { ErrorNote, useAction } from './shell';

const COUNTRIES = ['LB', 'AE', 'SA', 'FR', 'GB', 'US'];

/**
 * Retailer registration. Market eligibility is shown before any document request (business flow,
 * Launch scope): signup is open worldwide, while billing and shop activation depend on the country.
 */
export function Register() {
  const { text, call, locale } = useDashboard();
  const [form, setForm] = useState({
    legalName: '',
    tradeName: '',
    countryCode: 'LB',
    billingEmail: '',
    whatsappBillingOptIn: false,
    taxRegistered: false,
  });
  const [eligible, setEligible] = useState<boolean | null>(null);
  const action = useAction();
  const names = new Intl.DisplayNames([locale], { type: 'region' });

  useEffect(() => {
    void call<{ activationSupported: boolean }>('GET', `/v1/markets/${form.countryCode}`).then(
      (market) => setEligible(market.activationSupported),
      () => setEligible(null),
    );
  }, [call, form.countryCode]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void action.run(async () => {
      const result = await call<{ retailerId: string }>('POST', '/v1/retailers', {
        ...form,
        tradeName: form.tradeName || undefined,
      });
      const next = new URLSearchParams(window.location.search);
      next.set('retailer', result.retailerId);
      window.location.assign(`/${locale}/dashboard/subscription/?${next.toString()}`);
    });
  };

  return (
    <form className="card" onSubmit={submit} style={{ maxInlineSize: '36rem' }}>
      <h1>{text('register.title')}</h1>
      <p className="muted">{text('register.subtitle')}</p>
      <div className="field">
        <label htmlFor="legal">{text('register.legalName')}</label>
        <input
          id="legal"
          type="text"
          required
          value={form.legalName}
          onChange={(event) => setForm({ ...form, legalName: event.target.value })}
        />
      </div>
      <div className="field">
        <label htmlFor="trade">{text('register.tradeName')}</label>
        <input
          id="trade"
          type="text"
          value={form.tradeName}
          onChange={(event) => setForm({ ...form, tradeName: event.target.value })}
        />
      </div>
      <div className="field">
        <label htmlFor="country">{text('register.country')}</label>
        <select
          id="country"
          value={form.countryCode}
          onChange={(event) => setForm({ ...form, countryCode: event.target.value })}
        >
          {COUNTRIES.map((code) => (
            <option key={code} value={code}>
              {names.of(code)}
            </option>
          ))}
        </select>
      </div>
      {eligible !== null && (
        <p className={`alert ${eligible ? 'alert-success' : 'alert-info'}`}>
          {text(eligible ? 'register.eligible' : 'register.notEligible')}
        </p>
      )}
      <div className="field">
        <label htmlFor="email">{text('register.billingEmail')}</label>
        <input
          id="email"
          type="email"
          dir="ltr"
          required
          value={form.billingEmail}
          onChange={(event) => setForm({ ...form, billingEmail: event.target.value })}
        />
      </div>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={form.whatsappBillingOptIn}
          onChange={(event) => setForm({ ...form, whatsappBillingOptIn: event.target.checked })}
        />
        <span>{text('register.whatsapp')}</span>
      </label>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={form.taxRegistered}
          onChange={(event) => setForm({ ...form, taxRegistered: event.target.checked })}
        />
        <span>{text('register.tax')}</span>
      </label>
      <ErrorNote error={action.error} />
      <button type="submit" className="button button-primary" disabled={action.busy}>
        {text('register.submit')}
      </button>
    </form>
  );
}

/** Accept a staff invitation. The token arrives in the URL fragment and is sent once, in the body. */
export function AcceptInvitation() {
  const { text, call } = useDashboard();
  const [token, setToken] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const action = useAction();
  useEffect(() => setToken(window.location.hash.slice(1) || null), []);
  if (!token) return <p className="alert alert-error">{text('invite.missing')}</p>;
  return (
    <div className="card" style={{ maxInlineSize: '32rem' }}>
      <h1>{text('invite.title')}</h1>
      <ErrorNote error={action.error} />
      {done ? (
        <p className="alert alert-success" role="status">
          {done}
        </p>
      ) : (
        <button
          type="button"
          className="button button-primary"
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              const result = await call<{ role: 'manager' | 'cashier' }>('POST', '/v1/invitations/accept', {
                token,
              });
              history.replaceState(null, '', window.location.pathname);
              setDone(text('invite.accepted', { role: text(`staff.role.${result.role}`) }));
            })
          }
        >
          {text('invite.accept')}
        </button>
      )}
    </div>
  );
}
