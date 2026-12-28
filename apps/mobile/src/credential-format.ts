/**
 * What the app keeps in secure storage, and how it is read back (docs/decisions/0005, section 5,
 * *Durable local sign-out*). Pure and free of React Native, so the same code runs in unit tests.
 *
 * Two entries, each one secure-storage item; secure storage gives no transaction across them:
 * - `tornaki.session.v1`: the session's tokens, JSON, in the format written since phase 01. A
 *   value stored by an earlier version of the app reads back unchanged.
 * - `tornaki.session.termination.v1`: present only while a termination of this device's session
 *   is unfinished. It holds no token: only the session ID whose tokens must not be used again,
 *   or `null` when that ID was not known (then whatever tokens are stored are ended).
 */
export const SESSION_KEY = 'tornaki.session.v1';
export const TERMINATION_KEY = 'tornaki.session.termination.v1';

export interface StoredSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  displayName: string | null;
}

/** An unfinished termination: the tokens of `sessionId` (or, when `null`, any tokens) are ended. */
export interface TerminationMarker {
  sessionId: string | null;
}

/**
 * Secure storage as the credential owner uses it: one string per key. Failures throw. `set` resolves only once a
 * restart will read the value; after a `set` that failed the value may still be read, or be kept later.
 */
export interface SecureKeyValue {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

export function encodeSession(session: StoredSession): string {
  return JSON.stringify({
    sessionId: session.sessionId,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    displayName: session.displayName,
  });
}

/**
 * The stored tokens, `null` when nothing is stored, or `'malformed'` for anything that is not a
 * complete session (unparsable, cut short, a missing or empty token). Malformed data is never
 * used to authenticate.
 */
export function decodeSession(raw: string | null): StoredSession | null | 'malformed' {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return 'malformed';
  }
  if (typeof value !== 'object' || value === null) return 'malformed';
  const { sessionId, accessToken, refreshToken, displayName } = value as Record<string, unknown>;
  if (!text(sessionId) || !text(accessToken) || !text(refreshToken)) return 'malformed';
  if (displayName !== undefined && displayName !== null && typeof displayName !== 'string')
    return 'malformed';
  return { sessionId, accessToken, refreshToken, displayName: displayName ?? null };
}

export function encodeTermination(marker: TerminationMarker): string {
  return JSON.stringify({ v: 1, sessionId: marker.sessionId });
}

/**
 * The termination marker, or `null` when there is none. A marker that cannot be read as written
 * still means a termination is unfinished: it ends whatever tokens are stored (fails closed).
 */
export function decodeTermination(raw: string | null): TerminationMarker | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as { v?: unknown; sessionId?: unknown } | null;
    if (value && value.v === 1 && text(value.sessionId)) return { sessionId: value.sessionId };
  } catch {
    // Unreadable: treated as unbound below.
  }
  return { sessionId: null };
}
