import { afterEach, beforeEach, vi } from 'vitest';
import {
  NetworkError,
  SessionClient,
  type ChannelLike,
  type LockManagerLike,
  type SessionState,
  type Transport,
} from '../../lib/session-client';

/**
 * Several tabs of one browser for the session client: the time, the lock queue, notification delivery and
 * shared storage are controlled, and the server applies the API's replay rule. No real token is involved.
 */
/** Fake time, and `AbortSignal.timeout` on it. Call once at the top of a test file. */
export function useFakeTime() {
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
}
export const REFRESH = '/v1/auth/sessions/refresh';
export const elapse = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/**
 * The server and the browser's shared cookies. `silent`: the request never reaches the server. `late`: it
 * reaches the server only when the test lets it, long after the browser gave it up (scenario F).
 */
export class Server {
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
  /** Holds the answer to the session question until it resolves. */
  probe: Promise<void> | null = null;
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
      const expired = this.expired;
      const probe = this.probe;
      this.probe = null;
      if (probe) await probe;
      if (expired) return { status: 401, body: { code: 'session_expired' } };
      const live = this.jar && this.current.get(this.jar.user) === this.jar.refresh;
      return live
        ? { status: 200, body: { userId: this.jar?.user } }
        : { status: 401, body: { code: 'unauthenticated' } };
    }
    return { status: 200, body: {} };
  };
}

/** One queue for the browser, as Web Locks are. */
export class Locks implements LockManagerLike {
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
export class Storage {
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

/**
 * `delays[i]`: how late tab i hears notifications (null: never; 'held': only when the test calls `hear`).
 * `channels: false`: a browser without BroadcastChannel.
 */
export function browser(
  delays: (number | null | 'held')[],
  storage = new Storage(),
  options: { channels?: boolean } = {},
) {
  const server = new Server();
  const locks = new Locks();
  const listeners: ((event: { data: unknown }) => void)[][] = delays.map(() => []);
  const held: unknown[][] = delays.map(() => []);
  /** Tab `index` now hears a notification that was held for it. */
  const hear = (index: number, message: unknown) =>
    listeners[index]?.forEach((listener) => listener({ data: structuredClone(message) }));
  const channel = (index: number): ChannelLike => ({
    postMessage: (message) =>
      listeners.forEach((own, other) => {
        if (other === index) return;
        const delay = delays[other];
        if (delay === null || delay === undefined) return;
        if (delay === 'held') return void held[other]?.push(structuredClone(message));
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
        channel: options.channels === false ? null : channel(index),
        peerWaitMs: 5,
        shared: storage,
      } as ConstructorParameters<typeof SessionClient>[0]),
  );
  return { server, storage, tabs, held, hear, channels: delays.map((_, index) => channel(index)) };
}

export function outcome<T>(work: Promise<T>) {
  const result: { value?: T; error?: unknown; done: boolean } = { done: false };
  void work
    .then(
      (value) => (result.value = value),
      (error: unknown) => (result.error = error),
    )
    .finally(() => (result.done = true));
  return result;
}
