'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CATALOGS, errorMessage, t, type Locale, type MessageKey } from '@tornaki/i18n';
import {
  browserSessionClient,
  type ApiFailure,
  type SessionClient,
  type SessionState,
} from '../../lib/session-client';

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';

export interface RetailerRef {
  id: string;
  name: string;
  role: 'owner' | 'manager' | 'cashier';
  shop: { id: string; name: string } | null;
}

interface DashboardValue {
  locale: Locale;
  text: (key: MessageKey, params?: Record<string, string | number>) => string;
  errorText: (failure: unknown) => string;
  session: 'loading' | 'signed-out' | 'signed-in';
  displayName: string | null;
  /** The signed-in account's user ID. The sections shown belong to it, and leave with it. */
  accountId: string | null;
  call: <T>(method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<T>;
  client: SessionClient | null;
  retailers: RetailerRef[];
  retailerId: string | null;
  selectRetailer: (id: string) => void;
  reloadRetailers: () => Promise<void>;
}

const Context = createContext<DashboardValue | null>(null);

export function useDashboard(): DashboardValue {
  const value = useContext(Context);
  if (!value) throw new Error('useDashboard outside DashboardProvider');
  return value;
}

/** Owner-scoped retailers first; staff roles follow. One entry per retailer. */
function uniqueRetailers(rows: RetailerRef[]): RetailerRef[] {
  const map = new Map<string, RetailerRef>();
  for (const row of rows) {
    const existing = map.get(row.id);
    if (!existing || (row.role === 'owner' && existing.role !== 'owner')) map.set(row.id, row);
  }
  return [...map.values()];
}

/**
 * Session and API access for authenticated pages. The session lives in HttpOnly cookies managed
 * by the session client; a call refused with mfa_required opens the second-factor prompt and is
 * retried once after a successful verification.
 */
export function DashboardProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const [client, setClient] = useState<SessionClient | null>(null);
  const [session, setSession] = useState<DashboardValue['session']>('loading');
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [retailers, setRetailers] = useState<RetailerRef[]>([]);
  const [retailerId, setRetailerId] = useState<string | null>(null);
  const [mfaOpen, setMfaOpen] = useState(false);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaError, setMfaError] = useState<string | null>(null);
  const mfaResolve = useRef<((ok: boolean) => void) | null>(null);
  const dialog = useRef<HTMLDialogElement | null>(null);
  const text = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params),
    [locale],
  );
  const errorText = useCallback(
    (failure: unknown) => {
      const body = (failure ?? {}) as ApiFailure;
      // Simple facts from the refusal fill the message's placeholders, e.g. {maxEndDate}.
      const params: Record<string, string | number> = {};
      for (const [key, value] of Object.entries(body.details ?? {})) {
        if (typeof value === 'string' || typeof value === 'number') params[key] = value;
      }
      if (body.retryAfterSeconds !== undefined) params.seconds = body.retryAfterSeconds;
      if (body.attemptsRemaining !== undefined) params.attempts = body.attemptsRemaining;
      // A refusal that names its problems (program_invalid) uses a specific message when the
      // catalog has one, such as error.program_invalid.reward_currency_mismatch (revision R15).
      const problems = Array.isArray(body.details?.problems) ? body.details.problems : [];
      const specific = problems
        .map((problem) => `${body.code}.${String(problem)}`)
        .find((candidate) => `error.${candidate}` in CATALOGS.en);
      return errorMessage(locale, specific ?? body.code ?? undefined, params);
    },
    [locale],
  );

  const askMfa = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        mfaResolve.current = resolve;
        setMfaCode('');
        setMfaError(null);
        setMfaOpen(true);
      }),
    [],
  );

  const call = useCallback(
    async <T,>(
      method: string,
      path: string,
      body?: unknown,
      headers?: Record<string, string>,
    ): Promise<T> => {
      if (!client) throw { code: 'network' };
      // The account shown on screen, also after the second-factor prompt (P04-13).
      const options = accountId ? { account: accountId } : {};
      try {
        return await client.request<T>(method, path, body, headers, options);
      } catch (failure) {
        if ((failure as { code?: string }).code !== 'mfa_required') throw failure;
        if (!(await askMfa())) throw failure;
        return client.request<T>(method, path, body, headers, options);
      }
    },
    [client, askMfa, accountId],
  );

  const reloadRetailers = useCallback(async () => {
    if (!client) return;
    const result = await client.request<{ retailers: RetailerRef[] }>('GET', '/v1/me/retailers');
    const list = uniqueRetailers(result.retailers);
    setRetailers(list);
    const wanted = new URLSearchParams(window.location.search).get('retailer');
    setRetailerId((current) => current ?? list.find((row) => row.id === wanted)?.id ?? list[0]?.id ?? null);
  }, [client]);

  useEffect(() => {
    const instance = browserSessionClient(API_BASE);
    setClient(instance);
    const show = (state: SessionState | null) => {
      setSession(state ? 'signed-in' : 'signed-out');
      setDisplayName(state?.user.displayName ?? null);
      setAccountId(state?.user.id ?? null);
    };
    const unsubscribe = instance.subscribe(show);
    void instance.restore().then(show, () => setSession('signed-out'));
    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!accountId) return;
    void reloadRetailers().catch(() => undefined);
    return () => {
      // Signed out or replaced: nothing of this account stays, not even an open second-factor prompt.
      setRetailers([]);
      setRetailerId(null);
      setMfaOpen(false);
      mfaResolve.current?.(false);
    };
  }, [accountId, reloadRetailers]);

  useEffect(() => {
    if (mfaOpen) dialog.current?.showModal();
    else dialog.current?.close();
  }, [mfaOpen]);

  const finishMfa = async (submit: boolean) => {
    if (!submit) {
      setMfaOpen(false);
      mfaResolve.current?.(false);
      return;
    }
    try {
      await client?.request('POST', '/v1/auth/mfa/verify', { code: mfaCode });
      setMfaOpen(false);
      mfaResolve.current?.(true);
    } catch (failure) {
      setMfaError(errorMessage(locale, (failure as { code?: string }).code));
    }
  };

  const selectRetailer = (id: string) => {
    setRetailerId(id);
    const url = new URL(window.location.href);
    url.searchParams.set('retailer', id);
    window.history.replaceState(null, '', url);
  };

  const value = useMemo<DashboardValue>(
    () => ({
      locale,
      text,
      errorText,
      session,
      displayName,
      accountId,
      call,
      client,
      retailers,
      retailerId,
      selectRetailer,
      reloadRetailers,
    }),
    [
      locale,
      text,
      errorText,
      session,
      displayName,
      accountId,
      call,
      client,
      retailers,
      retailerId,
      reloadRetailers,
    ],
  );

  return (
    <Context.Provider value={value}>
      {children}
      <dialog
        ref={dialog}
        className="modal"
        aria-labelledby="mfa-title"
        onCancel={() => void finishMfa(false)}
      >
        <form
          method="dialog"
          onSubmit={(event) => {
            event.preventDefault();
            void finishMfa(true);
          }}
        >
          <h2 id="mfa-title">{text('dash.mfa.title')}</h2>
          <p className="muted">{text('dash.mfa.text')}</p>
          <div className="field">
            <label htmlFor="mfa-code">{text('dash.mfa.code')}</label>
            <input
              id="mfa-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              dir="ltr"
              value={mfaCode}
              onChange={(event) => setMfaCode(event.target.value.trim())}
            />
          </div>
          <p className="small muted">{text('dash.mfa.local')}</p>
          {mfaError && (
            <p className="alert alert-error" role="alert">
              {mfaError}
            </p>
          )}
          <div className="row">
            <button type="submit" className="button button-primary">
              {text('common.continue')}
            </button>
            <button type="button" className="button button-secondary" onClick={() => void finishMfa(false)}>
              {text('common.cancel')}
            </button>
          </div>
        </form>
      </dialog>
    </Context.Provider>
  );
}

/**
 * A new operation key (Idempotency-Key) for one logical command; its retries reuse it. The
 * server keys records by user, command and key (the session only in the request hash), so a key
 * must be unique across all of the user's sessions for that command (ST-09): a random UUID is.
 */
export function newIdempotencyKey(): string {
  return `web-${crypto.randomUUID()}`;
}
