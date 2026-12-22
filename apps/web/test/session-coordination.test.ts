import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LIMIT_MS,
  NetworkError,
  SessionClient,
  type ChannelLike,
  type LockManagerLike,
  type SessionState,
  type Transport,
} from '../lib/session-client';

/**
 * Owner decision 53, P04-21: a tab waiting for the refresh lock must learn that the tab before it gave up
 * an unanswered refresh even when the BroadcastChannel notification arrives late or never, so that it does
 * not send the same refresh token while the given-up request may still reach the server. Time, the lock
 * queue, notification delivery and shared storage are all controlled; the server applies the API's replay
 * rule (a second use of a rotated refresh token ends the session). No real token is involved.
 */
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
beforeEach(() => {
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(new DOMException('late', 'TimeoutError')), ms);
    return limit.signal;
  });
});
const REFRESH = '/v1/auth/sessions/refresh';
const elapse = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/**
 * The server and the browser's shared cookies. `silent`: the request never reaches the server. `late`: it
 * reaches the server only when the test lets it, long after the browser gave it up (scenario F).
 */
class Server {
  jar: { user: string; refresh: string; access: string } | null = null;
  current = new Map<string, string>();
  rotated = new Set<string>();
  /** The refresh token each refresh request carried, in order. */
  presented: string[] = [];
  revoked: string[] = [];
  rotations = 0;
  fates: ('silent' | 'late' | 'passes')[] = [];
  /** The access token has expired: the session question answers `session_expired`. */
  expired = false;
  late: (() => void)[] = [];
  #n = 0;

  signIn(user: string): SessionState {
    const n = (this.#n += 1);
    this.jar = { user, refresh: `r${n}`, access: `a${n}` };
    this.current.set(user, `r${n}`);
    return { csrf: `c${n}`, user: { id: user, displayName: null } };
  }

  /** The server's own refresh: rotates once per token; a rotated token presented again ends the session. */
  #refresh(token: string) {
    if (this.rotated.has(token)) {
      const user = [...this.current.entries()].find(([, live]) => live !== '')?.[0] ?? '';
      this.current.set(user, '');
      this.revoked.push(user);
      return null;
    }
    const user = [...this.current.entries()].find(([, live]) => live === token)?.[0];
    if (!user) return null;
    this.rotated.add(token);
    this.rotations += 1;
    const n = (this.#n += 1);
    this.current.set(user, `r${n}`);
    return { user, refresh: `r${n}`, access: `a${n}`, csrf: `c${n}` };
  }

  transport: Transport = async (method, path, { signal }) => {
    if (path === REFRESH) {
      const token = this.jar?.refresh ?? '';
      this.presented.push(token);
      const fate = this.fates.shift() ?? 'passes';
      if (fate !== 'passes') {
        if (fate === 'late') this.late.push(() => void this.#refresh(token));
        await new Promise<void>((_, reject) =>
          signal?.addEventListener('abort', () => reject(new NetworkError()), { once: true }),
        );
      }
      const next = this.#refresh(token);
      if (!next) return { status: 401, body: { code: 'unauthenticated' } };
      this.jar = next;
      this.expired = false;
      return { status: 200, body: { csrfToken: next.csrf, user: { id: next.user, displayName: null } } };
    }
    if (path === '/v1/session') {
      if (this.expired) return { status: 401, body: { code: 'session_expired' } };
      const live = this.jar && this.current.get(this.jar.user) === this.jar.refresh;
      return live
        ? { status: 200, body: { userId: this.jar?.user } }
        : { status: 401, body: { code: 'unauthenticated' } };
    }
    return { status: 200, body: {} };
  };
}

/** One queue for the browser, as Web Locks are. */
class Locks implements LockManagerLike {
  #tail: Promise<unknown> = Promise.resolve();
  request<T>(_: string, { signal }: { signal?: AbortSignal }, work: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const giveUp = () => reject(signal?.reason as Error);
      signal?.addEventListener('abort', giveUp, { once: true });
      this.#tail = this.#tail.then(async () => {
        if (signal?.aborted) return;
        signal?.removeEventListener('abort', giveUp);
        await work().then(resolve, reject);
      });
    });
  }
}

/** Origin storage shared by every tab; `broken` throws on every use (storage unavailable). */
class Storage {
  items = new Map<string, string>();
  writes: { key: string; value: string }[] = [];
  broken = false;
  getItem(key: string) {
    if (this.broken) throw new Error('SecurityError');
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.broken) throw new Error('QuotaExceededError');
    this.writes.push({ key, value });
    this.items.set(key, value);
  }
  removeItem(key: string) {
    if (this.broken) throw new Error('SecurityError');
    this.items.delete(key);
  }
}

/** `delays[i]`: how late tab i hears notifications (null: never). */
function browser(delays: (number | null)[], storage = new Storage()) {
  const server = new Server();
  const locks = new Locks();
  const listeners: ((event: { data: unknown }) => void)[][] = delays.map(() => []);
  const channel = (index: number): ChannelLike => ({
    postMessage: (message) =>
      listeners.forEach((own, other) => {
        if (other === index) return;
        const delay = delays[other];
        if (delay === null) return;
        const deliver = () => own.forEach((listener) => listener({ data: structuredClone(message) }));
        if (delay === 0) deliver();
        else setTimeout(deliver, delay);
      }),
    addEventListener: (_, listener) => void listeners[index]?.push(listener),
    close: () => undefined,
  });
  const tabs = delays.map(
    (_, index) =>
      new SessionClient({
        transport: server.transport,
        locks,
        channel: channel(index),
        peerWaitMs: 5,
        shared: storage,
      } as ConstructorParameters<typeof SessionClient>[0]),
  );
  return { server, storage, tabs, channels: delays.map((_, index) => channel(index)) };
}

function outcome<T>(work: Promise<T>) {
  const result: { value?: T; error?: unknown; done: boolean } = { done: false };
  void work
    .then(
      (value) => (result.value = value),
      (error: unknown) => (result.error = error),
    )
    .finally(() => (result.done = true));
  return result;
}

/**
 * Tab 0 refreshes and gets no answer; tab 1 asks for a refresh five seconds later and waits for the lock,
 * so that it is still waiting, inside its own 8-second wait, when tab 0 gives up and frees the lock (the
 * order of CI run 51109045511).
 */
async function givenUpWhileWaiting(delays: (number | null)[], fate: 'silent' | 'late', storage?: Storage) {
  const b = browser(delays, storage);
  b.tabs[0]?.adopt(b.server.signIn('user-a'));
  b.server.fates.push(fate);
  const first = outcome((b.tabs[0] as SessionClient).refresh());
  await elapse(5_000);
  const waiting = outcome((b.tabs[1] as SessionClient).refresh());
  await elapse(30_000);
  return { ...b, first, waiting };
}

describe('P04-21: a tab waiting for the lock learns of a given-up refresh without the notification', () => {
  for (const [name, delay] of [
    ['B: the notification arrives late (1.5 s, after the lock)', 1_500],
    ['C: the notification never arrives', null],
    ['G: the waiting tab is suspended and hears nothing until long after', 60_000],
  ] as const)
    it(`${name}: the same token is not sent again`, async () => {
      const { server, first, waiting } = await givenUpWhileWaiting([0, delay], 'silent');
      expect(first.error).toBeInstanceOf(NetworkError);
      expect(waiting.error).toBeInstanceOf(NetworkError);
      expect(server.presented).toEqual(['r1']);
      expect(server.revoked).toEqual([]);
    });

  it('A: with the notification on time, as before', async () => {
    const { server, waiting } = await givenUpWhileWaiting([0, 0], 'silent');
    expect(waiting.error).toBeInstanceOf(NetworkError);
    expect(server.presented).toEqual(['r1']);
  });

  it('F: the given-up request reaches the server later; nobody presented its token meanwhile, so nothing is revoked', async () => {
    const { server, tabs, waiting } = await givenUpWhileWaiting([0, 1_500], 'late');
    expect(waiting.error).toBeInstanceOf(NetworkError);
    // The delayed original arrives and rotates the session the browser never heard about.
    server.late.shift()?.();
    expect(server.rotations).toBe(1);
    expect(server.revoked).toEqual([]);
    // The person's next try: the browser's cookies are no longer the session's; the orphaned session is
    // ended on purpose and the page signs out (the approved contract), with no second rotation first.
    const again = outcome((tabs[1] as SessionClient).refresh());
    await elapse(30_000);
    expect(again.value).toBeNull();
    expect(server.presented).toEqual(['r1', 'r1']);
    expect(server.revoked).toEqual(['user-a']);
  });

  it('a session question begun before the give-up, answered after it, does not lead to the same token', async () => {
    // The order of the browser journey: the second tab returns from the background, asks whose session
    // it is (under the lock, behind the first tab's refresh), hears "expired", and would refresh.
    const b = browser([0, null]);
    const signedIn = b.server.signIn('user-a');
    for (const tab of b.tabs) tab.adopt(signedIn);
    b.server.expired = true;
    b.server.fates.push('silent');
    const first = outcome((b.tabs[0] as SessionClient).refresh());
    await elapse(5_000);
    const question = outcome((b.tabs[1] as SessionClient).confirm());
    await elapse(30_000);
    expect(first.error).toBeInstanceOf(NetworkError);
    expect(question.value).toBe('unknown');
    expect(b.server.presented).toEqual(['r1']);
    // The person's Try again asks anew and recovers with one refresh.
    const again = outcome((b.tabs[1] as SessionClient).confirm());
    await elapse(0);
    expect(again.value).toBe('same');
    expect(b.server.presented).toEqual(['r1', 'r1']);
    expect(b.server.revoked).toEqual([]);
  });

  it('a same-account message that reaches the refreshing tab meanwhile does not hide its give-up (CI run 51158662641)', async () => {
    // Tab 0 refreshes and gets no answer; meanwhile it hears its own account's state (a late echo from a
    // tab whose notifications are slow). Tab 1 hears nothing and waits for the lock.
    const b = browser([0, null]);
    const signedIn = b.server.signIn('user-a');
    for (const tab of b.tabs) tab.adopt(signedIn);
    b.server.fates.push('silent');
    const first = outcome((b.tabs[0] as SessionClient).refresh());
    await elapse(2_000);
    b.channels[1]?.postMessage({ type: 'session', state: signedIn });
    await elapse(3_000);
    const waiting = outcome((b.tabs[1] as SessionClient).refresh());
    await elapse(30_000);
    expect(first.done).toBe(true);
    expect(waiting.error).toBeInstanceOf(NetworkError);
    expect(b.server.presented).toEqual(['r1']);
    expect(b.storage.items.size).toBe(1);
  });

  it('no lasting lock-out: a refresh asked for after the give-up is sent and succeeds', async () => {
    const { server, tabs } = await givenUpWhileWaiting([0, null], 'silent');
    const later = outcome((tabs[1] as SessionClient).refresh());
    await elapse(0);
    expect(later.value?.user.id).toBe('user-a');
    const fromFirst = outcome((tabs[0] as SessionClient).refresh());
    await elapse(0);
    expect(fromFirst.value?.user.id).toBe('user-a');
    expect(server.presented).toEqual(['r1', 'r1', 'r2']);
    expect(server.revoked).toEqual([]);
  });

  it('stores only a random marker and the time, never a token; cleared at sign-out', async () => {
    const { storage, tabs } = await givenUpWhileWaiting([0, null], 'silent');
    expect(storage.writes).toHaveLength(1);
    const [write] = storage.writes;
    expect(write?.key).toBe('tornaki.session.refresh-unanswered.v1');
    expect(Object.keys(JSON.parse(write?.value as string)).sort()).toEqual(['at', 'id']);
    const marker = JSON.parse(write?.value as string) as { id: string; at: string };
    // A random ID and an instant: no token, CSRF secret or account.
    expect(marker.id).toMatch(/^[0-9a-f-]{36}$|^[0-9a-z]+-[0-9a-z]+$/);
    expect(Number.isNaN(Date.parse(marker.at))).toBe(false);
    for (const secret of ['r1', 'a1', 'c1', 'user-a']) expect(Object.values(marker)).not.toContain(secret);
    tabs[0]?.adopt({ csrf: 'c9', user: { id: 'user-b', displayName: null } });
    expect(storage.items.size).toBe(0);
  });

  it('with storage unavailable, the client still works and falls back to the notification', async () => {
    const storage = new Storage();
    storage.broken = true;
    const onTime = await givenUpWhileWaiting([0, 0], 'silent', storage);
    expect(onTime.waiting.error).toBeInstanceOf(NetworkError);
    expect(onTime.server.presented).toEqual(['r1']);
    const ok = outcome((onTime.tabs[1] as SessionClient).refresh());
    await elapse(0);
    expect(ok.value?.user.id).toBe('user-a');
  });

  it('waits stay bounded: the waiting tab ends within the limit after the lock is freed', async () => {
    const { first, waiting } = await givenUpWhileWaiting([0, null], 'silent');
    expect(first.done && waiting.done).toBe(true);
    expect(LIMIT_MS).toBe(8_000);
  });
});
