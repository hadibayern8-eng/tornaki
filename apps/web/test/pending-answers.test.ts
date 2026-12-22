import { describe, expect, it } from 'vitest';
import { readIssuedCode } from '@tornaki/domain/rewards';
import { PendingOperation, checked, operationOutcome } from '../lib/pending-operation';

/**
 * Owner decision 53, P05-16 on the web: a successful status whose body is not the command's answer (the
 * session client reads an unparseable body as `{}`) is an unknown outcome. The operation keeps its key
 * and exact request; only a usable answer closes it.
 */
const fresh = {
  code: 'ABCDEF',
  recovered: false,
  active: true,
  expiresAt: '2027-07-01T10:10:00.000Z',
  serverTime: '2027-07-01T10:00:00.000Z',
};

async function attempt(operation: PendingOperation<{ path: string }>, answer: unknown) {
  const prepared = operation.prepare({ path: '/v1/me/rewards/r/code' });
  try {
    checked(answer, (value) => readIssuedCode(value) !== null);
    operation.close();
    return { key: prepared.key, outcome: 'done' as const };
  } catch (failure) {
    const outcome = operationOutcome(failure);
    operation.failed(outcome);
    return { key: prepared.key, outcome };
  }
}

describe('web operations and unusable successful answers', () => {
  it('empty, cut-off, malformed and incomplete answers keep the key; a valid one closes it', async () => {
    let n = 0;
    const operation = new PendingOperation<{ path: string }>(() => `key-${(n += 1)}`);
    for (const unusable of [
      {},
      undefined,
      'ok',
      { code: null, serverTime: fresh.serverTime },
      { ...fresh, code: 'x' },
    ])
      expect(await attempt(operation, unusable)).toEqual({ key: 'key-1', outcome: 'unknown' });
    expect(operation.unresolved).toEqual({ path: '/v1/me/rewards/r/code' });
    expect(await attempt(operation, fresh)).toEqual({ key: 'key-1', outcome: 'done' });
    expect(operation.unresolved).toBeNull();
    // The next request is an intentional new operation.
    expect(await attempt(operation, fresh)).toEqual({ key: 'key-2', outcome: 'done' });
  });

  it('a 5xx with an application code stays unknown; a judged refusal ends the operation', () => {
    expect(operationOutcome({ code: 'internal_error', status: 500 })).toBe('unknown');
    expect(operationOutcome({ code: 'reward_codes_unavailable', status: 503 })).toBe('unknown');
    expect(operationOutcome({ status: 502 })).toBe('unknown');
    expect(operationOutcome({ code: 'reward_expired', status: 410 })).toBe('refused');
  });
});
