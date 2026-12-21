import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LIMIT_MS,
  QUIET_MS,
  NetworkError,
  SessionClient,
  browserSessionClient,
  type ChannelLike,
  type LockManagerLike,
  type SessionState,
  type Transport,
  type TransportResponse,
} from '../lib/session-client';
import { AccountPresence, type Presence } from '../lib/account-presence';
import { PendingOperation, operationOutcome } from '../lib/pending-operation';

/**
 * Refreshes that are never answered (owner decision 47, P04-20; docs/decisions/0005, section 5). Time is
 * controlled. The server applies the API's rule: a second use of a rotated refresh token ends the session.
 */
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const REFRESH = '/v1/auth/sessions/refresh';
const elapse = (ms: number) => vi.advanceTimersByTimeAsync(ms);

// AbortSignal.timeout uses the platform's own clock: here it follows the controlled one.
beforeEach(() => {
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(new DOMException('late', 'TimeoutError')), ms);
    return limit.signal;
  });
});
afterEach(() => void vi.restoreAllMocks());

/** What the network does with a request. `lost`: the server acts, the answer never comes. */
type Fate = 'passes' | 'fails' | 'silent' | 'lost' | { heldUntil: Promise<void> };
interface Tokens {
  user: string;
  access: string;
  refresh: string;
  csrf: string;
}

class Server {
  /** The cookies every tab of the browser shares. */
  jar: Tokens | null = null;
  live: Tokens[] = [];
  retired = new Map<string, Tokens>();
  expired = false;
  fates: Record<string, Fate[]> = {};
  /** What happens once a list is empty. */
  otherwise: Record<string, Fate> = {};
  sent: string[] = [];
  revoked: string[] = [];
  commands: { user: string; key?: string }[] = [];
  onWay = 0;
  most = 0;
  #count = 0;

  signIn(user: string): SessionState {
    const n = (this.#count += 1);
    const session = { user, access: `a${n}`, refresh: `r${n}`, csrf: `c${n}` };
    this.live.push(session);
    this.jar = { ...session };
    return { csrf: session.csrf, user: { id: user, displayName: 'Same Name' } };
  }
  signOut(): void {
    this.live = this.live.filter((session) => session.access !== this.jar?.access);
    this.jar = null;
  }

  transport: Transport = async (method, path, { csrf, headers, signal }): Promise<TransportResponse> => {
    this.sent.push(path);
    const fate = this.fates[path]?.shift() ?? this.otherwise[path] ?? 'passes';
    const cookies = this.jar;
    if (path === REFRESH) this.most = Math.max(this.most, (this.onWay += 1));
    try {
      if (fate === 'fails') throw new NetworkError();
      const answer = fate === 'silent' ? null : this.#act(cookies, method, path, csrf, headers);
      if (fate !== 'passes')
        await new Promise<void>((resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new NetworkError()), { once: true });
          if (typeof fate === 'object') void fate.heldUntil.then(resolve);
        });
      if (!answer) throw new NetworkError();
      // Cookies arrive with the answer, and never with one that was given up.
      if (answer.jar) this.jar = answer.jar;
      return answer.response;
    } finally {
      if (path === REFRESH) this.onWay -= 1;
    }
  };

  #act(
    cookies: Tokens | null,
    method: string,
    path: string,
    csrf: string | null | undefined,
    headers: Record<string, string> | undefined,
  ): { response: TransportResponse; jar?: Tokens } {
    const refused = (code: string, status = 401) => ({ response: { status, body: { code } } });
    if (path === REFRESH) {
      const replayed = cookies && this.retired.get(cookies.refresh);
      if (replayed) {
        this.live = this.live.filter((session) => session !== replayed);
        this.revoked.push(replayed.user);
      }
      const session = this.live.find((one) => one.refresh === cookies?.refresh);
      if (!session) return refused('unauthenticated');
      this.retired.set(session.refresh, session);
      const n = (this.#count += 1);
      Object.assign(session, { access: `a${n}`, refresh: `r${n}`, csrf: `c${n}` });
      this.expired = false;
      const user = { id: session.user, displayName: 'Same Name' };
      return { response: { status: 200, body: { csrfToken: session.csrf, user } }, jar: { ...session } };
    }
    const session = this.live.find((one) => one.access === cookies?.access);
    if (!session) return refused('unauthenticated');
    if (this.expired) return refused('session_expired');
    if (method === 'DELETE') {
      this.signOut();
      return { response: { status: 204, body: {} } };
    }
    if (path === '/v1/session') return { response: { status: 200, body: { userId: session.user } } };
    if (method !== 'GET' && csrf !== session.csrf) return refused('csrf_rejected', 403);
    this.commands.push({ user: session.user, key: headers?.['idempotency-key'] });
    return { response: { status: 200, body: { owner: session.user } } };
  }
  count = (path: string) => this.sent.filter((one) => one === path).length;
}

/** One queue for the browser, as Web Locks are: a signal ends the wait only. */
class Locks implements LockManagerLike {
  held = false;
  #tail: Promise<unknown> = Promise.resolve();
  request<T>(_: string, { signal }: { signal?: AbortSignal }, work: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const giveUp = () => reject(signal?.reason as Error);
      signal?.addEventListener('abort', giveUp, { once: true });
      this.#tail = this.#tail.then(async () => {
        if (signal?.aborted) return;
        signal?.removeEventListener('abort', giveUp);
        this.held = true;
        await work().then(resolve, reject);
        this.held = false;
      });
    });
  }
}

/** `delayMs`: how long a notification takes to reach the other tabs. */
function browser(count: number, delayMs = 0) {
  const server = new Server();
  const locks = new Locks();
  const heard: ((event: { data: unknown }) => void)[][] = Array.from({ length: count }, () => []);
  const channel = (index: number): ChannelLike => ({
    postMessage: (message) =>
      heard.forEach((own, other) => {
        const deliver = () => own.forEach((listener) => listener({ data: structuredClone(message) }));
        if (other !== index) {
          if (delayMs > 0) setTimeout(deliver, delayMs);
          else deliver();
        }
      }),
    addEventListener: (_, listener) => void heard[index]?.push(listener),
    close: () => undefined,
  });
  const tabs = heard.map(
    (_, index) =>
      new SessionClient({ transport: server.transport, locks, channel: channel(index), peerWaitMs: 5 }),
  );
  return { server, locks, tabs: tabs as [SessionClient, SessionClient, SessionClient] };
}
/** How a call ended, and after how long. */
function outcome<T>(work: Promise<T>) {
  const from = Date.now();
  const result: { value?: T; error?: unknown; ms?: number } = {};
  void work
    .then(
      (value) => (result.value = value),
      (error: unknown) => (result.error = error),
    )
    .finally(() => (result.ms = Date.now() - from));
  return result;
}
const command = (tab: SessionClient, key = 'key-a') =>
  tab.request('POST', '/v1/claims', {}, { 'idempotency-key': key }, { account: 'user-a' });

describe('a refresh that is never answered', () => {
  it('fails for every caller at the limit, frees the lock, and the next try succeeds', async () => {
    const { server, locks, tabs } = browser(1);
    tabs[0].adopt(server.signIn('user-a'));
    server.fates[REFRESH] = ['silent'];
    const calls = [1, 2, 3].map(() => outcome(tabs[0].refresh()));
    await elapse(LIMIT_MS + QUIET_MS - 1);
    expect(calls.map((call) => call.ms)).toEqual([undefined, undefined, undefined]);
    expect(locks.held).toBe(true);
    await elapse(1);
    for (const call of calls) {
      expect(call.error).toBeInstanceOf(NetworkError);
      expect(call.ms).toBe(LIMIT_MS + QUIET_MS);
    }
    expect(locks.held).toBe(false);
    // One request, one question about the session, and no repetition by itself.
    expect(server.sent).toEqual([REFRESH, '/v1/session']);
    expect(tabs[0].state?.user.id).toBe('user-a');
    await elapse(60_000);
    expect(server.count(REFRESH)).toBe(1);

    const again = outcome(tabs[0].refresh());
    await elapse(0);
    expect(again.value?.user.id).toBe('user-a');
    expect(server.revoked).toEqual([]);
  });

  it('with no answer to anything, ends after twice the limit', async () => {
    const { server, locks, tabs } = browser(1);
    tabs[0].adopt(server.signIn('user-a'));
    server.otherwise = { [REFRESH]: 'silent', '/v1/session': 'silent' };
    const call = outcome(tabs[0].refresh());
    await elapse(60_000);
    expect(call.ms).toBe(2 * LIMIT_MS + QUIET_MS);
    expect(locks.held).toBe(false);
    // The question alone ends at the limit.
    const asked = outcome(tabs[0].confirm());
    await elapse(60_000);
    expect(asked).toMatchObject({ value: 'unknown', ms: LIMIT_MS });
  });

  it('a failure that comes at once is still repeated once, within its own limit', async () => {
    const { server, tabs } = browser(1);
    tabs[0].adopt(server.signIn('user-a'));
    server.fates[REFRESH] = ['fails', 'silent'];
    const call = outcome(tabs[0].refresh());
    await elapse(60_000);
    expect(call).toMatchObject({ error: expect.any(NetworkError), ms: LIMIT_MS + QUIET_MS });
    expect(server.count(REFRESH)).toBe(2);
    expect(tabs[0].state?.user.id).toBe('user-a');
  });

  it('after the server rotated, ends the orphaned session on purpose, as for any lost answer', async () => {
    const { server, tabs } = browser(1);
    tabs[0].adopt(server.signIn('user-a'));
    server.fates[REFRESH] = ['lost'];
    const call = outcome(tabs[0].refresh());
    await elapse(LIMIT_MS);
    expect(call.value).toBeNull();
    expect(server.revoked).toEqual(['user-a']);
    expect(server.count(REFRESH)).toBe(2);
    expect(tabs[0].state).toBeNull();
  });

  it('that rotates only after it was given up: the next try is refused, and signs out safely', async () => {
    const { server, tabs } = browser(1);
    tabs[0].adopt(server.signIn('user-a'));
    server.fates[REFRESH] = ['silent'];
    const cookies = server.jar;
    outcome(tabs[0].refresh());
    await elapse(LIMIT_MS + QUIET_MS);
    // The request reaches the server at last; nobody receives its answer.
    await server.transport('POST', REFRESH, {});
    server.jar = cookies;
    const again = outcome(tabs[0].confirm());
    await elapse(0);
    expect(again.value).toBe('changed');
    expect(server.revoked).toEqual(['user-a']);
    expect(tabs[0].state).toBeNull();
  });

  it('keeps an unresolved operation, its account and its key for the next try', async () => {
    const { server, tabs } = browser(1);
    tabs[0].adopt(server.signIn('user-a'));
    server.expired = true;
    server.fates[REFRESH] = ['silent'];
    const operation = new PendingOperation<{ decision: string }>(() => 'web-1');
    const { key } = operation.prepare({ decision: 'approve' });
    const call = outcome(command(tabs[0], key));
    await elapse(60_000);
    expect(call.ms).toBe(LIMIT_MS + QUIET_MS);
    operation.failed(operationOutcome(call.error));
    expect(operation.unresolved).toEqual({ decision: 'approve' });
    const again = operation.prepare({ decision: 'reject' });
    expect(again).toEqual({ key: 'web-1', request: { decision: 'approve' } });
    const retried = outcome(command(tabs[0], again.key));
    await elapse(0);
    expect(retried.value).toEqual({ owner: 'user-a' });
    expect(server.commands).toEqual([{ user: 'user-a', key: 'web-1' }]);
  });
});

describe('several tabs', () => {
  it('waiting for a refresh that gets no answer do not send the same token again', async () => {
    const { server, tabs } = browser(3);
    const state = server.signIn('user-a');
    tabs[0].adopt(state);
    server.otherwise[REFRESH] = 'silent';
    const first = outcome(tabs[0].refresh());
    await elapse(1_000);
    const waiting = [outcome(tabs[1].refresh()), outcome(tabs[2].refresh())];
    await elapse(60_000);
    for (const call of [first, ...waiting]) expect(call.error).toBeInstanceOf(NetworkError);
    for (const call of waiting) expect(call.ms).toBeLessThanOrEqual(LIMIT_MS);
    expect(server.count(REFRESH)).toBe(1);
    // The connection is back: one refresh serves them all.
    server.otherwise = {};
    const again = tabs.map((tab) => outcome(tab.refresh()));
    await elapse(0);
    expect(new Set(again.map((call) => call.value?.csrf)).size).toBe(1);
    expect(server.count(REFRESH)).toBe(2);
    expect(server.most).toBe(1);
    expect(server.revoked).toEqual([]);
  });

  it('a tab granted the lock just after another gave up hears of it first, and sends nothing', async () => {
    const { server, tabs } = browser(2, 100);
    tabs[0].adopt(server.signIn('user-a'));
    server.fates[REFRESH] = ['silent'];
    const first = outcome(tabs[0].refresh());
    await elapse(LIMIT_MS - 500);
    const second = outcome(tabs[1].refresh());
    await elapse(60_000);
    expect(first.error).toBeInstanceOf(NetworkError);
    expect(second).toMatchObject({ error: expect.any(NetworkError), ms: 500 + QUIET_MS });
    expect(server.count(REFRESH)).toBe(1);
  });

  it('a lock another tab never frees fails the wait, sends nothing, and can be tried again', async () => {
    const { server, locks, tabs } = browser(1);
    tabs[0].adopt(server.signIn('user-a'));
    let free: () => void = () => undefined;
    void locks.request('tornaki-session-refresh', {}, () => new Promise<void>((resolve) => (free = resolve)));
    const [refresh, confirm] = [outcome(tabs[0].refresh()), outcome(tabs[0].confirm())];
    await elapse(60_000);
    expect(refresh.ms).toBe(LIMIT_MS);
    expect(refresh.error).toBeInstanceOf(NetworkError);
    expect(confirm).toMatchObject({ value: 'unknown', ms: LIMIT_MS });
    expect(server.sent).toEqual([]);
    free();
    const again = outcome(tabs[0].confirm());
    await elapse(0);
    expect(again.value).toBe('same');
  });
});

describe('an answer that comes after the account changed', () => {
  function held() {
    let open: () => void = () => undefined;
    const heldUntil = new Promise<void>((resolve) => (open = resolve));
    return { fate: { heldUntil }, open: () => open() };
  }
  for (const change of ['signed out', 'signed in as another', 'signed in again'] as const)
    for (const where of ['here', 'in another tab'] as const)
      it(`does not undo it, nor its cookies (${change} ${where})`, async () => {
        const { server, tabs } = browser(2);
        tabs[0].adopt(server.signIn('user-a'));
        const late = held();
        server.fates[REFRESH] = [late.fate];
        const refresh = outcome(tabs[0].refresh());
        await elapse(100);
        // The rotation is recorded; its answer is on its way.
        const actor = where === 'here' ? tabs[0] : tabs[1];
        let next: string | undefined;
        if (change === 'signed out') {
          server.jar = { ...(server.live[0] as Tokens) };
          await actor.signOut();
        } else {
          next = change === 'signed in again' ? 'user-a' : 'user-b';
          if (where === 'in another tab' && next === 'user-a') {
            // As a real sign-in there: first signed out, then in again.
            server.jar = { ...(server.live[0] as Tokens) };
            await actor.signOut();
          }
          actor.adopt(server.signIn(next));
        }
        const cookies = server.jar;
        const csrf = actor.state?.csrf;
        late.open();
        await elapse(60_000);
        expect(server.jar).toEqual(cookies);
        expect(refresh.value?.user.id).toBe(next);
        expect(tabs.slice(0, 2).map((tab) => tab.state?.csrf)).toEqual([csrf, csrf]);
      });

  it('a page still restoring does not replace the account that signed in meanwhile', async () => {
    const { server, tabs } = browser(1);
    server.signIn('user-a');
    const late = held();
    server.fates[REFRESH] = [late.fate];
    const restored = outcome(tabs[0].restore());
    await elapse(100);
    tabs[0].adopt(server.signIn('user-b'));
    late.open();
    await elapse(60_000);
    expect(restored.value?.user.id).toBe('user-b');
    expect(tabs[0].state?.user.id).toBe('user-b');
    expect(server.jar?.user).toBe('user-b');
  });
});

describe('what is a refusal, and what is not', () => {
  it('the API’s refusal ends the session at once', async () => {
    const { server, tabs } = browser(1);
    tabs[0].adopt(server.signIn('user-a'));
    server.signOut();
    const call = outcome(tabs[0].refresh());
    await elapse(0);
    expect(call).toMatchObject({ value: null, ms: 0 });
    expect(server.count(REFRESH)).toBe(1);
    expect(tabs[0].state).toBeNull();
  });

  it('a gateway’s 401 or 403 is not one: the account stays, and nothing is replayed', async () => {
    for (const status of [401, 403]) {
      const sent: string[] = [];
      const client = new SessionClient({
        transport: (_, path) => {
          sent.push(path);
          return Promise.resolve({ status, body: {} });
        },
      });
      client.adopt({ csrf: 'c1', user: { id: 'user-a', displayName: null } });
      const call = outcome(client.refresh());
      await elapse(0);
      expect(call.error).toBeInstanceOf(NetworkError);
      expect(client.state?.user.id).toBe('user-a');
      expect(sent).toEqual([REFRESH, '/v1/session']);
    }
  });

  it('a page that could not restore its session is not signed out, and restores it when asked again', async () => {
    const { server, tabs } = browser(1);
    server.signIn('user-a');
    server.otherwise = { [REFRESH]: 'silent', '/v1/session': 'silent' };
    const first = outcome(tabs[0].restore());
    await elapse(60_000);
    expect(first.error).toBeInstanceOf(NetworkError);
    expect(first.ms).toBeLessThanOrEqual(2 * LIMIT_MS + QUIET_MS + 5);
    server.otherwise = {};
    const again = outcome(tabs[0].restore());
    await elapse(5);
    expect(again.value?.user.id).toBe('user-a');
    expect(server.revoked).toEqual([]);
  });
});

describe('a resumed page', () => {
  it('stays hidden while a refresh is not answered, and Try again shows it once the connection is back', async () => {
    const { server, tabs } = browser(1);
    tabs[0].adopt(server.signIn('user-a'));
    server.expired = true;
    server.otherwise[REFRESH] = 'silent';
    const shown: Presence[] = [];
    const presence = new AccountPresence(
      () => tabs[0].confirm(),
      (next) => shown.push(next),
      10_000,
    );
    presence.hide();
    void presence.resume();
    await elapse(LIMIT_MS + QUIET_MS - 1);
    expect(new Set(shown)).toEqual(new Set(['checking']));
    await elapse(1);
    expect(shown.at(-1)).toBe('unconfirmed');
    expect(shown).not.toContain('confirmed');
    server.otherwise = {};
    void presence.resume();
    await elapse(0);
    expect(shown.at(-1)).toBe('confirmed');
    expect(server.count(REFRESH)).toBe(2);
  });
});

describe('the browser’s own request', () => {
  /** A real `Response` whose headers came and whose body never ends, unless it is given up. */
  const endless = (status: number, signal: AbortSignal | null | undefined) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"code":'));
          signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        },
      }),
      { status },
    );
  for (const status of [200, 401])
    it(`a ${status} whose body never ends is given up, and is not taken for an answer`, async () => {
      let refreshes = 0;
      vi.stubGlobal('BroadcastChannel', undefined);
      vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
        if (!url.endsWith(REFRESH))
          return Promise.resolve(new Response('{"userId":"user-a"}', { status: 200 }));
        refreshes += 1;
        if (refreshes === 1) return Promise.resolve(endless(status, init.signal));
        return Promise.resolve(
          new Response('{"csrfToken":"c2","user":{"id":"user-a","displayName":null}}', { status: 200 }),
        );
      });
      const client = browserSessionClient(`http://api-${status}.invalid`);
      client.adopt({ csrf: 'c1', user: { id: 'user-a', displayName: null } });
      const call = outcome(client.refresh());
      await elapse(60_000);
      expect(call).toMatchObject({ error: expect.any(NetworkError), ms: LIMIT_MS + QUIET_MS });
      expect(client.state?.csrf).toBe('c1');
      const again = outcome(client.refresh());
      await elapse(0);
      expect(again.value?.csrf).toBe('c2');
      expect(refreshes).toBe(2);
    });
});
