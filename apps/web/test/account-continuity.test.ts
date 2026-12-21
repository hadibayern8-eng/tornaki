import { describe, expect, it } from 'vitest';
import {
  NetworkError,
  SessionClient,
  type ApiFailure,
  type ChannelLike,
  type SessionState,
  type Transport,
  type TransportResponse,
} from '../lib/session-client';
import { operationOutcome } from '../lib/pending-operation';

/**
 * One account per call (owner decision 45, P04-13). Two people use one browser: every tab shares its
 * cookies, so the account can change under a page. The scripted API runs a command as whoever the
 * cookies name, as the real one does; `commands` shows who each command ran as.
 */
type Session = { user: string; access: string; refresh: string; csrf: string; expired: boolean };

class Api {
  sessions: Session[] = [];
  jar: Session | null = null;
  commands: { user: string; key?: string }[] = [];
  /** false: an API release without the account check, where only the CSRF token differs. */
  checksAccount = true;
  offline = false;
  /** Holds back the next answer to this path, after the API processed the request. */
  hold: { path: string; until: Promise<void> } | null = null;
  #count = 0;

  signIn(user: string): Session {
    this.#count += 1;
    const n = this.#count;
    const made = { user, access: `a${n}`, refresh: `r${n}`, csrf: `c${n}`, expired: false };
    this.sessions.push(made);
    this.jar = { ...made };
    return made;
  }
  signOut(): void {
    this.sessions = this.sessions.filter((session) => session.access !== this.jar?.access);
    this.jar = null;
  }
  expire(): void {
    for (const session of this.sessions) session.expired = true;
  }
  state(session: Session): SessionState {
    return { csrf: session.csrf, user: { id: session.user, displayName: 'Same Name' } };
  }

  /** A connection that never answers: only the caller's own limit ends it. */
  silent = false;

  transport: Transport = async (
    method,
    path,
    { csrf, account, headers, signal },
  ): Promise<TransportResponse> => {
    if (this.offline) throw new NetworkError();
    if (this.silent)
      return new Promise((_, reject) =>
        signal?.addEventListener('abort', () => reject(new NetworkError()), { once: true }),
      );
    const sent = this.jar;
    const answer = this.#answer(sent, method, path, csrf, account, headers);
    await new Promise((resolve) => setTimeout(resolve, 1));
    const hold = this.hold;
    if (hold?.path === path) {
      this.hold = null;
      await hold.until;
    }
    return answer;
  };

  #answer(
    sent: Session | null,
    method: string,
    path: string,
    csrf: string | null | undefined,
    account: string | undefined,
    headers: Record<string, string> | undefined,
  ): TransportResponse {
    if (path === '/v1/auth/sessions/refresh') {
      const live = this.sessions.find((session) => session.refresh === sent?.refresh);
      if (!live) return { status: 401, body: { code: 'unauthenticated' } };
      this.#count += 1;
      const n = this.#count;
      Object.assign(live, { access: `a${n}`, refresh: `r${n}`, csrf: `c${n}`, expired: false });
      this.jar = { ...live };
      const { csrf: csrfToken, user } = this.state(live);
      return { status: 200, body: { csrfToken, user } };
    }
    const live = this.sessions.find((session) => session.access === sent?.access);
    if (!live) return { status: 401, body: { code: 'unauthenticated' } };
    if (live.expired) return { status: 401, body: { code: 'session_expired' } };
    if (this.checksAccount && account !== undefined && account !== live.user)
      return { status: 403, body: { code: 'account_changed' } };
    if (path === '/v1/session') return { status: 200, body: { userId: live.user } };
    if (method !== 'GET' && csrf !== live.csrf) return { status: 403, body: { code: 'csrf_rejected' } };
    this.commands.push({ user: live.user, key: headers?.['idempotency-key'] });
    return { status: 200, body: { owner: live.user } };
  }
}

/** Tabs of one browser. `linked: false`: notifications never arrive. */
function browser(count: number, { linked = true } = {}) {
  const api = new Api();
  const listeners: ((event: { data: unknown }) => void)[][] = Array.from({ length: count }, () => []);
  const channel = (index: number): ChannelLike => ({
    postMessage: (message) => {
      if (!linked) return;
      listeners.forEach((own, other) => {
        if (other !== index) for (const listener of own) listener({ data: structuredClone(message) });
      });
    },
    addEventListener: (_, listener) => void listeners[index]?.push(listener),
    close: () => undefined,
  });
  const tabs = listeners.map(
    (_, index) =>
      new SessionClient({ transport: api.transport, channel: channel(index), peerWaitMs: 5, limitMs: 20 }),
  );
  const deliver = (index: number, data: unknown) => listeners[index]?.forEach((own) => own({ data }));
  return { api, tabs: tabs as [SessionClient, SessionClient], deliver };
}
const command = (tab: SessionClient, account = 'user-a') =>
  tab.request<{ owner: string }>(
    'POST',
    '/v1/outage-claims',
    {},
    { 'idempotency-key': 'key-a' },
    { account },
  );
const failureOf = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => error as ApiFailure,
  );
function gate() {
  let open: () => void = () => undefined;
  const until = new Promise<void>((resolve) => (open = resolve));
  return { until, open };
}

describe('the same account', () => {
  it('keeps its operation across an expired session and a rotation by another tab', async () => {
    const { api, tabs } = browser(2, { linked: false });
    const signedIn = api.signIn('user-a');
    tabs[0].adopt(api.state(signedIn));
    api.expire();
    expect(await command(tabs[0])).toEqual({ owner: 'user-a' });
    // Another tab rotates the shared session and the notification is lost: the CSRF token is stale.
    tabs[1].adopt(tabs[0].state as SessionState);
    await tabs[1].refresh();
    expect(await command(tabs[0])).toEqual({ owner: 'user-a' });
    expect(api.commands).toEqual([
      { user: 'user-a', key: 'key-a' },
      { user: 'user-a', key: 'key-a' },
    ]);
    expect(await tabs[0].confirm()).toBe('same');
  });
});

describe('another account in the same browser', () => {
  for (const checksAccount of [true, false])
    it(`never runs a command of the first one, without notifications (API account check: ${checksAccount})`, async () => {
      const { api, tabs } = browser(1, { linked: false });
      api.checksAccount = checksAccount;
      tabs[0].adopt(api.state(api.signIn('user-a')));
      api.signOut();
      api.signIn('user-b');
      const failure = await failureOf(command(tabs[0]));
      expect(failure?.code).toBe('account_changed');
      expect(operationOutcome(failure)).toBe('not_sent');
      expect(api.commands).toEqual([]);
      // The page learns who is signed in now, although both accounts show the same name.
      expect(tabs[0].state?.user.id).toBe('user-b');
      // Even a caller that still holds the first account's operation cannot send it.
      expect((await failureOf(command(tabs[0])))?.code).toBe('account_changed');
      expect(api.commands).toEqual([]);
    });

  it('never repeats a command after a refresh that turns out to be another account', async () => {
    const { api, tabs } = browser(1, { linked: false });
    tabs[0].adopt(api.state(api.signIn('user-a')));
    api.signOut();
    api.signIn('user-b');
    api.expire();
    expect((await failureOf(command(tabs[0])))?.code).toBe('account_changed');
    expect(api.commands).toEqual([]);
    expect(tabs[0].state?.user.id).toBe('user-b');
  });

  it('reads nothing for the first account: a GET carries no CSRF token, only its account', async () => {
    const { api, tabs } = browser(1, { linked: false });
    tabs[0].adopt(api.state(api.signIn('user-a')));
    api.signIn('user-b');
    const failure = await failureOf(tabs[0].request('GET', '/v1/me/outage-claims'));
    expect(failure?.code).toBe('account_changed');
    expect(api.commands).toEqual([]);
  });

  it('forgets the first account even when the new one cannot be read', async () => {
    const { api, tabs } = browser(1, { linked: false });
    tabs[0].adopt(api.state(api.signIn('user-a')));
    api.signIn('user-b');
    const work = failureOf(command(tabs[0]));
    // The refusal is on its way; the connection is lost before the refresh.
    api.offline = true;
    expect((await work)?.code).toBe('account_changed');
    expect(tabs[0].state).toBeNull();
  });

  it('drops an answer that arrives after the change, and calls its outcome unknown', async () => {
    const { api, tabs } = browser(2);
    tabs[0].adopt(api.state(api.signIn('user-a')));
    const late = gate();
    api.hold = { path: '/v1/outage-claims', until: late.until };
    const work = failureOf(command(tabs[0]));
    await new Promise((resolve) => setTimeout(resolve, 5));
    api.signOut();
    tabs[1].adopt(api.state(api.signIn('user-b')));
    late.open();
    const failure = await work;
    expect(failure?.code).toBe('answer_dropped');
    expect(operationOutcome(failure)).toBe('unknown');
    // It ran before the change, as its own account.
    expect(api.commands).toEqual([{ user: 'user-a', key: 'key-a' }]);
  });

  it('a late refresh does not bring the first account back, here or in the other tab', async () => {
    const { api, tabs } = browser(2);
    tabs[0].adopt(api.state(api.signIn('user-a')));
    const late = gate();
    api.hold = { path: '/v1/auth/sessions/refresh', until: late.until };
    const refresh = tabs[0].refresh();
    await new Promise((resolve) => setTimeout(resolve, 5));
    api.signOut();
    tabs[1].adopt(api.state(api.signIn('user-b')));
    late.open();
    expect((await refresh)?.user.id).toBe('user-b');
    expect([tabs[0].state?.user.id, tabs[1].state?.user.id]).toEqual(['user-b', 'user-b']);
  });

  it('a reloaded tab does not take a stale account from a tab that missed the change', async () => {
    const { api, tabs } = browser(2);
    tabs[1].adopt(api.state(api.signIn('user-a')));
    api.signIn('user-b');
    expect((await tabs[0].restore())?.user.id).toBe('user-b');
  });

  it('ignores a notification that does not say which account it is about', () => {
    const { api, tabs, deliver } = browser(1);
    tabs[0].adopt(api.state(api.signIn('user-a')));
    deliver(0, { type: 'session', state: { csrf: 'c9', user: { displayName: 'Same Name' } } });
    expect(tabs[0].state?.user.id).toBe('user-a');
  });
});

describe('a resumed page', () => {
  it('learns of a sign-out or another account by asking, and confirms nothing without an answer', async () => {
    const { api, tabs } = browser(1, { linked: false });
    const [tab] = tabs;
    tab.adopt(api.state(api.signIn('user-a')));
    expect(await tab.confirm()).toBe('same');
    api.expire();
    expect(await tab.confirm()).toBe('same');
    api.offline = true;
    expect(await tab.confirm()).toBe('unknown');
    expect(tab.state?.user.id).toBe('user-a');
    api.offline = false;
    api.signIn('user-b');
    expect(await tab.confirm()).toBe('changed');
    expect(tab.state?.user.id).toBe('user-b');
    api.signOut();
    expect(await tab.confirm()).toBe('changed');
    expect(tab.state).toBeNull();
  });

  it('a refused session ends the account; the command was not sent', async () => {
    const { api, tabs } = browser(1, { linked: false });
    tabs[0].adopt(api.state(api.signIn('user-a')));
    api.signOut();
    const failure = await failureOf(command(tabs[0]));
    expect([failure?.code, operationOutcome(failure)]).toEqual(['unauthenticated', 'not_sent']);
    expect(tabs[0].state).toBeNull();
  });
});

describe('a private file (P04-16)', () => {
  const FILE = '/v1/shops/s/outage-claims/c/evidence';
  const download = (tab: SessionClient) => tab.download(FILE, 'user-a');

  it('is delivered to its account, also across an expired session', async () => {
    const { api, tabs } = browser(1, { linked: false });
    tabs[0].adopt(api.state(api.signIn('user-a')));
    expect(await download(tabs[0])).toEqual({ owner: 'user-a' });
    api.expire();
    expect(await download(tabs[0])).toEqual({ owner: 'user-a' });
    expect(api.commands.map((one) => one.user)).toEqual(['user-a', 'user-a']);
  });

  it('is never read under another account, nor asked for again after a refresh into one', async () => {
    for (const expired of [false, true]) {
      const { api, tabs } = browser(1, { linked: false });
      tabs[0].adopt(api.state(api.signIn('user-a')));
      api.signIn('user-b');
      if (expired) api.expire();
      expect((await failureOf(download(tabs[0])))?.code).toBe('account_changed');
      expect(api.commands).toEqual([]);
    }
  });

  for (const linked of [true, false])
    for (const next of ['user-b', null])
      it(`is dropped when it arrives after ${next ?? 'a sign-out'} (notifications: ${linked})`, async () => {
        const { api, tabs } = browser(2, { linked });
        tabs[0].adopt(api.state(api.signIn('user-a')));
        const late = gate();
        api.hold = { path: FILE, until: late.until };
        const work = failureOf(download(tabs[0]));
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (next) tabs[1].adopt(api.state(api.signIn(next)));
        else {
          await tabs[1].restore();
          await tabs[1].signOut();
          api.signOut();
        }
        late.open();
        expect((await work)?.code).toBe('answer_dropped');
        expect(tabs[0].state?.user.id ?? null).toBe(next);
      });

  it('is not delivered while nobody can say whose session it is', async () => {
    const { api, tabs } = browser(1, { linked: false });
    tabs[0].adopt(api.state(api.signIn('user-a')));
    const late = gate();
    api.hold = { path: FILE, until: late.until };
    const work = failureOf(download(tabs[0]));
    await new Promise((resolve) => setTimeout(resolve, 5));
    api.offline = true;
    late.open();
    expect((await work)?.code).toBe('account_unconfirmed');
  });
});

describe('a question that is never answered (P04-18)', () => {
  it('is given up, and leaves the refresh lock free for the next one', async () => {
    const api = new Api();
    let last: Promise<unknown> = Promise.resolve();
    const locks = {
      request: <T>(_: string, _options: object, work: () => Promise<T>) => {
        const run = last.then(work, work);
        last = run.catch(() => undefined);
        return run;
      },
    };
    const tab = new SessionClient({ transport: api.transport, locks, limitMs: 20 });
    tab.adopt(api.state(api.signIn('user-a')));
    api.silent = true;
    expect(await tab.confirm()).toBe('unknown');
    api.silent = false;
    expect(await tab.confirm()).toBe('same');
  });
});
