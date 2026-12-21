import { describe, expect, it } from 'vitest';
import {
  NetworkError,
  SessionClient,
  type ChannelLike,
  type LockManagerLike,
  type Transport,
  type TransportResponse,
} from '../lib/session-client';

/**
 * The web session client against a scripted browser and server. The "browser" is a shared
 * cookie jar (as every tab of one profile shares cookies); the server applies the API's strict
 * rule that any second use of a rotated refresh token revokes the session.
 */
class Browser {
  jar = { access: 'tka_0', refresh: 'tkr_0' };
}

class StrictServer {
  current = { access: 'tka_0', refresh: 'tkr_0', csrf: 'tkc_0' };
  retired = new Set<string>();
  revoked = false;
  generation = 0;
  refreshCalls = 0;
  loseNextResponseAfterCommit = false;
  failNextBeforeServer = false;

  transportFor(browser: Browser): Transport {
    return async (method, path, { csrf }): Promise<TransportResponse> => {
      // Like a browser, cookies are attached when the request is sent.
      const sent = { ...browser.jar };
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (path === '/v1/session' && method === 'GET') {
        if (this.revoked || sent.access !== this.current.access)
          return { status: 401, body: { code: 'unauthenticated' } };
        return { status: 200, body: { userId: 'user-a' } };
      }
      if (path === '/v1/session' && method === 'DELETE') {
        if (this.revoked || sent.access !== this.current.access)
          return { status: 401, body: { code: 'unauthenticated' } };
        if (csrf !== this.current.csrf) return { status: 403, body: { code: 'csrf_rejected' } };
        this.revoked = true;
        return { status: 204, body: {} };
      }
      if (path === '/v1/auth/sessions/refresh') {
        if (this.failNextBeforeServer) {
          this.failNextBeforeServer = false;
          throw new NetworkError();
        }
        this.refreshCalls += 1;
        const presented = sent.refresh;
        if (this.revoked) return { status: 401, body: { code: 'unauthenticated' } };
        if (this.retired.has(presented)) {
          this.revoked = true;
          return { status: 401, body: { code: 'unauthenticated' } };
        }
        if (presented !== this.current.refresh) return { status: 401, body: { code: 'unauthenticated' } };
        this.retired.add(presented);
        this.generation += 1;
        const g = this.generation;
        this.current = { access: `tka_${g}`, refresh: `tkr_${g}`, csrf: `tkc_${g}` };
        if (this.loseNextResponseAfterCommit) {
          // The connection drops before the response (and its Set-Cookie) arrives.
          this.loseNextResponseAfterCommit = false;
          throw new NetworkError();
        }
        browser.jar = { access: this.current.access, refresh: this.current.refresh };
        return {
          status: 200,
          body: { csrfToken: this.current.csrf, user: { id: 'user-a', displayName: 'Synthetic Owner A' } },
        };
      }
      return { status: 404, body: {} };
    };
  }
}

/** One lock for the whole "browser", like navigator.locks across tabs of one origin. */
class Locks implements LockManagerLike {
  #tail: Promise<unknown> = Promise.resolve();
  request<T>(_name: string, _options: object, callback: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(callback, callback);
    this.#tail = run.catch(() => undefined);
    return run;
  }
}

/** A BroadcastChannel hub: a message reaches every other tab, not the sender. */
class Hub {
  members = new Set<FakeChannel>();
  channel(): FakeChannel {
    const channel = new FakeChannel(this);
    this.members.add(channel);
    return channel;
  }
}

class FakeChannel implements ChannelLike {
  listeners: ((event: { data: unknown }) => void)[] = [];
  constructor(private readonly hub: Hub) {}
  postMessage(message: unknown): void {
    for (const member of this.hub.members) {
      if (member === this) continue;
      queueMicrotask(() =>
        member.listeners.forEach((listener) => listener({ data: structuredClone(message) })),
      );
    }
  }
  addEventListener(_type: 'message', listener: (event: { data: unknown }) => void): void {
    this.listeners.push(listener);
  }
  close(): void {
    this.hub.members.delete(this);
  }
}

function tabs(count: number, options: { locks?: boolean } = {}) {
  const server = new StrictServer();
  const browser = new Browser();
  const hub = new Hub();
  const locks = options.locks === false ? null : new Locks();
  const clients = Array.from(
    { length: count },
    () =>
      new SessionClient({
        transport: server.transportFor(browser),
        locks,
        channel: hub.channel(),
        peerWaitMs: 30,
      }),
  );
  return { server, browser, clients };
}

describe('web session client', () => {
  it('restores the session and a working CSRF token after a reload', async () => {
    const { server, clients } = tabs(1);
    const [tab] = clients;
    const restored = await tab?.restore();
    expect(restored?.csrf).toBe(server.current.csrf);
    await tab?.signOut();
    expect(server.revoked).toBe(true);
  });

  it('shares one refresh among simultaneous callers in a tab', async () => {
    const { server, clients } = tabs(1);
    const [tab] = clients;
    const results = await Promise.all(Array.from({ length: 5 }, () => tab?.refresh()));
    expect(server.refreshCalls).toBe(1);
    expect(server.revoked).toBe(false);
    expect(new Set(results.map((result) => result?.csrf))).toEqual(new Set([server.current.csrf]));
  });

  it('serializes refreshes across tabs: a tab that waited uses the other tab’s result', async () => {
    const { server, clients } = tabs(3);
    await Promise.all(clients.map((tab) => tab.refresh()));
    expect(server.revoked).toBe(false);
    expect(server.refreshCalls).toBe(1);
    for (const tab of clients) expect(tab.state?.csrf).toBe(server.current.csrf);
  });

  it('several tabs reloading at once all end up signed in with the current CSRF token', async () => {
    const { server, clients } = tabs(4);
    await Promise.all(clients.map((tab) => tab.restore()));
    expect(server.revoked).toBe(false);
    for (const tab of clients) expect(tab.state?.csrf).toBe(server.current.csrf);
    await clients[2]?.signOut();
    expect(server.revoked).toBe(true);
  });

  it('a reloaded tab takes the session from an open tab without refreshing', async () => {
    const { server, clients } = tabs(2);
    const [open, reloaded] = clients;
    await open?.refresh();
    const calls = server.refreshCalls;
    expect((await reloaded?.restore())?.csrf).toBe(server.current.csrf);
    expect(server.refreshCalls).toBe(calls);
  });

  it('recovers from a stale CSRF token with one coordinated refresh', async () => {
    const { server, clients } = tabs(1);
    const [tab] = clients;
    await tab?.refresh();
    // Another device or a missed broadcast rotated the CSRF token.
    server.current.csrf = 'tkc_elsewhere';
    await tab?.request('GET', '/v1/session');
    await tab?.signOut();
    expect(server.revoked).toBe(true);
  });

  it('retries safely when the refresh never reached the server', async () => {
    const { server, clients } = tabs(1);
    server.failNextBeforeServer = true;
    expect((await clients[0]?.refresh())?.csrf).toBe(server.current.csrf);
    expect(server.revoked).toBe(false);
  });

  it('after a response lost post-rotation, revokes the orphaned session on purpose and signs out', async () => {
    const { server, clients } = tabs(1);
    const changes: unknown[] = [];
    clients[0]?.subscribe((state) => changes.push(state));
    server.loseNextResponseAfterCommit = true;
    expect(await clients[0]?.refresh()).toBeNull();
    expect(server.revoked).toBe(true);
    expect(changes.at(-1)).toBeNull();
  });

  it('signing out in one tab signs out the others', async () => {
    const { clients } = tabs(2);
    await clients[0]?.restore();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(clients[1]?.state).not.toBeNull();
    await clients[0]?.signOut();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(clients[1]?.state).toBeNull();
  });

  it('without the cross-tab lock, two tabs refreshing at once end the session (what the lock prevents)', async () => {
    const { server, clients } = tabs(2, { locks: false });
    await Promise.all(clients.map((tab) => tab.refresh()));
    expect(server.revoked).toBe(true);
  });
});
