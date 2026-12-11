import { describe, expect, it } from 'vitest';
import { createSessionRefresher, type Http, type HttpResponse, type StoredSession } from '../src/refresh';

/**
 * Mobile single-flight refresh against a scripted server that applies the API's strict rule:
 * any second use of a rotated refresh token revokes the session.
 */
class StrictServer {
  current = 'tkr_0';
  access = 'tka_0';
  retired = new Set<string>();
  revoked = false;
  generation = 0;
  refreshCalls = 0;
  /** Lose the response of the next refresh after the server has applied it. */
  loseNextResponseAfterCommit = false;
  /** Fail the next refresh before it reaches the server. */
  failNextBeforeServer = false;

  http: Http = async (method, path, { body, token }) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (method === 'GET' && path === '/v1/session') {
      if (this.revoked || token !== this.access) return { status: 401, body: { code: 'unauthenticated' } };
      return { status: 200, body: {} };
    }
    if (method === 'POST' && path === '/v1/auth/sessions/refresh') {
      if (this.failNextBeforeServer) {
        this.failNextBeforeServer = false;
        throw new Error('network');
      }
      this.refreshCalls += 1;
      const presented = (body as { refreshToken: string }).refreshToken;
      if (this.revoked) return { status: 401, body: { code: 'unauthenticated' } };
      if (this.retired.has(presented)) {
        this.revoked = true;
        return { status: 401, body: { code: 'unauthenticated' } };
      }
      if (presented !== this.current) return { status: 401, body: { code: 'unauthenticated' } };
      this.retired.add(presented);
      this.generation += 1;
      this.current = `tkr_${this.generation}`;
      this.access = `tka_${this.generation}`;
      const response: HttpResponse = {
        status: 200,
        body: { accessToken: this.access, refreshToken: this.current },
      };
      if (this.loseNextResponseAfterCommit) {
        this.loseNextResponseAfterCommit = false;
        throw new Error('connection reset');
      }
      return response;
    }
    return { status: 404, body: {} };
  };
}

function setup(server = new StrictServer()) {
  let stored: StoredSession | null = {
    sessionId: 's-1',
    accessToken: server.access,
    refreshToken: server.current,
    displayName: 'Synthetic Customer 1',
  };
  const refresher = createSessionRefresher({
    http: server.http,
    load: async () => stored,
    save: async (session) => {
      stored = session;
    },
    clear: async () => {
      stored = null;
    },
  });
  return { server, refresher, stored: () => stored };
}

describe('mobile session refresh', () => {
  it('shares one refresh among simultaneous callers, so the session survives', async () => {
    const { server, refresher, stored } = setup();
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => refresher.refresh()));
    expect(server.refreshCalls).toBe(1);
    expect(server.revoked).toBe(false);
    expect(outcomes.every((outcome) => outcome.kind === 'ok')).toBe(true);
    expect(stored()?.refreshToken).toBe(server.current);
  });

  it('refreshes again later with the token the previous refresh stored', async () => {
    const { server, refresher, stored } = setup();
    await refresher.refresh();
    await refresher.refresh();
    expect(server.refreshCalls).toBe(2);
    expect(server.revoked).toBe(false);
    expect(stored()?.refreshToken).toBe('tkr_2');
  });

  it('without single flight the same calls would end the session (the server rule it protects against)', async () => {
    const server = new StrictServer();
    const token = server.current;
    await Promise.all([
      server.http('POST', '/v1/auth/sessions/refresh', { body: { refreshToken: token } }),
      server.http('POST', '/v1/auth/sessions/refresh', { body: { refreshToken: token } }),
    ]);
    expect(server.revoked).toBe(true);
  });

  it('retries safely when the request never reached the server', async () => {
    const { server, refresher, stored } = setup();
    server.failNextBeforeServer = true;
    expect((await refresher.refresh()).kind).toBe('ok');
    expect(server.revoked).toBe(false);
    expect(stored()?.refreshToken).toBe(server.current);
  });

  it('after a response lost post-rotation, revokes the orphaned session on purpose and signs out', async () => {
    const { server, refresher, stored } = setup();
    server.loseNextResponseAfterCommit = true;
    expect(await refresher.refresh()).toEqual({ kind: 'signed_out' });
    // The tokens the server issued but the device never received are dead too.
    expect(server.revoked).toBe(true);
    expect(stored()).toBeNull();
  });

  it('keeps the stored session when the outcome is unknown (offline)', async () => {
    const server = new StrictServer();
    const offline: Http = async () => {
      throw new Error('offline');
    };
    const { refresher, stored } = setup(Object.assign(server, { http: offline }));
    expect(await refresher.refresh()).toEqual({ kind: 'unavailable' });
    expect(stored()).not.toBeNull();
  });

  it('signs out when the server rejects the refresh token', async () => {
    const { server, refresher, stored } = setup();
    server.revoked = true;
    expect(await refresher.refresh()).toEqual({ kind: 'signed_out' });
    expect(stored()).toBeNull();
  });
});
