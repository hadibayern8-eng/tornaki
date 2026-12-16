'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CATALOGS,
  direction,
  errorMessage,
  t,
  toAsciiDigits,
  type Locale,
  type MessageKey,
} from '@tornaki/i18n';
import { BrandLogo } from '../../../components/ui/brand';
import { browserSessionClient, type SessionClient, type SessionState } from '../../../lib/session-client';

/**
 * A message with one left-to-right value (a phone number) in its own <bdi dir="ltr">, so
 * the value keeps its character order inside Arabic text.
 */
function WithLtr({ template, name, value }: { template: string; name: string; value: string }) {
  const [before = '', after = ''] = template.split(`{${name}}`);
  return (
    <>
      {before}
      <bdi dir="ltr" className="ltr-value">
        {value}
      </bdi>
      {after}
    </>
  );
}

/**
 * Sign-in screen for the web (retailer dashboard and web claim). The methods are the four of
 * the business flow: Google, Apple, Facebook and a mobile number verified by WhatsApp.
 * The API decides everything; this screen only shows its outcomes. The session lives in
 * HttpOnly cookies; the CSRF token is kept in memory only, and restored after a reload by
 * the session client (lib/session-client.ts), which also coordinates refreshes across tabs.
 */
type Method = 'google' | 'apple' | 'facebook';
type Persona = { id: string; displayName: string; method: string; hasAccount: boolean };
type Challenge = {
  challengeId: string;
  maskedPhone: string;
  resendAvailableAt: string;
  delivery: 'sent' | 'uncertain';
};
type AuthConfig = { authMode: 'fake' | 'cognito' | 'disabled'; methods: string[]; apiPhoneSignIn: boolean };
type ApiError = { code?: string; retryAfterSeconds?: number; attemptsRemaining?: number };

type Step =
  | { kind: 'loading' }
  | { kind: 'start' }
  | { kind: 'personas'; method: Method; personas: Persona[] }
  | { kind: 'code'; challenge: Challenge }
  | { kind: 'done'; name: string | null };

const SOCIAL: Method[] = ['google', 'apple', 'facebook'];

/** Where to go after signing in: a same-site path only, never another origin. */
function nextPath(): string | null {
  const next = new URLSearchParams(window.location.search).get('next');
  return next && /^\/(en|ar)\/[A-Za-z0-9/_-]*$/.test(next) ? next : null;
}
const EXAMPLE_PHONE = '+961 3 123 456';

export function SignIn({ locale, apiBase }: { locale: Locale; apiBase: string }) {
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'loading' });
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const session = useRef<SessionClient | null>(null);
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);

  const call = useCallback(
    // Unauthenticated calls (configuration and sign-in). Authenticated ones go through the session client.
    async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      let response: Response;
      try {
        response = await fetch(`${apiBase}${path}`, {
          method,
          credentials: 'include',
          headers: body === undefined ? {} : { 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch {
        throw { code: 'network' } satisfies ApiError;
      }
      const payload = response.status === 204 ? {} : await response.json().catch(() => ({}));
      if (!response.ok) throw payload as ApiError;
      return payload as T;
    },
    [apiBase],
  );

  const showError = (failure: unknown) => {
    const apiError = (failure ?? {}) as ApiError;
    setError(
      errorMessage(locale, apiError.code, {
        seconds: apiError.retryAfterSeconds ?? 60,
        attempts: apiError.attemptsRemaining ?? 0,
      }),
    );
  };

  useEffect(() => {
    const client = browserSessionClient(apiBase);
    // Another tab signing in or out moves this one along with it.
    const unsubscribe = client.subscribe((state: SessionState | null) => {
      setStep((current) => {
        if (!state) return current.kind === 'done' ? { kind: 'start' } : current;
        return current.kind === 'start' || current.kind === 'done'
          ? { kind: 'done', name: state.user.displayName }
          : current;
      });
    });
    session.current = client;
    let active = true;
    void (async () => {
      try {
        setConfig(await call<AuthConfig>('GET', '/v1/auth/config'));
      } catch (failure) {
        showError(failure);
      }
      // A reload keeps the HttpOnly cookies but loses the in-memory CSRF token: restore it.
      const restored = await client.restore().catch(() => null);
      if (!active) return;
      setStep(restored ? { kind: 'done', name: restored.user.displayName } : { kind: 'start' });
    })();
    return () => {
      active = false;
      unsubscribe();
    };
    // Runs once per page view; `call` is stable for a given API base.
  }, [apiBase, call]);

  useEffect(() => {
    if (step.kind !== 'code') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [step.kind]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      showError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function finishSignIn(issued: { csrfToken?: string; user: { displayName: string | null } }) {
    if (issued.csrfToken) session.current?.adopt({ csrf: issued.csrfToken, user: issued.user });
    setNotice(null);
    setCode('');
    setStep({ kind: 'done', name: issued.user.displayName });
    const next = nextPath();
    if (next) window.location.assign(next);
  }

  const chooseMethod = (method: Method) =>
    run(async () => {
      const { personas } = await call<{ personas: Persona[] }>('GET', '/v1/auth/fake/personas');
      setStep({
        kind: 'personas',
        method,
        personas: personas.filter((persona) => persona.method === method),
      });
    });

  const signInAs = (persona: Persona) =>
    run(async () => {
      const issued = await call<{ csrfToken?: string; user: { displayName: string | null } }>(
        'POST',
        '/v1/auth/sessions',
        {
          credential: `fake-${persona.id}`,
          client: 'web',
        },
      );
      await finishSignIn(issued);
    });

  const sendCode = (event?: FormEvent) => {
    event?.preventDefault();
    return run(async () => {
      const challenge = await call<Challenge>('POST', '/v1/auth/phone/challenges', {
        phone: toAsciiDigits(phone),
        locale,
      });
      setCode('');
      setNotice(challenge.delivery === 'uncertain' ? text('signIn.code.uncertain') : null);
      setStep({ kind: 'code', challenge });
    });
  };

  const verifyCode = (event: FormEvent, challenge: Challenge) => {
    event.preventDefault();
    return run(async () => {
      const issued = await call<{ csrfToken?: string; user: { displayName: string | null } }>(
        'POST',
        `/v1/auth/phone/challenges/${challenge.challengeId}/verify`,
        { code, client: 'web' },
      );
      await finishSignIn(issued);
    });
  };

  const signOut = () =>
    run(async () => {
      await session.current?.signOut();
      setStep({ kind: 'start' });
    });

  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  const fake = config?.authMode === 'fake';
  const available = config !== null && config.authMode !== 'disabled';

  return (
    <main className="signin">
      <header className="signin-header">
        <BrandLogo lockup="compact" treatment="primary" alt={text('brand.name')} />
        <a
          className="language"
          href={`/${other}/sign-in/`}
          hrefLang={other}
          lang={other}
          dir={direction(other)}
        >
          {text('signIn.language')}
        </a>
      </header>

      <section className="panel" aria-busy={busy || step.kind === 'loading'}>
        <h1>{step.kind === 'done' ? text('signIn.done.title') : text('signIn.title')}</h1>
        {step.kind !== 'done' && <p className="muted">{text('signIn.subtitle')}</p>}

        {error && (
          <p className="alert error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="alert info" role="status">
            {notice}
          </p>
        )}

        {step.kind === 'loading' && <p className="muted">{text('signIn.loading')}</p>}

        {step.kind === 'start' && !available && config && (
          <p className="alert warning">{text('signIn.unavailable')}</p>
        )}

        {step.kind === 'start' && available && (
          <>
            <div className="providers">
              {SOCIAL.map((method) => (
                <button
                  key={method}
                  type="button"
                  className={`provider provider-${method}`}
                  disabled={busy || !fake}
                  onClick={() => void chooseMethod(method)}
                >
                  {text(`signIn.continue.${method}`)}
                </button>
              ))}
            </div>
            {!fake && <p className="muted small">{text('signIn.providerPending')}</p>}

            <p className="divider">
              <span>{text('signIn.or')}</span>
            </p>

            {config?.apiPhoneSignIn ? (
              <form onSubmit={(event) => void sendCode(event)} noValidate>
                <label htmlFor="phone">{text('signIn.phone.label')}</label>
                <input
                  id="phone"
                  name="phone"
                  type="tel"
                  dir="ltr"
                  inputMode="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  aria-describedby="phone-hint"
                  required
                />
                <p id="phone-hint" className="muted small">
                  <WithLtr
                    template={CATALOGS[locale]['signIn.phone.hint']}
                    name="example"
                    value={EXAMPLE_PHONE}
                  />
                </p>
                <button type="submit" className="primary" disabled={busy || phone.trim().length === 0}>
                  {busy ? text('signIn.loading') : text('signIn.phone.submit')}
                </button>
              </form>
            ) : (
              <p className="muted small">{text('signIn.providerPending')}</p>
            )}
          </>
        )}

        {step.kind === 'personas' && (
          <div className="personas">
            <h2>{text('signIn.local.title')}</h2>
            <p className="alert info">{text('signIn.local.note')}</p>
            <ul>
              {step.personas.map((persona) => (
                <li key={persona.id}>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void signInAs(persona)}
                  >
                    <span dir="ltr">{persona.displayName}</span>
                    {!persona.hasAccount && <span className="tag">{text('signIn.local.newAccount')}</span>}
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="link" onClick={() => setStep({ kind: 'start' })}>
              {text('signIn.cancel')}
            </button>
          </div>
        )}

        {step.kind === 'code' && (
          <form onSubmit={(event) => void verifyCode(event, step.challenge)} noValidate>
            <label htmlFor="code">
              <WithLtr
                template={CATALOGS[locale]['signIn.code.label']}
                name="phone"
                value={step.challenge.maskedPhone}
              />
            </label>
            <div className="code-boxes" dir="ltr">
              <input
                id="code"
                name="code"
                className="code-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(event) =>
                  setCode(toAsciiDigits(event.target.value).replace(/\D/g, '').slice(0, 6))
                }
                autoFocus
              />
              {Array.from({ length: 6 }, (_, index) => (
                <span
                  key={index}
                  aria-hidden="true"
                  className={`box${index === code.length ? ' current' : ''}`}
                >
                  {code[index] ?? ''}
                </span>
              ))}
            </div>
            <button type="submit" className="primary" disabled={busy || code.length !== 6}>
              {busy ? text('signIn.loading') : text('signIn.code.submit')}
            </button>
            <div className="row">
              {Date.parse(step.challenge.resendAvailableAt) > now ? (
                <span className="muted small" role="timer">
                  {text('signIn.code.resendIn', {
                    // Capped at the 60-second policy: the device clock may run behind the server's.
                    seconds: Math.min(
                      60,
                      Math.ceil((Date.parse(step.challenge.resendAvailableAt) - now) / 1000),
                    ),
                  })}
                </span>
              ) : (
                <button type="button" className="link" disabled={busy} onClick={() => void sendCode()}>
                  {text('signIn.code.resend')}
                </button>
              )}
              <button
                type="button"
                className="link"
                onClick={() => {
                  setStep({ kind: 'start' });
                  setError(null);
                  setNotice(null);
                }}
              >
                {text('signIn.code.changeNumber')}
              </button>
            </div>
          </form>
        )}

        {step.kind === 'done' && (
          <>
            <p className="alert success" role="status">
              {text('signIn.done.as', { name: step.name ?? text('signIn.done.unnamed') })}
            </p>
            <a
              className="primary"
              style={{
                display: 'grid',
                placeItems: 'center',
                textDecoration: 'none',
                minBlockSize: 44,
                borderRadius: 8,
              }}
              href={nextPath() ?? `/${locale}/dashboard/`}
            >
              {t(locale, 'common.continue')}
            </a>
            <button type="button" className="secondary" disabled={busy} onClick={() => void signOut()}>
              {text('signIn.signOut')}
            </button>
          </>
        )}
      </section>
    </main>
  );
}
