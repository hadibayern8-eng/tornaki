import { describe, expect, it } from 'vitest';
import { createCustomerFlow } from '../src/customer-flow';

/**
 * Owner decision 53, P05-15 and P05-16, in the app's customer area: a command is captured as one immutable
 * operation when first sent, and only a checked answer ends it. A fake server records each operation once
 * by its key (as the API does) and answers what it recorded; the test decides what reaches the app: the
 * answer, nothing, a server error with an application code, or a body that cannot be used.
 */
const REWARD = '10000000-0000-4000-8000-000000000001';
const SHOP_A = '20000000-0000-4000-8000-00000000000a';
const SHOP_B = '20000000-0000-4000-8000-00000000000b';
const REVIEW_A = '40000000-0000-4000-8000-00000000000a';
const REVIEW_B = '40000000-0000-4000-8000-00000000000b';
const COMPLAINT = '30000000-0000-4000-8000-000000000001';
const NOW = '2027-07-01T10:00:00.000Z';
const facts = {
  programName: 'Christmas Royal',
  description: 'Free coffee',
  kind: 'item',
  percent: null,
  amountMinor: null,
  currency: null,
};

type Delivery = 'answer' | 'lost' | { status: number; code?: string } | { body: unknown } | { hold: true };

function fakeServer() {
  /** What each key recorded: the request first sent with it, and its answer. */
  const recorded = new Map<string, { path: string; body: unknown; answer: unknown }>();
  const sent: { method: string; path: string; key?: string; body?: unknown }[] = [];
  const deliveries: Delivery[] = [];
  const held: ((deliver: () => void) => void)[] = [];
  const releases: (() => void)[] = [];
  let review = REVIEW_A;
  let complaintStatus = 'open';
  const rewardView = () => ({
    id: REWARD,
    programId: 'p1',
    ...facts,
    state: 'available',
    earnedAt: NOW,
    deadline: '2027-07-15T19:00:00.000Z',
    individualDeadline: null,
    extendedUntil: null,
    timeZone: 'Asia/Beirut',
    collectedAt: null,
    handoverPending: review !== '',
    handover: review ? { reviewId: review, reportedAt: NOW, shop: 'Shop A' } : null,
    complaint: null,
    shops: [
      { id: SHOP_A, name: 'Shop A' },
      { id: SHOP_B, name: 'Shop B' },
    ],
    cases: [],
    collectedShop: null,
    serverTime: NOW,
  });
  // The customer's complaint view, whole (the API's `#customerView`).
  const complaint = (shopId: string) => ({
    id: COMPLAINT,
    reference: 'KQ7MZP2A',
    status: complaintStatus,
    outcome: null,
    handledBy: 'retailer',
    escalation: null,
    shop: { id: shopId, name: shopId === SHOP_A ? 'Shop A' : 'Shop B' },
    reward: {
      id: REWARD,
      ...facts,
      emblem: 'cup',
      state: 'available',
      deadline: '2027-07-15T19:00:00.000Z',
      timeZone: 'Asia/Beirut',
    },
    filedAt: NOW,
    firstResponseDueAt: '2027-07-02T10:00:00.000Z',
    firstRespondedAt: null,
    decidedAt: null,
    decisionReason: null,
    appealEnded: false,
    serverTime: NOW,
    description: 'Refused',
    canEscalate: true,
    escalationAllowedUntil: null,
    actions: [{ kind: 'filed', by: 'customer', message: 'Refused', at: NOW }],
  });
  let codes = 0;
  /** The server's effect for one new key (recorded once). */
  const effect = (path: string, body: unknown): unknown => {
    if (path.endsWith('/code')) {
      codes += 1;
      return {
        code: `ABCDE${'FGHJKLMNPQ'[codes % 10]}`,
        recovered: false,
        active: true,
        expiresAt: '2027-07-01T10:10:00.000Z',
        serverTime: NOW,
      };
    }
    if (path.endsWith('/handover')) {
      const { reviewId, answer } = body as { reviewId: string; answer: string };
      if (answer === 'received')
        return {
          state: 'confirmed',
          rewardId: REWARD,
          reviewId,
          reward: facts,
          collectedAt: NOW,
          shop: { name: 'Shop A' },
          replayed: false,
        };
      return { state: 'released', rewardId: REWARD, reviewId, reward: facts, replayed: false };
    }
    if (path.endsWith('/complaints')) return complaint((body as { shopId: string }).shopId);
    if (path.endsWith('/escalation'))
      return {
        ...complaint(SHOP_A),
        handledBy: 'support',
        canEscalate: false,
        escalation: { cause: 'customer', dueAt: NOW, recorded: true },
      };
    if (path === '/v1/me/deletion-request')
      return {
        request: { reference: 'D7K2PX9Q', status: 'received', channel: 'app', receivedAt: NOW },
        pending: { pendingRewards: 1, openComplaints: 0, pendingOutageClaims: 0 },
        processing: 'awaiting_retention_rules',
        recentlyAuthenticated: true,
      };
    return {};
  };
  const call = async <T>(method: string, path: string, headers?: Record<string, string>, body?: unknown) => {
    const key = headers?.['idempotency-key'];
    sent.push({ method, path, key, body });
    if (method === 'GET') {
      if (path.startsWith('/v1/me/rewards/')) return rewardView() as T;
      if (path.startsWith('/v1/me/complaints/')) return complaint(SHOP_A) as T;
      if (path.startsWith('/v1/me/wallet'))
        return { programs: [], rewards: [], nextCursor: null, serverTime: NOW } as T;
      if (path.startsWith('/v1/me/complaints')) return { complaints: [], nextCursor: null } as T;
      if (path === '/v1/me/deletion-request')
        return {
          request: null,
          pending: { pendingRewards: 0, openComplaints: 0, pendingOutageClaims: 0 },
          processing: 'awaiting_retention_rules',
          recentlyAuthenticated: true,
        } as T;
      return {} as T;
    }
    // The server: a new key records its effect; a known key replays it (a different request: refused).
    let entry = key ? recorded.get(key) : undefined;
    if (entry && JSON.stringify(entry.body) !== JSON.stringify(body ?? null))
      throw { code: 'idempotency_key_reused', status: 409 };
    if (!entry) {
      entry = { path, body: body ?? null, answer: effect(path, body) };
      if (key) recorded.set(key, entry);
    }
    const delivery = deliveries.shift() ?? 'answer';
    if (typeof delivery === 'object' && 'hold' in delivery) {
      await new Promise<void>((resolve) => releases.push(resolve));
      return entry.answer as T;
    }
    if (delivery === 'lost') throw { code: 'network' };
    if (typeof delivery === 'object' && 'status' in delivery)
      throw { ...(delivery.code ? { code: delivery.code } : {}), status: delivery.status };
    if (typeof delivery === 'object' && 'body' in delivery) return delivery.body as T;
    return entry.answer as T;
  };
  return {
    call,
    sent,
    recorded,
    held,
    releases,
    deliver: (...next: Delivery[]) => deliveries.push(...next),
    nextReview: (id: string) => (review = id),
    setComplaintStatus: (status: string) => (complaintStatus = status),
    posts: (suffix: string) => sent.filter((entry) => entry.method === 'POST' && entry.path.endsWith(suffix)),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const ids = () => {
  let n = 0;
  return () => `key-${(n += 1)}`;
};
const effects = (server: ReturnType<typeof fakeServer>, suffix: string) =>
  [...server.recorded.values()].filter((entry) => entry.path.endsWith(suffix));

describe('P05-15 A: an interrupted complaint is resent exactly as it was first sent', () => {
  it('changing the shop and the text after a lost answer never sends the changed report', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    flow.openComplaintForm();
    flow.setForm({ shopId: SHOP_A, description: 'Refused at Shop A' });
    server.deliver('lost');
    await flow.fileComplaint();
    expect(flow.getState()).toMatchObject({ uncertain: 'complaint', busy: null });
    expect(flow.getState().held).toEqual([
      {
        name: 'complaint',
        rewardId: REWARD,
        shopId: SHOP_A,
        description: 'Refused at Shop A',
        sending: false,
      },
    ]);
    // The form is held as it was sent: edits are ignored.
    flow.setForm({ shopId: SHOP_B, description: 'Something else at Shop B' });
    expect(flow.getState().form).toEqual({ shopId: SHOP_A, description: 'Refused at Shop A' });
    // Leaving and coming back shows the same held report; Try again sends it with its key.
    flow.back();
    await flow.openReward(REWARD);
    flow.openComplaintForm();
    expect(flow.getState().form).toEqual({ shopId: SHOP_A, description: 'Refused at Shop A' });
    expect(flow.getState().uncertain).toBe('complaint');
    await flow.retry();
    await flush();
    const posts = server.posts('/complaints');
    expect(posts.map((entry) => [entry.key, entry.body])).toEqual([
      ['key-1', { shopId: SHOP_A, description: 'Refused at Shop A' }],
      ['key-1', { shopId: SHOP_A, description: 'Refused at Shop A' }],
    ]);
    expect(effects(server, '/complaints')).toHaveLength(1);
    expect(flow.getState().screen).toEqual({
      kind: 'complaint',
      complaintId: COMPLAINT,
      rewardId: REWARD,
    });
    expect(flow.getState().held).toEqual([]);
  });

  it('a definite refusal ends the operation: the next press is a new report from the form', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    flow.openComplaintForm();
    flow.setForm({ shopId: SHOP_A, description: 'First' });
    server.deliver({ status: 409, code: 'complaint_open' });
    await flow.fileComplaint();
    expect(flow.getState()).toMatchObject({ uncertain: null, error: { code: 'complaint_open' }, held: [] });
    flow.setForm({ shopId: SHOP_B, description: 'Second' });
    await flow.fileComplaint();
    expect(server.posts('/complaints').map((entry) => [entry.key, entry.body])).toEqual([
      ['key-1', { shopId: SHOP_A, description: 'First' }],
      ['key-2', { shopId: SHOP_B, description: 'Second' }],
    ]);
  });
});

describe('P05-15 B: a handover answer stays bound to its review', () => {
  it('after a re-read shows review B, either button resends the answer to review A', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    server.deliver('lost');
    await flow.answerHandover('received');
    // The app comes back from the background; meanwhile review A ended and review B was reported.
    server.nextReview(REVIEW_B);
    await flow.refresh();
    expect(flow.getState()).toMatchObject({ uncertain: 'handover' });
    expect(flow.getState().held).toEqual([
      { name: 'handover', rewardId: REWARD, reviewId: REVIEW_A, answer: 'received', sending: false },
    ]);
    server.deliver('lost');
    await flow.answerHandover('not_received');
    expect(flow.getState()).toMatchObject({ uncertain: 'handover' });
    await flow.retry();
    const posts = server.posts('/handover');
    expect(posts.map((entry) => [entry.key, entry.body])).toEqual([
      ['key-1', { reviewId: REVIEW_A, answer: 'received' }],
      ['key-1', { reviewId: REVIEW_A, answer: 'received' }],
      ['key-1', { reviewId: REVIEW_A, answer: 'received' }],
    ]);
    expect(effects(server, '/handover')).toHaveLength(1);
    expect(flow.getState().held).toEqual([]);
    // Resolved: an answer to review B is a new, deliberate operation.
    await flow.answerHandover('not_received');
    expect(server.posts('/handover').at(-1)).toMatchObject({
      key: 'key-2',
      body: { reviewId: REVIEW_B, answer: 'not_received' },
    });
  });

  it('an answer for another review or reward is no answer: the original stays unresolved', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    server.deliver({
      body: {
        state: 'confirmed',
        rewardId: REWARD,
        reviewId: REVIEW_B,
        reward: facts,
        collectedAt: NOW,
        shop: { name: 'A' },
        replayed: true,
      },
    });
    await flow.answerHandover('received');
    expect(flow.getState()).toMatchObject({ uncertain: 'handover', done: null });
    await flow.retry();
    expect(flow.getState()).toMatchObject({ uncertain: null, done: 'handover', held: [] });
    expect(server.posts('/handover').map((entry) => entry.key)).toEqual(['key-1', 'key-1']);
  });
});

describe('P05-15 C: a late answer from an earlier visit never overwrites the newer one', () => {
  it('a delayed code, Back, the same reward reopened and answered meanwhile, then the old answer', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    server.deliver({ hold: true });
    const late = flow.showCode();
    expect(flow.getState().busy).toBe('code');
    flow.back();
    await flow.openReward(REWARD);
    // The code request is still on its way: it is shown as such, and not sent again.
    expect(flow.getState().busy).toBe('code');
    await flow.showCode();
    expect(server.posts('/code')).toHaveLength(1);
    // Another legitimate command on the new visit completes first.
    await flow.answerHandover('not_received');
    expect(flow.getState()).toMatchObject({ done: 'handover', busy: 'code' });
    server.releases[0]?.();
    await late;
    // The old answer ends its own operation and shows its code, but leaves the newer notice alone.
    expect(flow.getState()).toMatchObject({ done: 'handover', busy: null, uncertain: null, held: [] });
    expect(flow.getState().code).toMatchObject({ code: expect.any(String) });
  });

  it('a late failure of an earlier visit shows the unresolved command, not its error over the new visit', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = async <T>(
      method: string,
      path: string,
      headers?: Record<string, string>,
      body?: unknown,
    ) => {
      if (path.endsWith('/code')) {
        await gate;
        throw { code: 'internal_error', status: 500 };
      }
      return server.call<T>(method, path, headers, body);
    };
    const second = createCustomerFlow({ call: slow, newId: ids() });
    await second.openReward(REWARD);
    const pending = second.showCode();
    second.back();
    await second.openReward(REWARD);
    await second.answerHandover('received');
    release();
    await pending;
    expect(second.getState()).toMatchObject({ done: 'handover', error: null, uncertain: 'code' });
    void flow;
  });
});

describe('P05-15 and P05-16: every uncertain outcome keeps the exact operation', () => {
  const uncertain: [string, Delivery][] = [
    ['network disconnection', 'lost'],
    ['HTTP 500 with an application code', { status: 500, code: 'internal_error' }],
    ['HTTP 502 from a gateway', { status: 502 }],
    ['HTTP 503 with an application code', { status: 503, code: 'reward_codes_unavailable' }],
    ['HTTP 504 with an application code', { status: 504, code: 'gateway_timeout' }],
    ['an empty successful body', { body: {} }],
    ['a truncated or invalid body (read as nothing)', { body: undefined }],
    ['a malformed body', { body: 'ok' }],
    [
      'a code without its recovery flag',
      { body: { code: null, active: true, expiresAt: null, serverTime: NOW } },
    ],
    [
      'a code in the wrong format',
      {
        body: {
          code: 'abc',
          recovered: false,
          active: true,
          expiresAt: '2027-07-01T10:10:00.000Z',
          serverTime: NOW,
        },
      },
    ],
    [
      'an invalid expiry',
      { body: { code: 'ABCDEF', recovered: false, active: true, expiresAt: 'soon', serverTime: NOW } },
    ],
    [
      'a code already expired by the server clock',
      { body: { code: 'ABCDEF', recovered: false, active: true, expiresAt: NOW, serverTime: NOW } },
    ],
  ];
  for (const [what, delivery] of uncertain)
    it(`short code, ${what}: the key is kept and the same request resent; one code issued`, async () => {
      const server = fakeServer();
      const flow = createCustomerFlow({ call: server.call, newId: ids() });
      await flow.openReward(REWARD);
      server.deliver(delivery);
      await flow.showCode();
      expect(flow.getState()).toMatchObject({ uncertain: 'code', busy: null, code: null });
      await flow.retry();
      expect(flow.getState()).toMatchObject({ uncertain: null, held: [] });
      expect(server.posts('/code').map((entry) => entry.key)).toEqual(['key-1', 'key-1']);
      expect(effects(server, '/code')).toHaveLength(1);
    });

  it('a recovered answer ends the operation; the next press is an intentional new code', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    server.deliver('lost', {
      body: {
        code: null,
        recovered: true,
        active: true,
        expiresAt: '2027-07-01T10:10:00.000Z',
        serverTime: NOW,
      },
    });
    await flow.showCode();
    await flow.retry();
    expect(flow.getState()).toMatchObject({ code: { recovered: true }, uncertain: null });
    await flow.showCode();
    expect(flow.getState().code).toMatchObject({ code: expect.stringMatching(/^[A-Z2-9]{6}$/) });
    expect(server.posts('/code').map((entry) => entry.key)).toEqual(['key-1', 'key-1', 'key-2']);
    expect(effects(server, '/code')).toHaveLength(2);
  });

  it('escalation and deletion keep their key after a 5xx with a code; a valid answer ends them', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openComplaint(COMPLAINT);
    server.deliver({ status: 503, code: 'service_unavailable' }, { body: { id: COMPLAINT } });
    flow.askEscalation();
    await flow.escalate();
    expect(flow.getState().uncertain).toBe('escalate');
    await flow.retry(); // an incomplete complaint: still unknown
    expect(flow.getState().uncertain).toBe('escalate');
    await flow.retry();
    expect(flow.getState()).toMatchObject({ uncertain: null, done: 'escalate' });
    expect(server.posts('/escalation').map((entry) => entry.key)).toEqual(['key-1', 'key-1', 'key-1']);
    flow.selectTab('deletion');
    await flush();
    server.deliver({ status: 500, code: 'internal_error' }, { body: { request: null } });
    // Neither answer says what became of the request, so the status is read. It shows none, and only another press
    // sends the same request again; Try again never does (owner decision 75, C4-F11).
    for (let lost = 0; lost < 2; lost += 1) {
      await flow.requestDeletion();
      await flush();
      expect(flow.getState()).toMatchObject({ uncertain: null, held: [{ notRecorded: true }] });
      await flow.retry();
      await flush();
      expect(server.posts('/deletion-request')).toHaveLength(lost + 1);
    }
    await flow.requestDeletion();
    expect(flow.getState()).toMatchObject({ uncertain: null, held: [], done: 'deletion' });
    expect(server.posts('/deletion-request').map((entry) => entry.key)).toEqual(['key-2', 'key-2', 'key-2']);
    expect(effects(server, '/deletion-request')).toHaveLength(1);
  });

  it('a request never answered ends at its deadline as uncertain, never busy for ever', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids(), deadlineMs: 30 });
    await flow.openReward(REWARD);
    server.deliver({ hold: true });
    await flow.showCode();
    expect(flow.getState()).toMatchObject({ busy: null, uncertain: 'code' });
    await flow.retry();
    expect(flow.getState()).toMatchObject({ uncertain: null, code: { code: expect.any(String) } });
    expect(server.posts('/code').map((entry) => entry.key)).toEqual(['key-1', 'key-1']);
  });

  it('not judged (signed out, too many attempts) ends a first attempt but never an unknown one', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    server.deliver({ status: 429, code: 'rate_limited' });
    await flow.showCode();
    expect(flow.getState()).toMatchObject({ uncertain: null, held: [], error: { code: 'rate_limited' } });
    server.deliver('lost', { status: 401, code: 'session_expired' });
    await flow.showCode();
    await flow.retry();
    expect(flow.getState()).toMatchObject({ uncertain: 'code' });
    await flow.retry();
    expect(server.posts('/code').map((entry) => entry.key)).toEqual(['key-1', 'key-2', 'key-2', 'key-2']);
  });

  it('another account starts with nothing held; answers after the session ended change nothing', async () => {
    const server = fakeServer();
    const flow = createCustomerFlow({ call: server.call, newId: ids() });
    await flow.openReward(REWARD);
    server.deliver('lost');
    await flow.answerHandover('received');
    expect(flow.getState().held).toHaveLength(1);
    flow.dispose();
    const next = createCustomerFlow({ call: server.call, newId: ids() });
    await next.openReward(REWARD);
    expect(next.getState()).toMatchObject({ held: [], uncertain: null });
  });
});
