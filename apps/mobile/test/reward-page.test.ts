import { describe, expect, it } from 'vitest';
import { createCustomerFlow, noticeReward, type NoticeView } from '../src/customer-flow';
import { CURRENT, NOW, card, cardsApi, detail, earned, rewardPage, wallet } from './support/cards';

/**
 * One reward's page and its code (owner decision 68, C2), without React Native: what stays when a read
 * fails (C2-R01), where Back leads, and what a notice opens (C2-R03).
 */
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
const PAGE = `/v1/me/rewards/${A}`;
const CODE = `${PAGE}/code`;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const at = (seconds: number) => new Date(Date.parse(NOW) + seconds * 1000).toISOString();
const issued = (code = 'ABCDE2', over = {}) => ({
  code,
  recovered: false,
  active: true,
  expiresAt: at(600),
  serverTime: NOW,
  ...over,
});
const FACTS = {
  brand: 'Cedar Cup',
  balance: 10,
  threshold: 10,
  earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee' },
  returnPolicy: 'pause_until_requalified',
} as const;
const page = (over = {}) => rewardPage({ ...earned('coffee', { id: A }), ...FACTS, ...over });
const COFFEE = card('coffee', { balance: 10, completed: true });
const notice = (over: Partial<NoticeView> = {}): NoticeView => ({
  id: 'n1',
  kind: 'reward_ready',
  deliveredAt: NOW,
  pickupUntil: null,
  timeZone: null,
  complaintReference: null,
  rewardId: A,
  ...over,
});

async function started(answers: Parameters<typeof cardsApi>[0] = {}, clock = { ms: Date.parse(NOW) }) {
  const api = cardsApi({
    [CURRENT]: wallet([COFFEE], [earned('coffee', { id: A })]),
    [PAGE]: page(),
    [CODE]: issued(),
    '/v1/me/programs/coffee': detail(COFFEE, { reward: earned('coffee', { id: A }) }),
    '/v1/me/notices': { notices: [notice()], nextCursor: null },
    '/v1/me/history': { items: [], nextCursor: null },
    ...answers,
  });
  const flow = createCustomerFlow({ call: api.call, now: () => clock.ms });
  await flow.start();
  return { api, flow, state: flow.getState, clock };
}
async function withCode(answers: Parameters<typeof cardsApi>[0] = {}) {
  const all = await started(answers);
  await all.flow.openReward(A);
  await all.flow.showCode();
  expect(all.state().code).toMatchObject({ rewardId: A, code: 'ABCDE2' });
  return { ...all, code: all.state().code, posts: () => all.api.sent.filter((p) => p.startsWith('POST')) };
}

describe('C2-R01: the code on screen when the reward is read again', () => {
  it.each([
    ['no connection', { code: 'network' }],
    ['a server fault', { code: 'internal', status: 500 }],
    ['a gateway page', { status: 502 }],
    ['too many requests', { code: 'rate_limited', status: 429 }],
  ])('%s: the exact code and its end stay, marked, and nothing is issued', async (_name, fail) => {
    const { api, flow, state, code, posts } = await withCode();
    api.answers[PAGE] = { fail };
    await flow.refresh();
    expect(state().code).toEqual(code);
    expect(state().reward).toMatchObject({
      status: 'ready',
      stale: { ...('code' in fail && { code: fail.code }) },
    });
    expect(posts()).toHaveLength(1);
    api.answers[PAGE] = page();
    await flow.refresh();
    expect(state().code).toEqual(code);
    expect(state().reward).not.toHaveProperty('stale');
    expect(posts()).toHaveLength(1);
  });

  it('an answer that cannot be used is a failed read too', async () => {
    const { api, flow, state, code } = await withCode();
    api.answers[PAGE] = page({ id: B, programId: 'books' });
    await flow.refresh();
    expect(state()).toMatchObject({ code, reward: { status: 'ready', value: { id: A }, stale: {} } });
  });

  it.each([
    ['paused', page({ state: 'paused' })],
    ['expired', page({ state: 'expired', deadline: at(-60) })],
    ['collected', page({ state: 'collected', collectedAt: NOW, collectedShop: 'Shop 1' })],
    [
      'handed over without a confirmation',
      page({ handoverPending: true, handover: { reviewId: B, reportedAt: NOW, shop: 'Shop 1' } }),
    ],
  ])('the server says it is %s: the code goes', async (_name, answer) => {
    const { api, flow, state } = await withCode();
    api.answers[PAGE] = answer;
    await flow.refresh();
    expect(state().reward).toMatchObject({ status: 'ready', value: { id: A } });
    expect(state().code).toBeNull();
  });

  it.each([
    { code: 'reward_not_found', status: 404 },
    { code: 'unauthenticated', status: 401 },
    { code: 'forbidden', status: 403 },
  ])('the server refuses the reward or the session ($code): the code goes, with the reward', async (fail) => {
    const { api, flow, state } = await withCode();
    api.answers[PAGE] = { fail };
    await flow.refresh();
    expect(state()).toMatchObject({ code: null, reward: { status: 'error', error: { code: fail.code } } });
  });

  it('outlasts the shops, the terms and a report opened from its reward, without a new code', async () => {
    const { flow, state, code, posts } = await withCode();
    flow.openPickup();
    expect(state()).toMatchObject({ screen: { kind: 'pickup' }, code });
    flow.back();
    await flush();
    expect(state()).toMatchObject({ screen: { kind: 'reward' }, code });
    await flow.openTerms();
    expect(state()).toMatchObject({ screen: { kind: 'program' }, program: { status: 'ready' }, code });
    // Its reward, from its terms, is the page they were opened from.
    await flow.openReward(A);
    expect(state()).toMatchObject({ screen: { kind: 'reward', rewardId: A }, code });
    expect(state().screen).not.toHaveProperty('from');
    flow.openComplaintForm();
    flow.back();
    await flush();
    expect(state()).toMatchObject({ screen: { kind: 'reward' }, code });
    expect(posts()).toHaveLength(1);
  });

  it('is never shown on another reward, and is gone once its own is left', async () => {
    const { api, flow, state } = await withCode({
      [`/v1/me/rewards/${B}`]: page({ id: B, programId: 'books' }),
    });
    await flow.openReward(B);
    expect(state()).toMatchObject({ code: null, reward: { value: { id: B } } });
    await flow.openReward(A);
    expect(state().code).toBeNull();
    await flow.showCode();
    flow.back();
    await flush();
    expect(state()).toMatchObject({ screen: { kind: 'tabs' }, code: null });
    expect(api.sent.filter((path) => path.startsWith('POST'))).toHaveLength(2);
  });

  it('sign-out or another account: the code goes at once, and a late one is dropped', async () => {
    const { api, flow, state } = await withCode();
    flow.dispose();
    expect(state().code).toBeNull();
    const other = await started();
    await other.flow.openReward(A);
    const release = other.api.hold(CODE);
    const late = other.flow.showCode();
    other.flow.dispose();
    release();
    await late;
    expect(other.state().code).toBeNull();
    expect(api.sent).not.toBe(other.api.sent);
  });

  it('a late failure of an earlier read changes nothing after a newer answer', async () => {
    const { api, flow, state } = await withCode();
    api.answers[PAGE] = { fail: { code: 'network' } };
    const release = api.hold(PAGE);
    const old = flow.refresh();
    release();
    api.answers[PAGE] = page({ state: 'paused' });
    await Promise.all([old, flow.refresh()]);
    expect(state()).toMatchObject({ code: null, reward: { value: { state: 'paused' } } });
    expect(state().reward).not.toHaveProperty('stale');
  });

  it('its end is the server’s: a slow answer never makes it last longer', async () => {
    const all = await started();
    await all.flow.openReward(A);
    const release = all.api.hold(CODE);
    // The phone's clock is an hour ahead; the answer takes nine seconds.
    all.clock.ms += 3_600_000;
    const asked = all.clock.ms;
    const shown = all.flow.showCode();
    all.clock.ms += 9_000;
    release();
    await shown;
    const { code } = all.state();
    if (!code || !('code' in code)) throw new Error('no code');
    expect(Date.parse(code.expiresAt) + code.skewMs).toBe(asked + 600_000);
  });
});

describe('C2-R01: a new code', () => {
  it('unknown outcome: the code shown stays, marked as held, and Try again sends the same request', async () => {
    const { api, flow, state, code } = await withCode();
    api.answers[CODE] = { fail: { code: 'network' } };
    await flow.showCode();
    expect(state()).toMatchObject({ code, uncertain: 'code', held: [{ name: 'code' }] });
    api.answers[CODE] = issued('FGHJK3');
    await flow.retry();
    expect(state()).toMatchObject({ code: { rewardId: A, code: 'FGHJK3' }, uncertain: null, held: [] });
  });

  it('issued but not to be shown: the earlier code, which it replaced, goes', async () => {
    const { api, flow, state } = await withCode();
    api.answers[CODE] = issued('ABCDE2', { code: null, recovered: true });
    await flow.showCode();
    expect(state().code).toEqual({ rewardId: A, recovered: true });
  });

  it('a late one is kept while the shops of its reward are shown', async () => {
    const { api, flow, state } = await started();
    await flow.openReward(A);
    const release = api.hold(CODE);
    const late = flow.showCode();
    flow.openPickup();
    release();
    await late;
    expect(state()).toMatchObject({ screen: { kind: 'pickup' }, code: { rewardId: A, code: 'ABCDE2' } });
  });

  it.each(['reward_paused', 'reward_expired', 'reward_already_collected', 'reward_reserved'])(
    'refused (%s): the old one goes, the reason stays and the reward is read again',
    async (refusal) => {
      const { api, flow, state } = await withCode();
      api.answers[CODE] = { fail: { code: refusal, status: 409 } };
      const reads = api.sent.filter((path) => path === PAGE).length;
      await flow.showCode();
      await flush();
      expect(state()).toMatchObject({ code: null, error: { code: refusal }, uncertain: null });
      expect(api.sent.filter((path) => path === PAGE)).toHaveLength(reads + 1);
    },
  );

  it('asked for too often: nothing was replaced, so the code stays', async () => {
    const { api, flow, state, code } = await withCode();
    api.answers[CODE] = { fail: { code: 'rate_limited', status: 429 } };
    await flow.showCode();
    expect(state()).toMatchObject({ code, error: { code: 'rate_limited' } });
  });
});

describe('C2-R03: a notice opens its reward', () => {
  it.each(['reward_ready', 'reward_resumed', 'pickup_available'])(
    '%s, and Back finds the list as left',
    async (kind) => {
      const { api, flow, state } = await started({
        '/v1/me/notices': { notices: [notice({ kind })], nextCursor: null },
      });
      flow.selectTab('notices');
      await flush();
      const list = state().notices;
      await flow.openNotice(notice({ kind }));
      expect(state()).toMatchObject({
        tab: 'notices',
        screen: { kind: 'reward', rewardId: A, notice: true },
        reward: { status: 'ready', value: { id: A } },
      });
      const requests = api.sent.length;
      flow.back();
      await flush();
      expect(state()).toMatchObject({ tab: 'notices', screen: { kind: 'tabs' } });
      expect(state().notices).toEqual(list);
      expect(api.sent).toHaveLength(requests);
    },
  );

  it.each([
    ['another kind', { kind: 'reward_paused' }],
    ['a review', { kind: 'handover_reported' }],
    ['no reward', { rewardId: null }],
    ['an older API', { rewardId: undefined }],
    ['a malformed identifier', { rewardId: '../wallet' }],
    ['not text', { rewardId: 7 as unknown as string }],
  ])('%s opens nothing', async (_name, over) => {
    const { api, flow, state } = await started();
    flow.selectTab('notices');
    await flush();
    const requests = api.sent.length;
    expect(noticeReward(notice(over))).toBeNull();
    await flow.openNotice(notice(over));
    expect(state().screen).toEqual({ kind: 'tabs' });
    expect(api.sent).toHaveLength(requests);
  });

  it('a reward that is gone says so; one that could not be read is read again', async () => {
    const { api, flow, state } = await started({ [PAGE]: { fail: { code: 'network' } } });
    flow.selectTab('notices');
    await flush();
    await flow.openNotice(notice());
    expect(state().reward).toEqual({ status: 'error', error: { code: 'network' } });
    api.answers[PAGE] = { fail: { code: 'reward_not_found', status: 404 } };
    await flow.refresh();
    expect(state().reward).toMatchObject({ status: 'error', error: { code: 'reward_not_found' } });
    flow.back();
    expect(state()).toMatchObject({ tab: 'notices', screen: { kind: 'tabs' } });
  });

  it('the answer of a notice left is never shown over what was opened since', async () => {
    const { api, flow, state } = await started({
      [`/v1/me/rewards/${B}`]: page({ id: B, programId: 'books' }),
    });
    flow.selectTab('notices');
    await flush();
    const release = api.hold(PAGE);
    const first = flow.openNotice(notice());
    flow.back();
    await flow.openNotice(notice({ rewardId: B }));
    release();
    await first;
    expect(state()).toMatchObject({ screen: { rewardId: B }, reward: { value: { id: B } } });
  });

  it('its shops, terms and report lead back to it, and then to the notices', async () => {
    const { flow, state } = await started();
    flow.selectTab('notices');
    await flush();
    await flow.openNotice(notice());
    for (const open of [flow.openPickup, flow.openTerms, flow.openComplaintForm]) {
      await open();
      expect(state().screen.kind).not.toBe('reward');
      flow.back();
      await flush();
      expect(state()).toMatchObject({ tab: 'notices', screen: { kind: 'reward', notice: true } });
    }
    flow.back();
    expect(state()).toMatchObject({ tab: 'notices', screen: { kind: 'tabs' } });
  });

  it('a page of notices still on its way can be asked for again after Back', async () => {
    const { api, flow, state } = await started({
      '/v1/me/notices': { notices: [notice()], nextCursor: 'n2' },
      '/v1/me/notices?cursor=n2': { notices: [notice({ id: 'n2' })], nextCursor: null },
    });
    flow.selectTab('notices');
    await flush();
    const release = api.hold('/v1/me/notices?cursor=n2');
    const more = flow.moreNotices();
    await flow.openNotice(notice());
    release();
    await more;
    flow.back();
    expect(state().notices.loading).toBe(false);
    await flow.moreNotices();
    expect(state().notices.items.map(({ id }) => id)).toEqual(['n1', 'n2']);
  });
});

describe('the ways out of a reward', () => {
  it('the history of a collected reward leads back to it', async () => {
    const { flow, state } = await started({
      [PAGE]: page({ state: 'collected', collectedAt: NOW, collectedShop: 'Shop 1' }),
    });
    await flow.openReward(A);
    flow.openHistory();
    await flush();
    expect(state()).toMatchObject({ tab: 'history', screen: { kind: 'tabs' } });
    flow.back();
    await flush();
    expect(state()).toMatchObject({ tab: 'wallet', screen: { kind: 'reward', rewardId: A } });
    flow.back();
    expect(state()).toMatchObject({ tab: 'wallet', screen: { kind: 'tabs' } });
  });

  it('a reward opened from its program returns there, also after its terms', async () => {
    const { flow, state } = await started();
    await flow.openProgram('coffee');
    await flow.openReward(A);
    await flow.openTerms();
    flow.back();
    await flush();
    flow.back();
    await flush();
    expect(state().screen).toEqual({ kind: 'program', programId: 'coffee', past: false });
  });
});
