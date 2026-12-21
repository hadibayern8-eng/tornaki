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
import type { ApiFailure, SessionClient } from '../../lib/session-client';
import { useAccount, type AccountView } from '../../lib/use-account';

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
  /** The signed-in account, and whether the page may show its data now. */
  view: AccountView;
  call: <T>(method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<T>;
  /** A private file of this account, complete; refused once the account is another one (P04-16). */
  download: (path: string) => Promise<Blob>;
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

/** A page outlives an account: the retailer chosen by the earlier one must not stay in its address. */
function forgetRetailer(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('retailer')) return;
  url.searchParams.delete('retailer');
  window.history.replaceState(null, '', url);
}

/**
 * Everything the dashboard holds belongs to one account and is discarded with it: the provider below
 * starts again for another one (`useAccount`; owner decisions 45 and 46, P04-13 and P04-18).
 */
export function DashboardProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const view = useAccount(API_BASE);
  return (
    <AccountProvider key={view.account?.id ?? 'none'} locale={locale} view={view}>
      {children}
    </AccountProvider>
  );
}

/**
 * Session and API access for one account's pages. The session lives in HttpOnly cookies managed
 * by the session client; a call refused with mfa_required opens the second-factor prompt and is
 * retried once after a successful verification.
 */
function AccountProvider({
  locale,
  view,
  children,
}: {
  locale: Locale;
  view: AccountView;
  children: ReactNode;
}) {
  const { client, account, presence } = view;
  const accountId = account?.id ?? null;
  const session = account === undefined ? 'loading' : account ? 'signed-in' : 'signed-out';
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

  /** For the account shown on screen, also after the second-factor prompt (P04-13). */
  const asAccount = useCallback(
    async <T,>(work: (client: SessionClient, account: string) => Promise<T>): Promise<T> => {
      if (!client || !accountId) throw { code: client ? 'unauthenticated' : 'network' };
      try {
        return await work(client, accountId);
      } catch (failure) {
        if ((failure as { code?: string }).code !== 'mfa_required') throw failure;
        if (!(await askMfa())) throw failure;
        return work(client, accountId);
      }
    },
    [client, askMfa, accountId],
  );
  const call = useCallback(
    <T,>(method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
      asAccount((own, account) => own.request<T>(method, path, body, headers, { account })),
    [asAccount],
  );
  const download = useCallback(
    (path: string) => asAccount((own, account) => own.download(path, account)),
    [asAccount],
  );

  const reloadRetailers = useCallback(async () => {
    if (!client || !accountId) return;
    const result = await client.request<{ retailers: RetailerRef[] }>(
      'GET',
      '/v1/me/retailers',
      undefined,
      undefined,
      { account: accountId },
    );
    const list = uniqueRetailers(result.retailers);
    setRetailers(list);
    const wanted = new URLSearchParams(window.location.search).get('retailer');
    setRetailerId((current) => current ?? list.find((row) => row.id === wanted)?.id ?? list[0]?.id ?? null);
  }, [client, accountId]);

  useEffect(() => {
    if (!accountId) return;
    void reloadRetailers().catch(() => undefined);
    return () => {
      // Signed out or replaced. The rest leaves with this component.
      forgetRetailer();
      mfaResolve.current?.(false);
    };
  }, [accountId, reloadRetailers]);

  useEffect(() => {
    // It is drawn above the page, so the page's own gate does not cover it.
    if (mfaOpen && presence === 'confirmed') dialog.current?.showModal();
    else dialog.current?.close();
  }, [mfaOpen, presence]);

  const finishMfa = async (submit: boolean) => {
    if (!submit) {
      setMfaOpen(false);
      mfaResolve.current?.(false);
      return;
    }
    try {
      if (!client || !accountId) return;
      const body = { code: mfaCode };
      await client.request('POST', '/v1/auth/mfa/verify', body, undefined, { account: accountId });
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
      view,
      call,
      download,
      client,
      retailers,
      retailerId,
      selectRetailer,
      reloadRetailers,
    }),
    [locale, text, errorText, session, view, call, download, client, retailers, retailerId, reloadRetailers],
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
