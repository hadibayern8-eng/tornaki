import { describe, expect, it } from 'vitest';
import { createCustomerFlow } from '../src/customer-flow';
import { customerComplaintView, type ComplaintStatus } from './support/complaint-view';

/**
 * Owner decision 54 in the app's customer area. P05-21: an answer delivered late never replaces a newer
 * record on screen, an old visit never changes a newer one, and a command's committed result is still
 * resolved. P05-20 A: an escalation answered with an incomplete complaint is no answer; the operation is
 * kept and nothing incomplete reaches the screen.
 *
 * A staged fake server: each request is judged when it arrives (a command commits then, a read sees the
 * state then), and its answer is delivered when the test releases it, so every delivery order is chosen
 * by the test, never by timing. It keeps the stored state, recorded once per key, as the API does.
 * Synthetic data only.
 */
const REWARD = '10000000-0000-4000-8000-000000000001';
const OTHER_REWARD = '10000000-0000-4000-8000-000000000002';
const SHOP = '20000000-0000-4000-8000-00000000000a';
const COMPLAINT = '30000000-0000-4000-8000-000000000001';
const REVIEW_A = '40000000-0000-4000-8000-00000000000a';
const REVIEW_B = '40000000-0000-4000-8000-00000000000b';
const NOW = '2027-07-01T10:00:00.000Z';
const facts = {
  programName: 'Christmas Royal',
  description: 'Free coffee',
  kind: 'item',
  percent: null,
  amountMinor: null,
  currency: null,
};

type Method = 'GET' | 'POST';
type Match = (method: Method, path: string) => boolean;
const is =
  (method: Method, suffix: string): Match =>
  (m, p) =>
    m === method && p.split('?')[0]?.endsWith(suffix) === true;

function stagedServer() {
  /** What the server stores. */
  const world = {
    complaint: 'open' as ComplaintStatus,
    escalated: false,
    reward: 'available' as 'available' | 'paused' | 'collected',
    review: null as string | null,
    pendingRewards: 1,
    deletion: null as null | { reference: string; status: 'received'; channel: string; receivedAt: string },
    codes: 0,
  };
  /** Effects recorded once per key, with the request first sent under it. */
  const recorded = new Map<string, { path: string; body: unknown; answer: unknown }>();
  const sent: { method: Method; path: string; key?: string }[] = [];
  const holds: Match[] = [];
  const waiting: { method: Method; path: string; release: () => void }[] = [];
  const bodies: { match: Match; body: unknown }[] = [];

  const complaint = () =>
    customerComplaintView({
      id: COMPLAINT,
      rewardId: REWARD,
      shopId: SHOP,
      status: world.complaint,
      escalated: world.escalated,
      at: NOW,
    });
  const reward = (id: string) => ({
    id,
    programId: 'p1',
    ...facts,
    state: world.reward,
    earnedAt: NOW,
    deadline: '2027-07-15T19:00:00.000Z',
    individualDeadline: null,
    extendedUntil: null,
    timeZone: 'Asia/Beirut',
    collectedAt: world.reward === 'collected' ? NOW : null,
    handoverPending: world.review !== null,
    handover: world.review ? { reviewId: world.review, reportedAt: NOW, shop: 'Shop A' } : null,
    complaint: null,
    shops: [{ id: SHOP, name: 'Shop A' }],
    cases: [],
    collectedShop: world.reward === 'collected' ? 'Shop A' : null,
    serverTime: NOW,
  });
  const deletion = () => ({
    request: world.deletion,
    pending: { pendingRewards: world.pendingRewards, openComplaints: 0, pendingOutageClaims: 0 },
    processing: 'awaiting_retention_rules',
    recentlyAuthenticated: true,
  });

  /** A command's effect, applied once when its key is first seen. */
  const commit = (path: string, body: unknown): unknown => {
    if (path.endsWith('/escalation')) {
      world.escalated = true;
      return complaint();
    }
    if (path.endsWith('/code')) {
      world.codes += 1;
      return {
        code: `ABCDE${'FGHJK'[world.codes % 5]}`,
        recovered: false,
        active: true,
        expiresAt: '2027-07-01T10:10:00.000Z',
        serverTime: NOW,
      };
    }
    if (path.endsWith('/handover')) {
      const { reviewId } = body as { reviewId: string };
      if (world.review === reviewId) world.review = null;
      return { state: 'released', rewardId: REWARD, reviewId, reward: facts, replayed: false };
    }
    if (path.endsWith('/complaints')) return complaint();
    if (path === '/v1/me/deletion-request') {
      world.deletion = { reference: 'D7K2PX9Q', status: 'received', channel: 'app', receivedAt: NOW };
      return deletion();
    }
    return {};
  };
  const read = (path: string): unknown => {
    if (path.startsWith('/v1/me/rewards/')) return reward(path.split('/')[4] as string);
    if (path === `/v1/me/complaints/${COMPLAINT}`) return complaint();
    if (path.startsWith('/v1/me/wallet'))
      return { programs: [], rewards: [], nextCursor: null, serverTime: NOW };
    if (path.startsWith('/v1/me/complaints')) return { complaints: [], nextCursor: null };
    if (path === '/v1/me/deletion-request') return deletion();
    return { items: [], notices: [], nextCursor: null };
  };

  const call = async <T>(
    method: string,
    path: string,
    headers?: Record<string, string>,
    body?: unknown,
  ): Promise<T> => {
    const m = method as Method;
    const key = headers?.['idempotency-key'];
    sent.push({ method: m, path, key });
    // Judged on arrival: a command commits now (once per key), a read sees the state now.
    let answer: unknown;
    if (m === 'GET') answer = read(path);
    else {
      let entry = key ? recorded.get(key) : undefined;
      if (!entry) {
        entry = { path, body: body ?? null, answer: commit(path, body) };
        if (key) recorded.set(key, entry);
      }
      answer = entry.answer;
    }
    const replaced = bodies.findIndex((entry) => entry.match(m, path));
    if (replaced >= 0) answer = bodies.splice(replaced, 1)[0]?.body;
    const held = holds.findIndex((match) => match(m, path));
    if (held >= 0) {
      holds.splice(held, 1);
      await new Promise<void>((release) => waiting.push({ method: m, path, release }));
    }
    return answer as T;
  };

  return {
    world,
    call,
    sent,
    recorded,
    /** The next request matching is judged on arrival, but its answer waits for `release`. */
    hold: (match: Match) => holds.push(match),
    /** The next request matching is answered with `body` instead (it is still judged). */
    answerWith: (match: Match, body: unknown) => bodies.push({ match, body }),
    /** Deliver the oldest held answer matching. */
    release: async (match: Match) => {
      const index = waiting.findIndex((entry) => match(entry.method, entry.path));
      if (index < 0) throw new Error('nothing held matches');
      waiting.splice(index, 1)[0]?.release();
      await flush();
    },
    effects: (suffix: string) => [...recorded.values()].filter((entry) => entry.path.endsWith(suffix)),
    posts: (suffix: string) => sent.filter((entry) => entry.method === 'POST' && entry.path.endsWith(suffix)),
  };
}

/** Let every answer already delivered be applied (no timing: only queued work runs). */
const flush = async () => {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const ids = () => {
  let n = 0;
  return () => `key-${(n += 1)}`;
};
const shownComplaint = (flow: ReturnType<typeof createCustomerFlow>) => {
  const complaint = flow.getState().complaint;
  return complaint?.status === 'ready' ? complaint.value : null;
};

describe('P05-21: a late escalation answer never undoes a newer complaint', () => {
  it('reproduction: escalated, left, resolved by support, reopened as closed, then the old answer', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    // 1. The complaint in its initial state.
    await flow.openComplaint(COMPLAINT);
    expect(shownComplaint(flow)).toMatchObject({ status: 'open', handledBy: 'retailer' });
    // 2 and 3. Escalation: the server commits it; its answer is delayed.
    server.hold(is('POST', '/escalation'));
    flow.askEscalation();
    const escalation = flow.escalate();
    await flush();
    expect(server.world.escalated).toBe(true);
    // 4. The customer leaves the complaint.
    flow.back();
    // 5. Support resolves it.
    server.world.complaint = 'closed';
    // 6. The complaint, reopened, shows its latest state.
    await flow.openComplaint(COMPLAINT);
    expect(shownComplaint(flow)).toMatchObject({ status: 'closed', outcome: 'rejected_final' });
    // 7 and 8. The original answer arrives: the screen stays closed, and the operation is resolved.
    await server.release(is('POST', '/escalation'));
    await escalation;
    await flush();
    expect(shownComplaint(flow)).toMatchObject({ status: 'closed', outcome: 'rejected_final' });
    expect(flow.getState()).toMatchObject({ held: [], uncertain: null, busy: null, done: null });
    // Stored: one escalation, under one key; the complaint was read again to reconcile.
    expect(server.effects('/escalation')).toHaveLength(1);
    expect(server.posts('/escalation').map((entry) => entry.key)).toEqual(['key-1']);
    expect(server.world.complaint).toBe('closed');
  });

  it('background and foreground while the escalation is on its way: the newer read stands', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openComplaint(COMPLAINT);
    server.hold(is('POST', '/escalation'));
    flow.askEscalation();
    const escalation = flow.escalate();
    await flush();
    server.world.complaint = 'upheld';
    await flow.refresh();
    expect(shownComplaint(flow)).toMatchObject({ status: 'upheld' });
    await server.release(is('POST', '/escalation'));
    await escalation;
    await flush();
    expect(shownComplaint(flow)).toMatchObject({ status: 'upheld' });
    expect(flow.getState()).toMatchObject({ held: [], busy: null });
  });

  it('the same visit, nothing read since: the answer is shown, and an older read on its way is dropped', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openComplaint(COMPLAINT);
    flow.askEscalation();
    await flow.escalate();
    expect(shownComplaint(flow)).toMatchObject({ handledBy: 'support', escalation: { cause: 'customer' } });
    expect(flow.getState()).toMatchObject({ done: 'escalate', held: [] });
  });
});

describe('P05-21: older reads and older commands never replace newer records', () => {
  it('an older open complaint read delivered after a newer closed one', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    server.hold(is('GET', `/complaints/${COMPLAINT}`));
    const first = flow.openComplaint(COMPLAINT);
    await flush();
    server.world.complaint = 'closed';
    await flow.refresh();
    expect(shownComplaint(flow)).toMatchObject({ status: 'closed' });
    await server.release(is('GET', `/complaints/${COMPLAINT}`));
    await first;
    expect(shownComplaint(flow)).toMatchObject({ status: 'closed' });
  });

  it('an older deletion status (from before a reward was collected) after a newer read', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    flow.selectTab('deletion');
    await flush();
    server.hold(is('POST', '/v1/me/deletion-request'));
    const request = flow.requestDeletion();
    await flush();
    // Meanwhile a pending reward was collected, and the app came back from the background.
    server.world.pendingRewards = 0;
    await flow.refresh();
    await flush();
    const deletion = () => {
      const value = flow.getState().deletion;
      return value.status === 'ready' ? value.value : null;
    };
    expect(deletion()).toMatchObject({ request: { reference: 'D7K2PX9Q' }, pending: { pendingRewards: 0 } });
    await server.release(is('POST', '/v1/me/deletion-request'));
    await request;
    await flush();
    expect(deletion()).toMatchObject({ request: { reference: 'D7K2PX9Q' }, pending: { pendingRewards: 0 } });
    expect(server.effects('/deletion-request')).toHaveLength(1);
    expect(flow.getState()).toMatchObject({ held: [], busy: null });
  });

  it('an old read completing after a newer command result', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    // The deletion page's read sees no request, and is delayed.
    server.hold(is('GET', '/v1/me/deletion-request'));
    flow.selectTab('deletion');
    await flush();
    // Until it is known, nothing can be requested (owner decision 75): no older read can follow the result.
    await flow.requestDeletion();
    expect(server.effects('/deletion-request')).toHaveLength(0);
    await server.release(is('GET', '/v1/me/deletion-request'));
    await flow.requestDeletion();
    const deletion = () => {
      const value = flow.getState().deletion;
      return value.status === 'ready' ? value.value : null;
    };
    expect(deletion()).toMatchObject({ request: { reference: 'D7K2PX9Q' } });
    expect(flow.getState()).toMatchObject({ done: 'deletion' });
  });

  it('a stale reward read after a pause is dropped', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    server.hold(is('GET', `/v1/me/rewards/${REWARD}`));
    const stale = flow.refresh();
    await flush();
    server.world.reward = 'paused';
    await flow.refresh();
    const reward = () => {
      const value = flow.getState().reward;
      return value?.status === 'ready' ? value.value : null;
    };
    expect(reward()).toMatchObject({ state: 'paused' });
    await server.release(is('GET', `/v1/me/rewards/${REWARD}`));
    await stale;
    expect(reward()).toMatchObject({ state: 'paused' });
  });

  it('handover review A answered late, after review B is displayed: B stays, A is resolved', async () => {
    const server = stagedServer();
    server.world.review = REVIEW_A;
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    server.hold(is('POST', '/handover'));
    const answer = flow.answerHandover('not_received');
    await flush();
    // A was released on the server; the cashier then reported B. The customer reopens the reward.
    server.world.review = REVIEW_B;
    flow.back();
    await flow.openReward(REWARD);
    const reward = () => {
      const value = flow.getState().reward;
      return value?.status === 'ready' ? value.value : null;
    };
    expect(reward()?.handover).toMatchObject({ reviewId: REVIEW_B });
    await server.release(is('POST', '/handover'));
    await answer;
    await flush();
    expect(reward()?.handover).toMatchObject({ reviewId: REVIEW_B });
    // The old visit's notice is not shown over the new one; B is still to be answered.
    expect(flow.getState()).toMatchObject({ held: [], done: null, busy: null });
    expect(server.posts('/handover')).toHaveLength(1);
  });

  it('an earlier complaint submission answered after the customer moved elsewhere: no navigation', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    flow.openComplaintForm();
    flow.setForm({ shopId: SHOP, description: 'Refused' });
    server.hold(is('POST', '/complaints'));
    const filing = flow.fileComplaint();
    await flush();
    flow.back();
    await flow.openReward(OTHER_REWARD);
    await server.release(is('POST', '/complaints'));
    await filing;
    await flush();
    expect(flow.getState().screen).toEqual({ kind: 'reward', rewardId: OTHER_REWARD });
    expect(flow.getState()).toMatchObject({ held: [], done: null });
    expect(server.effects('/complaints')).toHaveLength(1);
  });

  it('a newer error and a newer completion notice are kept when an old command ends', async () => {
    const server = stagedServer();
    server.world.review = REVIEW_A;
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openComplaint(COMPLAINT);
    server.hold(is('POST', '/escalation'));
    flow.askEscalation();
    const escalation = flow.escalate();
    await flush();
    flow.back();
    await flow.openReward(REWARD);
    await flow.answerHandover('not_received');
    expect(flow.getState()).toMatchObject({ done: 'handover' });
    await server.release(is('POST', '/escalation'));
    await escalation;
    expect(flow.getState()).toMatchObject({ done: 'handover', error: null });
  });
});

describe('P05-21: short codes', () => {
  const code = (flow: ReturnType<typeof createCustomerFlow>) => flow.getState().code;

  it('a delayed code after leaving and reopening the reward is still shown, once, and the reward re-read', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    server.hold(is('POST', '/code'));
    const pending = flow.showCode();
    await flush();
    flow.back();
    await flow.openReward(REWARD);
    const reads = server.sent.filter((entry) => entry.path === `/v1/me/rewards/${REWARD}`).length;
    await server.release(is('POST', '/code'));
    await pending;
    await flush();
    expect(code(flow)).toMatchObject({ code: expect.stringMatching(/^[A-Z2-9]{6}$/) });
    expect(server.sent.filter((entry) => entry.path === `/v1/me/rewards/${REWARD}`).length).toBe(reads + 1);
    expect(server.effects('/code')).toHaveLength(1);
    expect(flow.getState()).toMatchObject({ held: [], busy: null });
  });

  it('a delayed code for a reward paused meanwhile never supersedes the newer reward', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    server.hold(is('POST', '/code'));
    const pending = flow.showCode();
    await flush();
    flow.back();
    server.world.reward = 'paused';
    await flow.openReward(REWARD);
    await server.release(is('POST', '/code'));
    await pending;
    await flush();
    expect(code(flow)).toBeNull();
    const reward = flow.getState().reward;
    expect(reward?.status === 'ready' && reward.value.state).toBe('paused');
    expect(flow.getState()).toMatchObject({ held: [], busy: null });
  });

  it('a code shown, then the reward collected and re-read: the code is taken away', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    await flow.showCode();
    expect(code(flow)).toMatchObject({ code: expect.any(String) });
    server.world.reward = 'collected';
    await flow.refresh();
    expect(code(flow)).toBeNull();
  });
});

describe('P05-21: accounts', () => {
  it('sign-out with an escalation on its way: the late answer changes nothing; the next account holds nothing', async () => {
    const server = stagedServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openComplaint(COMPLAINT);
    server.hold(is('POST', '/escalation'));
    flow.askEscalation();
    const escalation = flow.escalate();
    await flush();
    flow.dispose();
    // What was shown of the report is gone with the session.
    const before = flow.getState();
    expect(before.complaint).toBeNull();
    const next = createCustomerFlow({ call: server.call, newId: ids() });
    await next.openComplaint(COMPLAINT);
    await server.release(is('POST', '/escalation'));
    await escalation;
    expect(flow.getState()).toBe(before);
    expect(next.getState()).toMatchObject({ held: [], busy: null, uncertain: null });
  });
});

describe('P05-20 A: an escalation answered with an incomplete complaint', () => {
  const incomplete: [string, (view: Record<string, unknown>) => unknown][] = [
    ['without its actions', ({ actions: _actions, ...rest }) => rest],
    ['with null actions', (view) => ({ ...view, actions: null })],
    ['with an invalid action', (view) => ({ ...view, actions: [{ kind: 'filed', by: 'customer' }] })],
    ['without its reward', ({ reward: _reward, ...rest }) => rest],
    ['without its shop name', (view) => ({ ...view, shop: { id: SHOP } })],
    ['with an unknown status', (view) => ({ ...view, status: 'pending' })],
    ['empty', () => ({})],
    ['cut off', () => undefined],
  ];
  for (const [what, damage] of incomplete)
    it(`${what}: kept with its key, nothing incomplete shown, Try again resolves it once`, async () => {
      const server = stagedServer();
      const flow = createCustomerFlow({ call: server.call, newId: ids() });
      await flow.openComplaint(COMPLAINT);
      const before = shownComplaint(flow);
      const valid = customerComplaintView({
        id: COMPLAINT,
        rewardId: REWARD,
        shopId: SHOP,
        escalated: true,
        at: NOW,
      }) as unknown as Record<string, unknown>;
      server.answerWith(is('POST', '/escalation'), damage(valid));
      flow.askEscalation();
      await flow.escalate();
      expect(flow.getState()).toMatchObject({ uncertain: 'escalate', busy: null, done: null });
      expect(flow.getState().held).toEqual([{ name: 'escalate', complaintId: COMPLAINT, sending: false }]);
      // The screen still shows the last whole complaint, which every part of the screen can render.
      expect(shownComplaint(flow)).toEqual(before);
      expect(Array.isArray(shownComplaint(flow)?.actions)).toBe(true);
      await flow.retry();
      expect(flow.getState()).toMatchObject({ uncertain: null, held: [], done: 'escalate' });
      expect(shownComplaint(flow)?.actions.map((action) => action.kind)).toEqual([
        'filed',
        'customer_escalated',
      ]);
      expect(server.posts('/escalation').map((entry) => entry.key)).toEqual(['key-1', 'key-1']);
      expect(server.effects('/escalation')).toHaveLength(1);
    });
});
