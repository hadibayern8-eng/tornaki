import { describe, expect, it } from 'vitest';
import { createCustomerFlow } from '../src/customer-flow';

/**
 * The customer area recovers from slow, lost, failed and unreadable answers (owner decision 52, P05-09,
 * with P05-07, P05-08 and P05-11 on the client). Free of React Native: a fake API whose answers the test
 * releases when it chooses.
 */
type Answer = unknown | { throw: unknown };

function fakeApi() {
  const sent: { method: string; path: string; key?: string; body?: unknown }[] = [];
  const held: { path: string; release: (answer: Answer) => void }[] = [];
  let hold: ((path: string, method: string) => boolean) | null = null;
  let answer: (method: string, path: string, body?: unknown) => Answer = () => ({});
  const call = async <T>(method: string, path: string, headers?: Record<string, string>, body?: unknown) => {
    sent.push({ method, path, key: headers?.['idempotency-key'], body });
    const result: Answer = hold?.(path, method)
      ? await new Promise<Answer>((resolve) => held.push({ path, release: resolve }))
      : answer(method, path, body);
    if (result && typeof result === 'object' && 'throw' in (result as object))
      throw (result as { throw: unknown }).throw;
    return result as T;
  };
  return {
    call,
    sent,
    held,
    holdWhen: (rule: typeof hold) => (hold = rule),
    answerWith: (rule: typeof answer) => (answer = rule),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const ids = () => {
  let n = 0;
  return () => `key-${(n += 1)}`;
};

const reward = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  programId: `p-${id}`,
  programName: 'Christmas Royal',
  description: 'Free coffee',
  kind: 'item',
  percent: null,
  amountMinor: null,
  currency: null,
  state: 'available',
  earnedAt: '2027-07-01T09:00:00Z',
  deadline: '2027-07-15T19:00:00Z',
  individualDeadline: null,
  extendedUntil: null,
  timeZone: 'Asia/Beirut',
  collectedAt: null,
  handoverPending: false,
  handover: null,
  complaint: null,
  shops: [{ id: 's1', name: 'Shop 1' }],
  cases: [],
  collectedShop: null,
  serverTime: '2027-07-01T10:00:00Z',
  ...over,
});

const code = (value: string | null) => ({
  code: value,
  recovered: value === null,
  active: true,
  expiresAt: '2027-07-01T10:10:00Z',
  serverTime: '2027-07-01T10:00:00Z',
});

function defaults(api: ReturnType<typeof fakeApi>) {
  api.answerWith((method, path) => {
    if (path.startsWith('/v1/me/wallet'))
      return { programs: [], rewards: [], nextCursor: null, serverTime: 'x' };
    if (path.startsWith('/v1/me/rewards/') && method === 'GET') return reward(path.split('/')[4] as string);
    if (path.endsWith('/code')) return code('ABCDEF');
    return {};
  });
}

describe('P05-09: no command is left blocked, and late answers stay where they belong', () => {
  it('a delayed short code, Back, the answer arrives: the next command works (the fe834af reproduction)', async () => {
    const api = fakeApi();
    defaults(api);
    api.holdWhen((path) => path.endsWith('/code') && api.held.length === 0);
    const flow = createCustomerFlow({ call: api.call, newId: ids() });
    await flow.openReward('r1');
    const pending = flow.showCode();
    expect(flow.getState().busy).toBe('code');
    flow.back();
    expect(flow.getState().busy).toBeNull();
    api.held[0]?.release(code('ABCDEF'));
    await pending;
    expect(flow.getState().busy).toBeNull();
    // The code belonged to the reward screen that was left: it is not shown on the wallet.
    expect(flow.getState().code).toBeNull();
    await flow.openReward('r1');
    const before = api.sent.length;
    await flow.showCode();
    expect(api.sent.length - before).toBe(1);
    expect(flow.getState().code).toMatchObject({ code: 'ABCDEF' });
  });

  it('a late answer never lands on another reward, and an older command never clears a newer one', async () => {
    const api = fakeApi();
    defaults(api);
    api.holdWhen((path) => path.endsWith('/code'));
    const flow = createCustomerFlow({ call: api.call, newId: ids() });
    await flow.openReward('r1');
    const first = flow.showCode();
    await flow.openReward('r2');
    const second = flow.showCode();
    expect(flow.getState().busy).toBe('code');
    // The first answer arrives while the second is still on its way.
    api.held[0]?.release(code('AAAAAA'));
    await first;
    expect(flow.getState()).toMatchObject({ busy: 'code', code: null });
    api.held[1]?.release(code('BBBBBB'));
    await second;
    expect(flow.getState()).toMatchObject({ busy: null, code: { code: 'BBBBBB' } });
    expect(api.sent.filter((entry) => entry.path.endsWith('/code')).map((entry) => entry.key)).toEqual([
      'key-1',
      'key-2',
    ]);
  });

  it('a return from the background re-reads the screen without losing the command on its way', async () => {
    const api = fakeApi();
    defaults(api);
    api.holdWhen((path) => path.endsWith('/code'));
    const flow = createCustomerFlow({ call: api.call, newId: ids() });
    await flow.openReward('r1');
    const pending = flow.showCode();
    await flow.refresh(); // AppState "active"
    api.held[0]?.release(code('CCCCCC'));
    await pending;
    expect(flow.getState()).toMatchObject({ busy: null, code: { code: 'CCCCCC' } });
  });

  it('a lost, failed or unreadable answer keeps the key; the same request is sent again, never another', async () => {
    const api = fakeApi();
    let attempt = 0;
    api.answerWith((method, path) => {
      if (path.startsWith('/v1/me/rewards/') && method === 'GET') return reward('r1');
      if (path.endsWith('/code')) {
        attempt += 1;
        if (attempt === 1) return { throw: { code: 'network' } }; // timeout or reset
        if (attempt === 2) return { throw: { statusCode: 500 } }; // a server error without the API's code
        if (attempt === 3) return { unexpected: true }; // a success that cannot be read
        return code(null); // the server had issued a code: it cannot be shown again
      }
      return {};
    });
    const flow = createCustomerFlow({ call: api.call, newId: ids() });
    await flow.openReward('r1');
    await flow.showCode();
    expect(flow.getState()).toMatchObject({ uncertain: 'code', busy: null });
    await flow.retry();
    expect(flow.getState()).toMatchObject({ uncertain: 'code' });
    // Leaving and coming back keeps the operation: the next press is the same request.
    flow.back();
    await flow.openReward('r1');
    await flow.showCode();
    expect(flow.getState()).toMatchObject({ uncertain: 'code' });
    await flow.retry();
    expect(flow.getState()).toMatchObject({ uncertain: null, code: { recovered: true } });
    // Asking for a new code is a new operation.
    api.answerWith((method, path) =>
      path.endsWith('/code') ? code('DDDDDD') : method === 'GET' ? reward('r1') : {},
    );
    await flow.showCode();
    const keys = api.sent.filter((entry) => entry.path.endsWith('/code')).map((entry) => entry.key);
    expect(keys).toEqual(['key-1', 'key-1', 'key-1', 'key-1', 'key-2']);
    expect(flow.getState().code).toMatchObject({ code: 'DDDDDD' });
  });

  it('a handover answer names its review; Try again resends exactly it', async () => {
    const api = fakeApi();
    let lost = true;
    api.answerWith((method, path) => {
      if (path.startsWith('/v1/me/rewards/') && method === 'GET')
        return reward('r1', {
          handoverPending: true,
          handover: { reviewId: 'review-a', reportedAt: '2027-07-01T09:59:00Z', shop: 'Shop 1' },
        });
      if (path.endsWith('/handover')) {
        if (lost) {
          lost = false;
          return { throw: { code: 'network' } };
        }
        return { state: 'released', rewardId: 'r1', reviewId: 'review-a', replayed: true };
      }
      return {};
    });
    const flow = createCustomerFlow({ call: api.call, newId: ids() });
    await flow.openReward('r1');
    await flow.answerHandover('not_received');
    expect(flow.getState()).toMatchObject({ uncertain: 'handover' });
    await flow.retry();
    await flush();
    const answers = api.sent.filter((entry) => entry.path.endsWith('/handover'));
    expect(answers.map((entry) => [entry.key, entry.body])).toEqual([
      ['key-1', { reviewId: 'review-a', answer: 'not_received' }],
      ['key-1', { reviewId: 'review-a', answer: 'not_received' }],
    ]);
  });

  it('notices: a failed read is tried again by Try again, and older notices are reached page by page', async () => {
    const api = fakeApi();
    let fail = true;
    api.answerWith((_method, path) => {
      if (path.startsWith('/v1/me/notices')) {
        if (fail) {
          fail = false;
          return { throw: { code: 'network' } };
        }
        const cursor = new URLSearchParams(path.split('?')[1]).get('cursor');
        const n = cursor ? Number(cursor.slice(1)) : 0;
        return {
          notices: Array.from({ length: 20 }, (_, i) => ({
            id: `n${n + i + 1}`,
            kind: 'pickup_available',
            deliveredAt: '2027-07-01T09:00:00Z',
            pickupUntil: '2027-12-31T20:00:00Z',
            timeZone: 'Asia/Beirut',
            complaintReference: null,
          })),
          nextCursor: n + 20 < 45 ? `n${n + 20}` : null,
        };
      }
      return { programs: [], rewards: [], nextCursor: null, serverTime: 'x' };
    });
    const flow = createCustomerFlow({ call: api.call, newId: ids() });
    flow.selectTab('notices');
    await flush();
    expect(flow.getState().notices).toMatchObject({ loaded: false, error: { code: 'network' } });
    await flow.retryList('notices');
    expect(flow.getState().notices).toMatchObject({ loaded: true, nextCursor: 'n20' });
    await flow.moreNotices();
    await flow.moreNotices();
    expect(flow.getState().notices.items).toHaveLength(60);
    expect(flow.getState().notices.nextCursor).toBeNull();
    expect(new Set(flow.getState().notices.items.map((notice) => notice.id)).size).toBe(60);
  });

  it('an answer for an ended session is dropped and changes nothing', async () => {
    const api = fakeApi();
    defaults(api);
    api.holdWhen((path) => path.endsWith('/code'));
    const flow = createCustomerFlow({ call: api.call, newId: ids() });
    await flow.openReward('r1');
    const pending = flow.showCode();
    const before = flow.getState();
    flow.dispose();
    api.held[0]?.release(code('EEEEEE'));
    await pending;
    expect(flow.getState()).toBe(before);
  });
});
