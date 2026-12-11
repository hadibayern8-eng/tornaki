/**
 * Mobile session refresh (docs/decisions/0005-identity-sessions-and-phone-verification.md,
 * section 5). Kept free of React Native imports so it runs in unit tests.
 *
 * The API treats any second use of a rotated refresh token as a replay and ends the session,
 * with no grace period, so the app never sends two refreshes for one token:
 * - Single flight: every caller in the app shares one refresh until it settles, and the new
 *   tokens are written to secure storage before any caller continues.
 * - Lost responses: after a network error or 5xx the app cannot know whether the server
 *   rotated. It asks GET /v1/session with the access token it holds. If that token still
 *   works (or only expired), the server did not rotate and one retry is safe. If it is no
 *   longer recognized, a rotation happened whose response never arrived: the session cannot
 *   continue on this device, so the old refresh token is sent once on purpose, which makes
 *   the server revoke the orphaned session, and the app signs out.
 */

export interface StoredSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  displayName: string | null;
}

export interface HttpResponse {
  status: number;
  body: unknown;
}

/** One API call. Throws when nothing came back (network failure). */
export type Http = (
  method: string,
  path: string,
  options: { body?: unknown; token?: string },
) => Promise<HttpResponse>;

export interface RefresherDeps {
  http: Http;
  load(): Promise<StoredSession | null>;
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

export type RefreshOutcome =
  | { kind: 'ok'; session: StoredSession }
  | { kind: 'signed_out' }
  /** Not known yet (offline). The stored session is kept; try again later. */
  | { kind: 'unavailable' };

type Attempt =
  { kind: 'ok'; accessToken: string; refreshToken: string } | { kind: 'rejected' } | { kind: 'ambiguous' };

export interface SessionRefresher {
  refresh(): Promise<RefreshOutcome>;
}

export function createSessionRefresher(deps: RefresherDeps): SessionRefresher {
  let inflight: Promise<RefreshOutcome> | null = null;

  async function attempt(refreshToken: string): Promise<Attempt> {
    let response: HttpResponse;
    try {
      response = await deps.http('POST', '/v1/auth/sessions/refresh', { body: { refreshToken } });
    } catch {
      return { kind: 'ambiguous' };
    }
    if (response.status === 200) {
      const body = response.body as { accessToken?: unknown; refreshToken?: unknown };
      return typeof body.accessToken === 'string' && typeof body.refreshToken === 'string'
        ? { kind: 'ok', accessToken: body.accessToken, refreshToken: body.refreshToken }
        : { kind: 'ambiguous' };
    }
    if (response.status === 401 || response.status === 403) return { kind: 'rejected' };
    return { kind: 'ambiguous' };
  }

  async function probe(accessToken: string): Promise<'usable' | 'unrecognized' | 'unknown'> {
    try {
      const response = await deps.http('GET', '/v1/session', { token: accessToken });
      if (response.status === 200) return 'usable';
      if (response.status === 401) {
        return (response.body as { code?: string } | null)?.code === 'session_expired'
          ? 'usable'
          : 'unrecognized';
      }
      return 'unknown';
    } catch {
      return 'unknown';
    }
  }

  async function accept(
    stored: StoredSession,
    result: Extract<Attempt, { kind: 'ok' }>,
  ): Promise<RefreshOutcome> {
    const session = { ...stored, accessToken: result.accessToken, refreshToken: result.refreshToken };
    await deps.save(session);
    return { kind: 'ok', session };
  }

  async function signOut(): Promise<RefreshOutcome> {
    await deps.clear();
    return { kind: 'signed_out' };
  }

  async function run(): Promise<RefreshOutcome> {
    const stored = await deps.load();
    if (!stored) return { kind: 'signed_out' };
    const first = await attempt(stored.refreshToken);
    if (first.kind === 'ok') return accept(stored, first);
    if (first.kind === 'rejected') return signOut();

    const state = await probe(stored.accessToken);
    if (state === 'usable') {
      const second = await attempt(stored.refreshToken);
      if (second.kind === 'ok') return accept(stored, second);
      if (second.kind === 'rejected') return signOut();
      return { kind: 'unavailable' };
    }
    if (state === 'unrecognized') {
      // Revoke the orphaned rotation on purpose, then sign out.
      await attempt(stored.refreshToken);
      return signOut();
    }
    return { kind: 'unavailable' };
  }

  return {
    refresh() {
      inflight ??= run().finally(() => {
        inflight = null;
      });
      return inflight;
    },
  };
}
