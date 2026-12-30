import type { Http } from './refresh';
import type { ApiCall, ApiError } from './sign-in-flow';

/** What `call` answers for a 204, and for nothing else: another empty answer confirms nothing (owner decision 78). */
export const NO_CONTENT = Object.freeze({});

/**
 * The app's two views of one HTTP API, free of React Native so the API integration test drives
 * exactly what the app sends: `http` (status and body, for the refresher) and `call` (the body,
 * or the API's error body thrown with its HTTP `status`; `{ code: 'network' }` when nothing came back).
 * A refusal keeps its status so that a command can tell a judged refusal from a server error, whose
 * outcome is unknown even when its body carries an error code (owner decision 53, P05-15).
 */
export function createTransport(base: string): { http: Http; call: ApiCall } {
  const send = (
    method: string,
    path: string,
    body: unknown,
    token: string | undefined,
    extra: Record<string, string> = {},
    signal?: AbortSignal,
  ) =>
    fetch(`${base}${path}`, {
      method,
      ...(signal ? { signal } : {}),
      headers: {
        // Request metadata first, so it can never replace the body type or the credential.
        ...extra,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const read = (response: Response): Promise<unknown> =>
    response.status === 204 ? Promise.resolve(NO_CONTENT) : response.json().catch(() => ({}));

  const http: Http = async (method, path, { body, token }) => {
    const response = await send(method, path, body, token);
    return { status: response.status, body: await read(response) };
  };

  const call: ApiCall = async <T>(
    method: string,
    path: string,
    body?: unknown,
    token?: string,
    headers?: Record<string, string>,
    signal?: AbortSignal,
  ) => {
    let response: Response;
    try {
      response = await send(method, path, body, token, headers, signal);
    } catch {
      throw { code: 'network' } satisfies ApiError;
    }
    const payload = await read(response);
    if (!response.ok) {
      const body = typeof payload === 'object' && payload !== null && !Array.isArray(payload) ? payload : {};
      throw { ...body, status: response.status } as ApiError;
    }
    return payload as T;
  };

  return { http, call };
}
