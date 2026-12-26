import { describe, expect, it } from 'vitest';
import { clock, createCollectionFlow, secondsLeft, type AttemptView } from '../src/collection-flow';
import { createCustomerFlow } from '../src/customer-flow';
import { createHomeFlow } from '../src/home-flow';
import { customerComplaintView } from './support/complaint-view';

/**
 * Phase 05 mobile flows (owner decision 51, D7, D8, D14, D15; review finding P05-03), free of React
 * Native: the cashier's collection keeps one key per action across Try again and never invents an
 * outcome; the customer's commands are never recorded twice after a lost answer; staff and customers
 * open separate areas; answers for a closed session are dropped.
 */
type Handler = (method: string, path: string, headers?: Record<string, string>, body?: unknown) => unknown;

function fakeCall(handler: Handler) {
  const sent: { method: string; path: string; key?: string; body?: unknown }[] = [];
  const call = async <T>(method: string, path: string, headers?: Record<string, string>, body?: unknown) => {
    sent.push({ method, path, key: headers?.['idempotency-key'], body });
    const answer = handler(method, path, headers, body);
    if (answer instanceof Error || (answer && typeof answer === 'object' && 'throw' in answer))
      throw (answer as { throw: unknown }).throw;
    return answer as T;
  };
  return { call, sent };
}

const A1 = '50000000-0000-4000-8000-000000000001';
/** A collection link as the API issues it: `/r/#t=` and a 43-character bearer token. */
const LINK = `http://w/r/#t=tc_${'x'.repeat(43)}`;
const attempt = (over: Partial<AttemptView> = {}): AttemptView => ({
  shopId: 's1',
  attemptId: A1,
  status: 'reserved',
  endReason: null,
  reward: {
    programName: 'Christmas Royal',
    description: 'Free coffee',
    kind: 'item',
    percent: null,
    amountMinor: null,
    currency: null,
  },
  collectionDeadline: '2027-07-15T19:00:00.000Z',
  canReissue: false,
  activeUntil: '2027-07-01T10:10:00.000Z',
  qrExpiresAt: null,
  serverTime: '2027-07-01T10:00:00.000Z',
  ...over,
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const ids = () => {
  let n = 0;
  return () => `key-${(n += 1)}`;
};

describe('cashier collection flow', () => {
  it('verifies, shows the QR with a server-timed countdown, and retries a lost QR answer with the same key', async () => {
    let lose = true;
    const { call, sent } = fakeCall((method, path) => {
      if (path.endsWith('/reward-collections')) return attempt();
      if (path.endsWith('/qr')) {
        if (lose) {
          lose = false;
          return { throw: { code: 'network' } };
        }
        return {
          ...attempt({ status: 'qr_issued', qrExpiresAt: '2027-07-01T10:05:00.000Z' }),
          qr: { url: LINK, expiresAt: '2027-07-01T10:05:00.000Z' },
        };
      }
      return attempt({ status: 'qr_issued' });
    });
    const timers: (() => void)[] = [];
    const flow = createCollectionFlow({
      call,
      shopId: 's1',
      newId: ids(),
      now: () => new Date('2027-07-01T10:00:02.000Z').getTime(),
      setTimer: (run) => timers.push(run),
      clearTimer: () => undefined,
    });
    flow.open('p1');
    flow.setCode('abc-def');
    expect(flow.getState()).toMatchObject({ kind: 'entry', code: 'ABCDEF' });
    await flow.verify();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', attempt: { status: 'reserved' }, skewMs: 2000 });
    await flow.issueQr();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', error: { code: 'network' } });
    await flow.retry();
    const qrCalls = sent.filter((entry) => entry.path.endsWith('/qr'));
    expect(qrCalls.map((entry) => entry.key)).toEqual(['key-2', 'key-2']);
    const state = flow.getState();
    expect(state).toMatchObject({ kind: 'attempt', qr: { url: LINK }, qrLost: false });
    if (state.kind === 'attempt' && state.qr) {
      // 10:05:00 server expiry, clock 2 s ahead of the server: 300 s left at the server's 10:00:00.
      expect(
        secondsLeft(state.qr.expiresAt, state.skewMs, new Date('2027-07-01T10:00:02.000Z').getTime()),
      ).toBe(300);
      expect(clock(300)).toBe('5:00');
    }
    // While the QR is shown the status is polled; backgrounding stops it.
    expect(timers.length).toBeGreaterThan(0);
    flow.setForeground(false);
    flow.dispose();
  });

  it('a replayed QR issue without a QR offers a fresh one; a refused command drops its key', async () => {
    const { call, sent } = fakeCall((method, path) => {
      if (path.endsWith('/reward-collections')) return attempt();
      if (path.endsWith('/qr')) return { ...attempt({ status: 'qr_issued' }), qr: null };
      if (path.endsWith('/cancel')) return { throw: { code: 'collection_closed', status: 409 } };
      return attempt();
    });
    const flow = createCollectionFlow({
      call,
      shopId: 's1',
      newId: ids(),
      setTimer: () => 0,
      clearTimer: () => undefined,
    });
    flow.open('p1');
    flow.setCode('ABCDEF');
    await flow.verify();
    await flow.issueQr();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', qr: null, qrLost: true });
    await flow.cancel();
    expect(flow.getState()).toMatchObject({ error: { code: 'collection_closed' } });
    await flow.retry();
    expect(sent.filter((entry) => entry.path.endsWith('/cancel'))).toHaveLength(1);
  });

  it('stays while its answer is on the way, and after sign-out drops it', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const call = async <T>() => {
      await gate;
      return attempt() as T;
    };
    const flow = createCollectionFlow({ call, shopId: 's1', setTimer: () => 0, clearTimer: () => undefined });
    flow.open('p1');
    flow.setCode('ABCDEF');
    const pending = flow.verify();
    flow.close();
    expect(flow.getState()).toMatchObject({ kind: 'entry', busy: true });
    flow.dispose();
    release();
    await pending;
    expect(flow.getState()).toMatchObject({ kind: 'entry', busy: true });
  });
});

const R1 = '10000000-0000-4000-8000-000000000001';
const S1 = '20000000-0000-4000-8000-000000000001';
const C1 = '30000000-0000-4000-8000-000000000001';
/** The complaint as the API answers its filing (owner decision 53, P05-16: a complete answer). */
const filed = (id: string) =>
  customerComplaintView({
    id,
    rewardId: R1,
    shopId: S1,
    shopName: 'Shop 1',
    reference: 'ABCDEFGH',
    description: 'The cashier refused my coffee',
  });

describe('customer flow', () => {
  it('a report whose answer was lost is resent with the same key and recorded once', async () => {
    const reports = new Map<string, string>();
    let lose = true;
    const { call, sent } = fakeCall((method, path, headers) => {
      if (path.startsWith('/v1/me/wallet'))
        return { programs: [], rewards: [], nextCursor: null, serverTime: '2027-07-01T10:00:00Z' };
      if (path === `/v1/me/rewards/${R1}`)
        return {
          id: R1,
          programName: 'Christmas Royal',
          description: 'Free coffee',
          kind: 'item',
          state: 'available',
          shops: [{ id: S1, name: 'Shop 1' }],
          cases: [],
          complaint: null,
          handoverPending: false,
          deadline: '2027-07-15T19:00:00Z',
          timeZone: 'Asia/Beirut',
        };
      if (path === `/v1/me/rewards/${R1}/complaints` && method === 'POST') {
        const key = headers?.['idempotency-key'] as string;
        reports.set(key, C1);
        if (lose) {
          lose = false;
          return { throw: { code: 'network' } };
        }
        return filed(reports.get(key) as string);
      }
      if (path === `/v1/me/complaints/${C1}`) return filed(C1);
      return {};
    });
    const flow = createCustomerFlow({ call, newId: ids() });
    await flow.start();
    await flow.openReward(R1);
    flow.openComplaintForm();
    flow.setForm({ description: 'The cashier refused my coffee' });
    await flow.fileComplaint();
    expect(flow.getState()).toMatchObject({ uncertain: 'complaint', error: {} });
    await flow.retry();
    await flush();
    const posts = sent.filter((entry) => entry.method === 'POST');
    expect(posts.map((entry) => entry.key)).toEqual(['key-1', 'key-1']);
    expect(reports.size).toBe(1);
    expect(flow.getState().screen).toEqual({ kind: 'complaint', complaintId: C1, rewardId: R1 });
  });

  it('a deletion request sends an explicit confirmation from the app and keeps the session', async () => {
    const { call, sent } = fakeCall((method, path) => {
      if (path === '/v1/me/deletion-request' && method === 'POST')
        return {
          request: {
            reference: 'DELREF22',
            status: 'received',
            channel: 'app',
            receivedAt: '2027-07-01T10:00:00Z',
          },
          pending: { pendingRewards: 1, openComplaints: 0, pendingOutageClaims: 0 },
          processing: 'awaiting_retention_rules',
          recentlyAuthenticated: true,
        };
      if (path === '/v1/me/deletion-request')
        return {
          request: null,
          pending: { pendingRewards: 1, openComplaints: 0, pendingOutageClaims: 0 },
          processing: 'awaiting_retention_rules',
          recentlyAuthenticated: true,
        };
      if (path.startsWith('/v1/me/complaints')) return { complaints: [], nextCursor: null };
      return { programs: [], rewards: [] };
    });
    const flow = createCustomerFlow({ call, newId: ids() });
    flow.selectTab('account');
    await flush();
    await flow.requestDeletion();
    expect(sent.find((entry) => entry.method === 'POST')?.body).toEqual({ confirm: true, channel: 'app' });
    expect(flow.getState().deletion).toMatchObject({
      status: 'ready',
      value: { request: { reference: 'DELREF22' } },
    });
  });

  it('answers that arrive after the session ended are dropped', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const call = async <T>() => {
      await gate;
      return { programs: [{ id: 'x' }], rewards: [] } as T;
    };
    const flow = createCustomerFlow({ call });
    const loading = flow.start();
    flow.dispose();
    release();
    await loading;
    expect(flow.getState().wallet).toMatchObject({ loading: true, loaded: false, items: [] });
  });
});

describe('home flow keeps staff and customers apart', () => {
  it('staff open the cashier panel; customers the customer area', async () => {
    const staff = createHomeFlow((async () => ({
      assignments: [{ role: 'cashier', retailer: { id: 'r', name: 'R' }, shop: { id: 's', name: 'S' } }],
    })) as never);
    await staff.start();
    expect(staff.getState()).toEqual({ kind: 'staff' });
    const owner = createHomeFlow((async () => ({
      assignments: [{ role: 'owner', retailer: { id: 'r', name: 'R' }, shop: null }],
    })) as never);
    await owner.start();
    expect(owner.getState()).toEqual({ kind: 'customer' });
    const offline = createHomeFlow((async () => {
      throw { code: 'network' };
    }) as never);
    await offline.start();
    expect(offline.getState()).toEqual({ kind: 'error', error: { code: 'network' } });
  });
});

describe('cashier collection: answers checked before an action ends (owner decision 53, P05-16)', () => {
  const OTHER = '50000000-0000-4000-8000-000000000002';
  const flowWith = (handler: Handler) => {
    const fake = fakeCall(handler);
    const flow = createCollectionFlow({
      call: fake.call,
      shopId: 's1',
      newId: ids(),
      setTimer: () => 0,
      clearTimer: () => undefined,
    });
    return { flow, sent: fake.sent };
  };

  for (const [what, unusable] of [
    ['an empty body', {}],
    ['a cut-off body', undefined],
    ['an attempt without its reward', { ...attempt(), reward: undefined }],
    ['an unknown status', { ...attempt(), status: 'collected' }],
    ['a 500 with an application code', { throw: { code: 'internal_error', status: 500 } }],
  ] as const)
    it(`a verification answered with ${what} keeps its key and its code; Try again sends both`, async () => {
      let first = true;
      const { flow, sent } = flowWith((method, path) => {
        if (!path.endsWith('/reward-collections')) return attempt();
        if (first) {
          first = false;
          return unusable;
        }
        return attempt();
      });
      flow.open('p1');
      flow.setCode('ABCDEF');
      await flow.verify();
      expect(flow.getState()).toMatchObject({ kind: 'entry', busy: false });
      // The code typed meanwhile is not sent under the earlier key.
      flow.setCode('GHJKLM');
      await flow.retry();
      expect(sent.map((entry) => [entry.key, entry.body])).toEqual([
        ['key-1', { code: 'ABCDEF' }],
        ['key-1', { code: 'ABCDEF' }],
      ]);
      expect(flow.getState()).toMatchObject({ kind: 'attempt', attempt: { attemptId: A1 } });
    });

  it('a QR answer for another attempt, or without its link, is no answer; the same request is resent', async () => {
    const answers = [
      {
        ...attempt({ attemptId: OTHER, status: 'qr_issued', qrExpiresAt: '2027-07-01T10:05:00.000Z' }),
        qr: { url: LINK, expiresAt: '2027-07-01T10:05:00.000Z' },
      },
      {
        ...attempt({ status: 'qr_issued', qrExpiresAt: '2027-07-01T10:05:00.000Z' }),
        qr: { url: 'http://w/r/', expiresAt: '2027-07-01T10:05:00.000Z' },
      },
      {
        ...attempt({ status: 'qr_issued', qrExpiresAt: '2027-07-01T10:05:00.000Z' }),
        qr: { url: LINK, expiresAt: '2027-07-01T10:05:00.000Z' },
      },
    ];
    const { flow, sent } = flowWith((method, path) => (path.endsWith('/qr') ? answers.shift() : attempt()));
    flow.open('p1');
    flow.setCode('ABCDEF');
    await flow.verify();
    await flow.issueQr();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', qr: null, error: { code: 'network' } });
    await flow.retry();
    await flow.retry();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', qr: { url: LINK }, error: null });
    expect(sent.filter((entry) => entry.path.endsWith('/qr')).map((entry) => entry.key)).toEqual([
      'key-2',
      'key-2',
      'key-2',
    ]);
  });

  it('a handover report retried after a lost answer sends the note it was sent with', async () => {
    let lose = true;
    const { flow, sent } = flowWith((method, path) => {
      if (path.endsWith('/handover-report')) {
        if (lose) {
          lose = false;
          return { throw: { code: 'network' } };
        }
        return attempt({ status: 'handover_review' });
      }
      return attempt();
    });
    flow.open('p1');
    flow.setCode('ABCDEF');
    await flow.verify();
    flow.setNote('Handed over at till 2');
    await flow.reportHandover();
    flow.setNote('Something else');
    await flow.retry();
    expect(
      sent.filter((entry) => entry.path.endsWith('/handover-report')).map((entry) => [entry.key, entry.body]),
    ).toEqual([
      ['key-2', { note: 'Handed over at till 2' }],
      ['key-2', { note: 'Handed over at till 2' }],
    ]);
  });
});
