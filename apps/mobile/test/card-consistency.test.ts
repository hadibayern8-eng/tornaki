import { describe, expect, it } from 'vitest';
import { createCustomerFlow, type RewardSummary } from '../src/customer-flow';
import {
  CURRENT,
  NOW,
  PAST,
  POINTS,
  VISITS,
  card,
  cardsApi,
  detail,
  earned,
  rewardPage,
  wallet,
  openWallet,
} from './support/cards';

/**
 * The wallet, the past programs, a program and a reward say the same thing, whichever was read last, and an
 * answer that cannot be used changes nothing (owner decision 66A: C1-01, C1-02, C1-03).
 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const COFFEE = card('coffee');
const FULL = card('coffee', { balance: 10, completed: true });
const READY = earned('coffee');
const COLLECTED = earned('coffee', { state: 'collected', collectedAt: NOW });
const PROGRAM = '/v1/me/programs/coffee';
const REWARD = '/v1/me/rewards/reward-coffee';
const NEXT = `${CURRENT}&cursor=wallet-current.00000000-0000-4000-8000-0000000000a2`;

async function started(answers: Parameters<typeof cardsApi>[0] = {}) {
  const api = cardsApi({
    [CURRENT]: wallet([COFFEE, VISITS], [], 'wallet-current.00000000-0000-4000-8000-0000000000a2'),
    [NEXT]: wallet([POINTS]),
    [PAST]: wallet([]),
    [PROGRAM]: detail(COFFEE),
    '/v1/me/programs/visits': detail(VISITS),
    ...answers,
  });
  const flow = createCustomerFlow({ call: api.call });
  await openWallet(flow);
  const list = (name: 'wallet' | 'past') => {
    const { items, rewards } = flow.getState()[name];
    return { cards: items.map(({ id }) => id), rewards: rewards.map(({ id, state }) => `${id} ${state}`) };
  };
  return { api, flow, state: flow.getState, list };
}

describe('a reward earned since the wallet was read (C1-01)', () => {
  it('is in the wallet after the program showed it, once, without reading the wallet again', async () => {
    const { api, flow, state, list } = await started();
    await flow.moreWallet();
    expect(state().wallet.rewards).toEqual([]);
    api.answers[PROGRAM] = detail(FULL, { reward: READY });
    for (let visit = 0; visit < 3; visit += 1) {
      await flow.openProgram('coffee');
      flow.back();
      await flush();
    }
    expect(list('wallet')).toEqual({
      cards: ['coffee', 'visits', 'points'],
      rewards: ['reward-coffee available'],
    });
    expect(state().wallet).toMatchObject({
      nextCursor: null,
      items: [{ balance: 10, completed: true }, {}, {}],
    });
    expect(api.sent.filter((path) => path.startsWith(CURRENT))).toEqual([CURRENT, NEXT]);
  });

  it.each(['paused', 'available'] as const)('stands in the order of its program: %s', async (now) => {
    const { api, flow, list } = await started({
      [CURRENT]: wallet([COFFEE, VISITS, POINTS], [earned('points')]),
    });
    api.answers[PROGRAM] = detail(FULL, { reward: earned('coffee', { state: now }) });
    await flow.openProgram('coffee');
    expect(list('wallet').rewards).toEqual([`reward-coffee ${now}`, 'reward-points available']);
  });

  it('from the reward’s own page too, and replaces what was known of it', async () => {
    const { api, flow, state, list } = await started({
      [CURRENT]: wallet([FULL, VISITS], [READY]),
      [REWARD]: rewardPage(earned('coffee', { state: 'paused' })),
    });
    await flow.openReward(READY.id);
    expect(list('wallet').rewards).toEqual(['reward-coffee paused']);
    api.answers[REWARD] = rewardPage(READY);
    await flow.refresh();
    expect(list('wallet').rewards).toEqual(['reward-coffee available']);
    expect(state().wallet.items).toHaveLength(2);
  });

  it('of a program on a page not loaded yet comes with that page, even one asked for earlier', async () => {
    const booked = card('points', { ...POINTS, balance: 100, completed: true });
    const { api, flow, state, list } = await started({
      '/v1/me/rewards/reward-points': rewardPage(earned('points')),
    });
    const release = api.hold(NEXT);
    const more = flow.moreWallet();
    await flow.openReward('reward-points');
    // Its program is not among the cards: nothing is shown without it.
    expect(list('wallet')).toEqual({ cards: ['coffee', 'visits'], rewards: [] });
    release();
    await more;
    expect(list('wallet')).toEqual({
      cards: ['coffee', 'visits', 'points'],
      rewards: ['reward-points available'],
    });
    api.answers['/v1/me/programs/points'] = detail(booked, { reward: earned('points') });
    await flow.openProgram('points');
    expect(state().wallet.items[2]).toMatchObject({ balance: 100 });
    expect(list('wallet').rewards).toHaveLength(1);
  });

  it('is not undone by a wallet asked for before the program', async () => {
    const { api, flow, list } = await started();
    const release = api.hold(CURRENT);
    const refreshed = flow.refresh();
    api.answers[PROGRAM] = detail(FULL, { reward: READY });
    await flow.openProgram('coffee');
    release();
    await refreshed;
    expect(list('wallet').rewards).toEqual(['reward-coffee available']);
  });

  it('is not undone by a program asked for before the wallet', async () => {
    const { api, flow, state, list } = await started();
    const release = api.hold(PROGRAM);
    const opened = flow.openProgram('coffee');
    // Left while it is on its way.
    flow.back();
    api.answers[CURRENT] = wallet([FULL, VISITS], [READY]);
    await flow.refresh();
    release();
    await opened;
    expect(state().wallet.items[0]).toMatchObject({ balance: 10 });
    expect(list('wallet').rewards).toEqual(['reward-coffee available']);
  });

  it('a program asked for before its reward’s own page shows the newer reward', async () => {
    const { api, flow, state } = await started({
      [CURRENT]: wallet([FULL], [READY]),
      [PROGRAM]: detail(FULL, { reward: READY }),
      [REWARD]: rewardPage({ ...COLLECTED, collectedShop: 'Hamra' }),
    });
    await flow.openProgram('coffee');
    const release = api.hold(PROGRAM);
    const again = flow.refresh();
    await flow.openReward(READY.id);
    release();
    await again;
    expect(state().program).toMatchObject({ value: { reward: { state: 'collected' } } });
  });

  it.each([
    ['the session ended', 'dispose'],
    ['another account signed in', 'replace'],
  ])('is dropped when %s meanwhile', async (_, how) => {
    const { api, flow, state } = await started();
    api.answers[PROGRAM] = detail(FULL, { reward: READY });
    const release = api.hold(PROGRAM);
    const opened = flow.openProgram('coffee');
    flow.dispose();
    const shown = state();
    const other = await started({ [CURRENT]: wallet(how === 'replace' ? [VISITS] : []) });
    release();
    await opened;
    expect(state()).toBe(shown);
    expect(other.state().wallet.rewards).toEqual([]);
    expect(other.state().program).toBeNull();
  });
});

describe('a program is in one list (C1-02)', () => {
  const ended = card('coffee', { status: 'ended', balance: 8 });
  const over = card('coffee', { status: 'ended', balance: 10, completed: true });
  const later = '2027-01-07T20:00:00.000Z';
  const longer = { deadline: later, individualDeadline: later, extendedUntil: later };
  const asked = { reviewId: 'v1', reportedAt: NOW, shop: 'Hamra' };

  it('collected: out of the wallet, in the past programs, with the pages and the cursor kept', async () => {
    const { api, flow, state, list } = await started({
      [CURRENT]: wallet([FULL, VISITS], [READY], 'wallet-current.00000000-0000-4000-8000-0000000000a2'),
    });
    api.answers[PROGRAM] = detail(FULL, { reward: COLLECTED });
    api.answers[PAST] = wallet([FULL], [COLLECTED]);
    await flow.openProgram('coffee');
    // Not put among past programs that were never read.
    expect(state().past).toMatchObject({ loaded: false, items: [] });
    flow.back();
    await flush();
    expect(list('wallet')).toEqual({ cards: ['visits'], rewards: [] });
    await flow.openPast();
    expect(list('past')).toEqual({ cards: ['coffee'], rewards: ['reward-coffee collected'] });
    flow.back();
    await flush();
    expect(list('wallet').cards).toEqual(['visits']);
    // The place in the list is still known to the server, and the wallet was never read again.
    await flow.moreWallet();
    expect(list('wallet').cards).toEqual(['visits', 'points']);
    expect(api.sent.filter((path) => path.startsWith(CURRENT))).toEqual([CURRENT, NEXT]);
  });

  it('the card a page ends with may leave; the next page still follows it', async () => {
    const gone = card('visits', { ...VISITS, balance: 5, completed: true });
    const { api, flow, list } = await started({
      '/v1/me/programs/visits': detail(gone, {
        reward: earned('visits', { state: 'collected', collectedAt: NOW }),
      }),
    });
    await flow.openProgram('visits');
    flow.back();
    await flow.moreWallet();
    expect(list('wallet').cards).toEqual(['coffee', 'points']);
    expect(api.sent.at(-1)).toBe(NEXT);
  });

  it('the past programs alone tell it too, without opening the program', async () => {
    const { flow, list } = await started({
      [CURRENT]: wallet([FULL, VISITS], [READY]),
      [PAST]: wallet([FULL], [COLLECTED]),
    });
    await flow.openPast();
    flow.back();
    expect(list('wallet')).toEqual({ cards: ['visits'], rewards: [] });
  });

  it.each<[string, typeof COFFEE, RewardSummary | null, 'wallet' | 'past']>([
    ['ended without a reward', ended, null, 'past'],
    ['ended with its reward expired', over, earned('coffee', { state: 'expired' }), 'past'],
    ['ended, its reward to collect until later', over, earned('coffee', longer), 'wallet'],
    [
      'ended, its paused reward kept until later',
      over,
      earned('coffee', { ...longer, state: 'paused' }),
      'wallet',
    ],
    ['ended with a question open', over, earned('coffee', { state: 'expired', handover: asked }), 'wallet'],
    ['running with a paused reward', FULL, earned('coffee', { state: 'paused' }), 'wallet'],
    ['running with a question open', FULL, earned('coffee', { handover: asked }), 'wallet'],
  ])('%s', async (_, program, reward, where) => {
    const { api, flow, state } = await started();
    api.answers[PROGRAM] = detail(program, { reward });
    await flow.openProgram('coffee');
    expect(state().program).toMatchObject({ status: 'ready' });
    flow.back();
    expect(state().wallet.items.some(({ id }) => id === 'coffee')).toBe(where === 'wallet');
    expect(state().wallet.rewards).toHaveLength(where === 'wallet' && reward ? 1 : 0);
  });

  it('a question answered on the reward’s page moves the program', async () => {
    const waiting = earned('coffee', { state: 'expired', handover: asked });
    const { api, flow, list } = await started({
      [CURRENT]: wallet([over, VISITS], [waiting]),
      [REWARD]: rewardPage(waiting),
    });
    await flow.openReward(READY.id);
    expect(list('wallet').cards).toEqual(['coffee', 'visits']);
    api.answers[REWARD] = rewardPage({ ...waiting, handover: null });
    await flow.refresh();
    expect(list('wallet')).toEqual({ cards: ['visits'], rewards: [] });
  });

  it('back among the current ones (a new pickup window): the wallet is read again when shown', async () => {
    const again = earned('coffee', longer);
    const { api, flow, list } = await started({
      [CURRENT]: wallet([VISITS]),
      [PAST]: wallet([over, POINTS], [earned('coffee', { state: 'expired' })]),
      [PROGRAM]: detail(over, { reward: again }),
    });
    await flow.openPast();
    await flow.openProgram('coffee');
    flow.back();
    await flush();
    expect(list('past')).toEqual({ cards: ['points'], rewards: [] });
    api.answers[CURRENT] = wallet([over, VISITS], [again]);
    const before = api.sent.length;
    flow.back();
    await flush();
    expect(api.sent.slice(before)).toEqual([CURRENT]);
    expect(list('wallet')).toEqual({ cards: ['coffee', 'visits'], rewards: ['reward-coffee available'] });
  });

  it('the two lists answered out of order: the one asked for last decides', async () => {
    const { api, flow, list } = await started({ [CURRENT]: wallet([FULL, VISITS], [READY]) });
    const release = api.hold(CURRENT);
    const older = flow.refresh();
    api.answers[PAST] = wallet([FULL], [COLLECTED]);
    await flow.openPast();
    release();
    await older;
    expect(list('wallet')).toEqual({ cards: ['visits'], rewards: [] });
    expect(list('past').cards).toEqual(['coffee']);
  });

  it('collected while the app was away: the reward on screen, then the wallet, tell it', async () => {
    const { api, flow, list, state } = await started({
      [CURRENT]: wallet([FULL, VISITS], [READY]),
      [PROGRAM]: detail(FULL, { reward: READY }),
      [REWARD]: rewardPage(READY),
    });
    await flow.openProgram('coffee');
    await flow.openReward(READY.id);
    api.answers[REWARD] = rewardPage({ ...COLLECTED, collectedShop: 'Hamra' });
    api.answers[PROGRAM] = detail(FULL, { reward: COLLECTED });
    api.answers[CURRENT] = wallet([VISITS]);
    await flow.refresh();
    expect(list('wallet').cards).toEqual(['visits']);
    flow.back();
    await flush();
    expect(state().program).toMatchObject({ value: { reward: { state: 'collected' } } });
    flow.back();
    await flush();
    expect(list('wallet')).toEqual({ cards: ['visits'], rewards: [] });
  });

  it('500 programs with rewards: one leaves, 499 stay in order, each once', async () => {
    const programs = Array.from({ length: 500 }, (_, n) => card(`p${n}`, { balance: 10, completed: true }));
    const { api, flow, list } = await started({
      [CURRENT]: wallet(
        programs,
        programs.map(({ id }) => earned(id)),
      ),
    });
    api.answers['/v1/me/programs/p250'] = detail(programs[250] as typeof COFFEE, {
      reward: earned('p250', { state: 'collected', collectedAt: NOW }),
    });
    await flow.openProgram('p250');
    const left = programs.map(({ id }) => id).filter((id) => id !== 'p250');
    expect(list('wallet')).toEqual({ cards: left, rewards: left.map((id) => `reward-${id} available`) });
  });
});

describe('an answer that cannot be used (C1-03)', () => {
  const BAD: [string, unknown][] = [
    ['nothing', {}],
    ['a reward without its deadline', wallet([FULL], [{ ...READY, deadline: undefined } as never])],
    ['a reward in no real zone', wallet([FULL], [{ ...READY, timeZone: 'Bad/Zone' }])],
    ['a reward of no program', wallet([VISITS], [READY])],
    ['another target than its rule', wallet([card('coffee', { threshold: 999 })])],
    ['one card saying two things', wallet([COFFEE, FULL])],
    ['no word on the next page', { ...wallet([COFFEE]), nextCursor: undefined }],
    ['the cursor of another list', wallet([COFFEE], [], 'wallet-past.00000000-0000-4000-8000-0000000000a1')],
  ];

  it.each(BAD)('first read: %s is a failure, not an empty wallet, and Try again recovers', async (_, bad) => {
    const { api, flow, state, list } = await started({ [CURRENT]: bad });
    expect(state().wallet).toMatchObject({
      loaded: false,
      loading: false,
      error: {},
      items: [],
      rewards: [],
    });
    api.answers[CURRENT] = wallet([FULL], [READY]);
    await flow.retryList('wallet');
    expect(state().wallet).toMatchObject({ loaded: true, error: null });
    expect(list('wallet').rewards).toHaveLength(1);
  });

  it.each(BAD)('refresh: %s changes nothing but the warning, and Try again recovers', async (_, bad) => {
    const { api, flow, state } = await started({ [CURRENT]: wallet([FULL, VISITS], [READY]) });
    const { items, rewards, nextCursor, serverTime, readAt } = state().wallet;
    api.answers[CURRENT] = bad;
    await flow.refresh();
    expect(state().wallet).toEqual({
      items,
      rewards,
      nextCursor,
      serverTime,
      // Still the time of the last reading that succeeded.
      readAt,
      loaded: true,
      loading: false,
      error: {},
      stale: true,
    });
    // Its reason stays on screen while it is tried again.
    const release = api.hold(CURRENT);
    api.answers[CURRENT] = wallet([VISITS]);
    const retried = flow.retryList('wallet');
    expect(state().wallet).toMatchObject({ loading: true, stale: true, error: {} });
    release();
    await retried;
    expect(state().wallet).toMatchObject({ stale: false, error: null, items: [{ id: 'visits' }] });
  });

  it.each([
    ...BAD,
    ['itself again', wallet([POINTS], [], 'wallet-current.00000000-0000-4000-8000-0000000000a2')],
  ] as [string, unknown][])(
    'next page: %s keeps the pages and the cursor, and Try again reads that page',
    async (_, bad) => {
      const { api, flow, state, list } = await started({ [NEXT]: bad });
      await flow.moreWallet();
      expect(state().wallet).toMatchObject({
        error: {},
        nextCursor: 'wallet-current.00000000-0000-4000-8000-0000000000a2',
        loaded: true,
      });
      expect(state().wallet.stale).toBeFalsy();
      expect(list('wallet').cards).toEqual(['coffee', 'visits']);
      api.answers[NEXT] = wallet([POINTS]);
      await flow.retryList('wallet');
      expect(list('wallet').cards).toEqual(['coffee', 'visits', 'points']);
      expect(api.sent).toEqual([CURRENT, NEXT, NEXT]);
    },
  );

  it('a later bad answer leaves no trace in what is known', async () => {
    const { api, flow, list, state } = await started();
    api.answers[PROGRAM] = detail(FULL, { reward: { ...READY, timeZone: 'Bad/Zone' } });
    await flow.openProgram('coffee');
    expect(state().program).toEqual({ status: 'error', error: {} });
    flow.back();
    api.answers[REWARD] = { ...rewardPage(READY), deadline: 'soon' };
    await flow.openReward(READY.id);
    expect(state().reward).toEqual({ status: 'error', error: {} });
    flow.back();
    await flush();
    expect(state().wallet.items[0]).toMatchObject({ balance: 7 });
    expect(list('wallet').rewards).toEqual([]);
  });

  it('a program read again and not usable stays as it was, marked, until a read succeeds', async () => {
    const { api, flow, state } = await started();
    await flow.openProgram('coffee');
    for (const bad of [{ fail: { code: 'network' } }, detail(card('coffee', { timeZone: 'Bad/Zone' }))]) {
      api.answers[PROGRAM] = bad;
      await flow.refresh();
      expect(state().program).toMatchObject({
        status: 'ready',
        value: { program: { balance: 7 } },
        stale: 'fail' in bad ? { code: 'network' } : {},
      });
      expect(state().shops.items).toHaveLength(2);
    }
    api.answers[PROGRAM] = detail(card('coffee', { balance: 9 }));
    await flow.retryProgram();
    expect(state().program).toEqual({ status: 'ready', value: detail(card('coffee', { balance: 9 })) });
  });

  it('a reward read meanwhile does not take the warning off the program', async () => {
    const { api, flow, state } = await started({
      [CURRENT]: wallet([FULL], [READY]),
      [PROGRAM]: detail(FULL, { reward: READY }),
      [REWARD]: rewardPage(earned('coffee', { state: 'paused' })),
    });
    await flow.openProgram('coffee');
    api.answers[PROGRAM] = { fail: { code: 'network' } };
    await flow.refresh();
    await flow.openReward(READY.id);
    expect(state().program).toMatchObject({
      value: { reward: { state: 'paused' } },
      stale: { code: 'network' },
    });
  });

  it('a page of shops that repeats itself keeps the shops and offers it again', async () => {
    const next = '/v1/me/programs/coffee/shops?cursor=program-shops.00000000-0000-4000-8000-0000000000c2';
    const { api, flow, state } = await started({
      [PROGRAM]: detail(COFFEE, {
        shopCount: 3,
        nextCursor: 'program-shops.00000000-0000-4000-8000-0000000000c2',
      }),
      [next]: {
        shops: [{ id: 's3', name: 'Jbeil' }],
        nextCursor: 'program-shops.00000000-0000-4000-8000-0000000000c2',
      },
    });
    await flow.openProgram('coffee');
    flow.openShops();
    await flow.moreShops();
    expect(state().shops).toMatchObject({
      error: {},
      nextCursor: 'program-shops.00000000-0000-4000-8000-0000000000c2',
      items: [{}, {}],
    });
    api.answers[next] = { shops: [{ id: 's3', name: 'Jbeil' }], nextCursor: null };
    await flow.moreShops();
    expect(state().shops).toMatchObject({ error: null, nextCursor: null, items: [{}, {}, {}] });
  });
});
