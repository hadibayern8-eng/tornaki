import type { Http, StoredSession } from '../../src/refresh';
import type { ApiCall } from '../../src/sign-in-flow';
import { NO_CONTENT } from '../../src/transport';
import { gate, type Gate } from './controls';

/**
 * A scripted API with the server's strict session rules (apps/api/src/auth/session.service.ts):
 * each refresh rotates both tokens; presenting any rotated-away refresh token revokes the session
 * (`refresh_reuse`); DELETE /v1/session needs a live, unexpired access token; an access token that
 * was rotated away, or whose session ended, is answered `unauthenticated`, exactly like one whose
 * session was revoked. Synthetic tokens only.
 */
export interface ServerSession {
  id: string;
  access: string;
  refresh: string;
  rotations: number;
  retired: Set<string>;
  revoked: null | 'sign_out' | 'refresh_reuse' | 'method_removed';
  accessExpired: boolean;
  /**
   * The session reached `SESSION_POLICY.maxRefreshes`: the API refuses its refresh token with 401
   * `unauthenticated` and leaves the session open, its access token valid until it expires (ST-05).
   */
  atRefreshLimit: boolean;
}

type Reply = { status: number; body: unknown };
/** For `FakeApi.data`: an answer with a status of its own. Without one, what is known is answered with 200. */
export class Answer {
  constructor(
    readonly status: number,
    readonly body: object = {},
  ) {}
}
type HoldPoint = 'before' | 'after';

export class FakeApi {
  online = true;
  /** Every request that left the app, as "METHOD path". */
  requests: string[] = [];
  /** Each call() with the access token and request headers it carried (an operation key, ST-04). */
  sent: { key: string; token?: string; headers?: Record<string, string>; body?: unknown }[] = [];
  /** Refresh tokens presented to the refresh endpoint, in order. */
  refreshTokens: string[] = [];
  sessions: ServerSession[] = [];
  attemptsRemaining = 4;
  challengeLocales: string[] = [];
  /** The requests for a code as they arrived. Only the last challenge can be checked, as on the server. */
  challenges: { phone: string; country?: string; locale: string }[] = [];
  /** What the next challenges say about the wait and the delivery. */
  challenge = { resendAvailableAt: '2026-12-15T10:01:00Z', delivery: 'sent' };
  /** The synthetic people of the local providers. */
  personas = [{ id: 'cashier-a', displayName: 'Synthetic Cashier A', method: 'google', hasAccount: true }];
  /** What the server knows, read after the session is checked: by "METHOD path", for whoever is signed in. */
  data = new Map<string, (session: ServerSession, body?: unknown) => unknown>();
  private holds = new Map<string, { point: HoldPoint; gate: ReturnType<typeof gate> }[]>();
  private lost = new Map<string, number>();
  private dropped = new Map<string, number>();
  private scripted = new Map<string, Reply[]>();

  /**
   * Hold the next request with this key: `before` the server sees it (in transit), or `after`
   * the server applied it (the response is on its way).
   */
  hold(key: string, point: HoldPoint = 'before'): Gate {
    const held = gate();
    this.holds.set(key, [...(this.holds.get(key) ?? []), { point, gate: held }]);
    return held;
  }

  /** The next response with this key is lost after the server applied the request. */
  loseResponse(key: string) {
    this.lost.set(key, (this.lost.get(key) ?? 0) + 1);
  }

  /** The next request with this key fails before it reaches the server. */
  dropRequest(key: string) {
    this.dropped.set(key, (this.dropped.get(key) ?? 0) + 1);
  }

  /** The next request with this key gets this answer, and the server applies nothing (a 403 or 503). */
  answer(key: string, status: number, body: unknown = {}) {
    this.scripted.set(key, [...(this.scripted.get(key) ?? []), { status, body }]);
  }

  count(key: string) {
    return this.requests.filter((request) => request === key).length;
  }

  /** A new session, as a sign-in creates it. */
  issue(): ServerSession {
    const n = this.sessions.length + 1;
    const session: ServerSession = {
      id: `s-${n}`,
      access: `tka_${n}_0`,
      refresh: `tkr_${n}_0`,
      rotations: 0,
      retired: new Set(),
      revoked: null,
      accessExpired: false,
      atRefreshLimit: false,
    };
    this.sessions.push(session);
    return session;
  }

  /** The newest session (the one the tests usually mean). */
  get latest(): ServerSession {
    const session = this.sessions.at(-1);
    if (!session) throw new Error('no session issued');
    return session;
  }

  /** What the device keeps for a session. */
  static stored(session: ServerSession, displayName: string | null = 'Synthetic Cashier A'): StoredSession {
    return { sessionId: session.id, accessToken: session.access, refreshToken: session.refresh, displayName };
  }

  /** A refresh applied by the server whose response this device never received. */
  rotateUnseen(session: ServerSession) {
    this.rotate(session);
  }

  private rotate(session: ServerSession) {
    session.retired.add(session.refresh);
    session.rotations += 1;
    const n = session.id.slice(2);
    session.access = `tka_${n}_${session.rotations}`;
    session.refresh = `tkr_${n}_${session.rotations}`;
    session.accessExpired = false;
  }

  private take(map: Map<string, number>, key: string): boolean {
    const left = map.get(key) ?? 0;
    if (left === 0) return false;
    map.set(key, left - 1);
    return true;
  }

  private async exchange(method: string, path: string, body: unknown, token?: string): Promise<Reply> {
    const key = `${method} ${path}`;
    this.requests.push(key);
    const held = this.holds.get(key)?.shift();
    if (held?.point === 'before') {
      held.gate.arrive();
      await held.gate.opened;
    }
    await Promise.resolve();
    if (!this.online || this.take(this.dropped, key)) throw new Error('offline');
    const reply = this.scripted.get(key)?.shift() ?? this.respond(method, path, body, token);
    if (held?.point === 'after') {
      held.gate.arrive();
      await held.gate.opened;
    }
    if (this.take(this.lost, key)) throw new Error('connection reset');
    return reply;
  }

  private authorize(token?: string): { session: ServerSession } | { denied: Reply } {
    const session = this.sessions.find((candidate) => candidate.access === token);
    if (!session || session.revoked) return { denied: { status: 401, body: { code: 'unauthenticated' } } };
    if (session.accessExpired) return { denied: { status: 401, body: { code: 'session_expired' } } };
    return { session };
  }

  private issued(): Reply {
    const session = this.issue();
    return {
      status: 201,
      body: {
        sessionId: session.id,
        accessToken: session.access,
        refreshToken: session.refresh,
        user: { displayName: 'Synthetic Cashier A' },
      },
    };
  }

  private refreshReply(presented: string): Reply {
    this.refreshTokens.push(presented);
    const current = this.sessions.find((session) => session.refresh === presented && !session.revoked);
    // At the refresh limit the API refuses without rotating or revoking (session.service.ts).
    if (current?.atRefreshLimit) return { status: 401, body: { code: 'unauthenticated' } };
    if (current) {
      this.rotate(current);
      return { status: 200, body: { accessToken: current.access, refreshToken: current.refresh } };
    }
    // Any rotated-away token: a replay, which revokes its session (no grace period).
    const replayed = this.sessions.find((session) => session.retired.has(presented));
    if (replayed && !replayed.revoked) replayed.revoked = 'refresh_reuse';
    return { status: 401, body: { code: 'unauthenticated' } };
  }

  private respond(method: string, path: string, body: unknown, token?: string): Reply {
    const key = `${method} ${path}`;
    if (key === 'GET /v1/auth/config')
      return { status: 200, body: { authMode: 'fake', apiPhoneSignIn: true } };
    if (key === 'GET /v1/auth/fake/personas') {
      return {
        status: 200,
        body: {
          personas: this.personas,
        },
      };
    }
    if (key === 'POST /v1/auth/sessions') return this.issued();
    if (key === 'POST /v1/auth/phone/challenges') {
      const asked = body as { phone: string; country?: string; locale: string };
      this.challengeLocales.push(asked.locale);
      this.challenges.push(asked);
      return {
        status: 201,
        body: {
          challengeId: `ch-${this.challenges.length}`,
          maskedPhone: '+961•••••01',
          ...this.challenge,
        },
      };
    }
    const checked = /^POST \/v1\/auth\/phone\/challenges\/ch-(\d+)\/verify$/.exec(key);
    if (checked) {
      // A later request superseded it (apps/api/src/identity/phone.service.ts).
      if (Number(checked[1]) < this.challenges.length)
        return { status: 410, body: { code: 'challenge_expired' } };
      if ((body as { code: string }).code === '123456') return this.issued();
      this.attemptsRemaining -= 1;
      return { status: 400, body: { code: 'invalid_code', attemptsRemaining: this.attemptsRemaining } };
    }
    if (key === 'POST /v1/auth/sessions/refresh') {
      return this.refreshReply((body as { refreshToken: string }).refreshToken);
    }
    const auth = this.authorize(token);
    if ('denied' in auth) return auth.denied;
    const known = this.data.get(key);
    if (known) {
      const answer = known(auth.session, body);
      return answer instanceof Answer ? answer : { status: 200, body: answer };
    }
    if (key === 'GET /v1/session') return { status: 200, body: { sessionId: auth.session.id } };
    if (key === 'DELETE /v1/session') {
      auth.session.revoked = 'sign_out';
      return { status: 204, body: {} };
    }
    if (key === 'GET /v1/me/assignments') return { status: 200, body: { assignments: [] } };
    if (/^POST \/v1\/shops\/[^/]+\/shift$/.test(key)) return { status: 200, body: {} };
    return { status: 404, body: { code: 'not_found' } };
  }

  /** The screen's call(): API errors are thrown as their body, a lost connection as `network`. */
  call: ApiCall = async <T>(
    method: string,
    path: string,
    body?: unknown,
    token?: string,
    headers?: Record<string, string>,
  ) => {
    this.sent.push({ key: `${method} ${path}`, token, headers, body });
    let reply: Reply;
    try {
      reply = await this.exchange(method, path, body, token);
    } catch {
      throw { code: 'network' };
    }
    if (reply.status >= 400) throw reply.body;
    return (reply.status === 204 ? NO_CONTENT : reply.body) as T;
  };

  /** The refresher's transport. */
  http: Http = async (method, path, { body, token }) => this.exchange(method, path, body, token);
}
