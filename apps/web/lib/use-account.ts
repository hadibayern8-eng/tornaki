'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { browserSessionClient, type SessionClient, type SessionState } from './session-client';

/** How long a resumed page waits before it says the account cannot be confirmed. */
const CONFIRM_MS = 10_000;

export type Account = SessionState['user'];
export interface AccountView {
  client: SessionClient | null;
  /** undefined until the session is restored; null when nobody is signed in. */
  account: Account | null | undefined;
  /** Another account took the place of the one this page showed. */
  replaced: boolean;
  /**
   * Whether this page may show the account's data. A tab that was hidden or restored could have missed
   * a sign-out, so it shows nothing private until the API confirms the account again.
   */
  presence: 'confirmed' | 'checking' | 'unconfirmed';
  confirm: () => Promise<void>;
}

/**
 * The account of a shopper page that holds private state (owner decision 45, P04-13). Such a page keeps
 * that state in a component keyed by `account.id`: a refresh of the same account keeps it, and a
 * sign-out or another account discards all of it at once, with whatever its unfinished work returns.
 */
export function useAccount(apiBase: string): AccountView {
  const [client, setClient] = useState<SessionClient | null>(null);
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [replaced, setReplaced] = useState(false);
  const [presence, setPresence] = useState<AccountView['presence']>('confirmed');
  const last = useRef<string | null>(null);
  const check = useRef(0);

  useEffect(() => {
    const instance = browserSessionClient(apiBase);
    let active = true;
    const show = (state: SessionState | null) => {
      if (!active) return;
      if (state) {
        if (last.current !== null && last.current !== state.user.id) setReplaced(true);
        last.current = state.user.id;
      }
      setAccount(state?.user ?? null);
    };
    setClient(instance);
    const unsubscribe = instance.subscribe(show);
    void instance.restore().then(show, () => show(null));
    return () => {
      active = false;
      unsubscribe();
    };
  }, [apiBase]);

  const confirm = useCallback(async () => {
    const mine = ++check.current;
    setPresence('checking');
    const late = new Promise<'unknown'>((resolve) => setTimeout(() => resolve('unknown'), CONFIRM_MS));
    const answer = client?.state ? await Promise.race([client.confirm(), late]) : 'same';
    if (mine === check.current) setPresence(answer === 'unknown' ? 'unconfirmed' : 'confirmed');
  }, [client]);

  useEffect(() => {
    const visibility = () => {
      if (document.visibilityState === 'visible') {
        void confirm();
        return;
      }
      // Hidden now, so nothing private is on screen when the page is seen again.
      check.current += 1;
      setPresence('checking');
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) void confirm();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pageshow', restored);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pageshow', restored);
    };
  }, [confirm]);

  return { client, account, replaced, presence, confirm };
}
