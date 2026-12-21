import { describe, expect, it } from 'vitest';
import {
  isRecorded,
  OutageSubmission,
  submissionFailure,
  type OutageRequest,
} from '../lib/outage-submission';
import { NetworkError, SessionClient, type TransportResponse } from '../lib/session-client';

/** P04-R01 (docs/decisions/0020, section 3): what an answer proves about a submission, and its key. */
const request = (receiptReference = '0042'): OutageRequest => ({
  shopId: 'shop-1',
  purchasedAt: '2027-06-01T10:00:00.000Z',
  receiptReference,
  evidence: { contentType: 'image/png', dataBase64: 'AAAA' },
});
function submission() {
  let count = 0;
  return new OutageSubmission(() => `key-${(count += 1)}`);
}

describe('what a failed answer proves', () => {
  it.each([
    ['no answer', new NetworkError(), 'unknown'],
    ['an empty answer', {}, 'unknown'],
    ...[500, 502, 503, 504].map((status) => [`${status} without a code`, { status }, 'unknown'] as const),
    ['503 with a code', { status: 503, code: 'evidence_storage_unavailable' }, 'unknown'],
    ['a gateway page with 413', { status: 413 }, 'unknown'],
    ['a business refusal', { status: 422, code: 'outage_window_closed' }, 'refused'],
    ['a validation refusal', { status: 400, code: 'invalid_request' }, 'refused'],
    ['a duplicate receipt', { status: 409, code: 'outage_claim_duplicate' }, 'refused'],
    ['too many attempts', { status: 429, code: 'rate_limited' }, 'not_sent'],
    ['a refused session', { status: 401, code: 'unauthenticated' }, 'not_sent'],
    ['a session that ended', { code: 'unauthenticated' }, 'not_sent'],
  ] as const)('%s', (_, failure, expected) => {
    expect(submissionFailure(failure)).toBe(expected);
  });

  it('only an answer with the claim is a success', () => {
    expect(isRecorded({ claim: { id: 'c-1' }, replayed: true })).toBe(true);
    for (const answer of [{}, null, undefined, '', [], { claim: null }, { claim: {} }])
      expect(isRecorded(answer)).toBe(false);
  });
});

describe('one key per exact request', () => {
  it('keeps the unresolved request and its key, whatever the form says, until it is settled', () => {
    const one = submission();
    expect(one.prepare(request())).toMatchObject({ key: 'key-1', request: request() });
    one.failed('unknown');
    expect(one.unresolved).toEqual(request());
    expect(one.prepare(request('0043'))).toMatchObject({ key: 'key-1', request: request() });
    // A retry stopped at the door says nothing about the first attempt.
    one.failed('not_sent');
    expect(one.unresolved).toEqual(request());
    one.close();
    expect([one.unresolved, one.prepare(request()).key]).toEqual([null, 'key-2']);
  });

  it('a refusal ends the operation, even after an unknown outcome; corrected input gets a new key', () => {
    const one = submission();
    one.prepare(request());
    one.failed('unknown');
    one.failed('refused');
    expect(one.unresolved).toBeNull();
    expect(one.prepare(request('0043')).key).toBe('key-2');
  });

  it('a request that was never judged keeps its key only while it stays the same', () => {
    const one = submission();
    one.prepare(request());
    one.failed('not_sent');
    expect(one.unresolved).toBeNull();
    expect(one.prepare(request()).key).toBe('key-1');
    expect(one.prepare(request('0043')).key).toBe('key-2');
  });
});

describe('through the session client', () => {
  const session = { csrf: 'c-1', user: { displayName: null } };
  function client(answers: TransportResponse[]) {
    const sent: { path: string; key?: string }[] = [];
    const transport = async (_: string, path: string, options: { headers?: Record<string, string> }) => {
      sent.push({ path, key: options.headers?.['idempotency-key'] });
      return answers.shift() as TransportResponse;
    };
    const made = new SessionClient({ transport, peerWaitMs: 0 });
    made.adopt(session);
    return { made, sent };
  }
  const post = (made: SessionClient) =>
    made.request('POST', '/v1/outage-claims', request(), { 'idempotency-key': 'key-1' });

  it('refreshes an expired session and repeats the same request under the same key', async () => {
    const { made, sent } = client([
      { status: 401, body: { code: 'session_expired' } },
      { status: 200, body: { csrfToken: 'c-2', user: { displayName: null } } },
      { status: 201, body: { claim: { id: 'c-1' } } },
    ]);
    expect(isRecorded(await post(made))).toBe(true);
    expect(sent.filter((call) => call.path === '/v1/outage-claims').map((call) => call.key)).toEqual([
      'key-1',
      'key-1',
    ]);
  });

  it('reports the status with a refusal, and a body that was not JSON as unknown', async () => {
    const failure = async (answer: TransportResponse) =>
      post(client([answer]).made).then(
        () => null,
        (error: unknown) => error,
      );
    expect(await failure({ status: 422, body: { code: 'outage_window_closed' } })).toEqual({
      status: 422,
      code: 'outage_window_closed',
    });
    expect(submissionFailure(await failure({ status: 502, body: {} }))).toBe('unknown');
  });
});
