'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AccountPresence, type Presence } from './account-presence';
import { browserSessionClient, type SessionClient, type SessionState } from './session-client';

/** How long a resumed page waits before it says the account cannot be confirmed. */
const CONFIRM_MS = 10_000;

export type Account = SessionState['user'];
export interface AccountView {
  client: SessionClient | null;
  /**
   * undefined until the session is restored; null when nobody is signed in. Still undefined with the
   * presence `unconfirmed`: nobody could say (P04-20). `AccountUnconfirmed` then offers another try.
   */
  account: Account | null | undefined;
  /** Another account took the place of the one this page showed. */
  replaced: boolean;
  /** Whether this page may show the account's data (`AccountGate`). */
  presence: Presence;
  confirm: () => Promise<void>;
}

/** Where the person was, lost when the page's content is hidden. */
interface Place {
  focused: Element | null;
  scroll: number;
}
function returnTo({ focused, scroll }: Place): void {
  window.scrollTo({ top: scroll, behavior: 'instant' });
  if (focused instanceof HTMLElement && focused.isConnected && document.activeElement === document.body)
    focused.focus({ preventScroll: true });
}

/**
 * The account of a page that holds private state, for shoppers and for the dashboard (owner decisions 45
 * and 46, P04-13 and P04-18). Such a page keeps that state in a component keyed by `account.id`: a refresh
 * of the same account keeps it, and a sign-out or another account discards all of it at once, with
 * whatever its unfinished work returns.
 */
export function useAccount(apiBase: string): AccountView {
  const [client, setClient] = useState<SessionClient | null>(null);
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [replaced, setReplaced] = useState(false);
  const [presence, setPresence] = useState<Presence>('confirmed');
  const last = useRef<string | null>(null);
  const gate = useRef<AccountPresence | null>(null);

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
    // No answer is not a sign-out: the page says so and can ask again.
    instance.restore().then(show, () => active && setPresence('unconfirmed'));

    let mounted = false;
    let place: Place | null = null;
    const own = new AccountPresence(
      async () => {
        if (instance.state) return instance.confirm();
        show(await instance.restore());
        return 'same';
      },
      (next, answer) => {
        if (!active) return;
        if (next === 'checking')
          place ??= { focused: document.activeElement, scroll: document.documentElement.scrollTop };
        // At once: a page can be suspended right after it is hidden, and is then shown as it was.
        if (mounted) flushSync(() => setPresence(next));
        else setPresence(next);
        if (next !== 'confirmed') return;
        if (place && answer === 'same') returnTo(place);
        place = null;
      },
      CONFIRM_MS,
    );
    gate.current = own;
    // Opened in the background: nothing is confirmed until it is first seen.
    if (document.visibilityState === 'hidden') own.hide();
    mounted = true;
    const visibility = () => {
      if (document.visibilityState === 'visible') void own.resume();
      else own.hide();
    };
    const leaving = () => own.hide();
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) void own.resume();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', leaving);
    window.addEventListener('pageshow', restored);
    return () => {
      active = false;
      unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', leaving);
      window.removeEventListener('pageshow', restored);
    };
  }, [apiBase]);

  const confirm = useCallback(async () => gate.current?.resume(), []);

  return { client, account, replaced, presence, confirm };
}
