import { describe, expect, it } from 'vitest';
import { createCustomerFlow, type RewardSummary } from '../src/customer-flow';
import {
  CURRENT,
  NOW,
  PAST,
  VISITS,
  card,
  cardsApi,
  detail,
  earned,
  rewardPage,
  wallet,
} from './support/cards';

/**
 * A reward belongs to one program for good (owner decision 66B, C1-04). An answer that gives a known reward
 * to another program, or a program another reward, changes nothing, and the next valid one is used.
 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const COFFEE = card('coffee', { balance: 10, completed: true });
const LUNCH = card('lunch', { name: 'Lunch card', brand: 'Olive Crumb' });
const R = 'reward-coffee';
const READY = earned('coffee');
const collected = { state: 'collected', collectedAt: NOW } as const;
const REWARD = `/v1/me/rewards/${R}`;
const program = (id: string) => `/v1/me/programs/${id}`;
const NEXT = `${CURRENT}&cursor=wallet-current.00000000-0000-4000-8000-000000000001`;

async function started(answers: Parameters<typeof cardsApi>[0] = {}) {
  const api = cardsApi({
    [CURRENT]: wallet([COFFEE, LUNCH], [READY]),
    [PAST]: wallet([]),
    [REWARD]: rewardPage(READY),
    [program('coffee')]: detail(COFFEE, { reward: READY }),
    [program('lunch')]: detail(LUNCH),
    ...answers,
  });
  const flow = createCustomerFlow({ call: api.call });
  await flow.start();
  const list = (name: 'wallet' | 'past') => {
    const { items, rewards } = flow.getState()[name];
    return {
      cards: items.map(({ id }) => id),
      rewards: rewards.map(({ id, programId, state }) => `${id} of ${programId} ${state}`),
    };
  };
  return { api, flow, state: flow.getState, list };
}
const BOTH = { cards: ['coffee', 'lunch'], rewards: [`${R} of coffee available`] };

describe('a reward’s own page that names another program', () => {
  it.each<[string, Partial<RewardSummary>]>([
    ['available', {}],
    ['paused', { state: 'paused' }],
    ['collected', collected],
    ['expired', { state: 'expired' }],
  ])('%s: nothing changes, and Try again recovers', async (_, over) => {
    const { api, flow, state, list } = await started({
      [REWARD]: rewardPage({ ...READY, ...over, programId: 'lunch' }),
    });
    const before = state().wallet;
    await flow.openReward(R);
    expect(state().reward).toEqual({ status: 'error', error: {} });
    expect(state().wallet).toEqual(before);
    expect(list('wallet')).toEqual(BOTH);
    expect(list('past')).toEqual({ cards: [], rewards: [] });
    // The right answer, whatever it says of the reward, is used as ever.
    api.answers[REWARD] = rewardPage({ ...READY, ...over });
    await flow.retry();
    expect(state().reward).toMatchObject({ status: 'ready', value: { programId: 'coffee' } });
    flow.back();
    await flush();
    expect(list('wallet').cards).toContain('lunch');
  });

  it('collected for real: only its own card leaves', async () => {
    const { flow, list } = await started({ [REWARD]: rewardPage({ ...READY, ...collected }) });
    await flow.openReward(R);
    expect(list('wallet')).toEqual({ cards: ['lunch'], rewards: [] });
  });

  it('a program that has its own reward does not get another one', async () => {
    const own = earned('lunch');
    const { flow, state, list } = await started({
      [CURRENT]: wallet([COFFEE, { ...LUNCH, balance: 10, completed: true }], [READY, own]),
      '/v1/me/rewards/reward-new': rewardPage({ ...own, id: 'reward-new' }),
    });
    await flow.openReward('reward-new');
    expect(state().reward).toEqual({ status: 'error', error: {} });
    expect(list('wallet').rewards).toEqual([`${R} of coffee available`, 'reward-lunch of lunch available']);
  });

  it('a past reward is not brought back under a current program', async () => {
    const { flow, state, list } = await started({
      [CURRENT]: wallet([LUNCH]),
      [PAST]: wallet([COFFEE], [{ ...READY, ...collected }]),
      [REWARD]: rewardPage({ ...READY, programId: 'lunch' }),
    });
    await flow.openPast();
    await flow.openReward(R);
    expect(state().reward?.status).toBe('error');
    expect(list('wallet')).toEqual({ cards: ['lunch'], rewards: [] });
    expect(list('past')).toEqual({ cards: ['coffee'], rewards: [`${R} of coffee collected`] });
  });

  it('opened from its program: the program under it stays as it was', async () => {
    const { flow, state, list } = await started({
      [REWARD]: rewardPage({ ...READY, ...collected, programId: 'lunch' }),
    });
    await flow.openProgram('coffee');
    await flow.openReward(R);
    expect(state().reward?.status).toBe('error');
    flow.back();
    await flush();
    expect(state()).toMatchObject({
      screen: { kind: 'program', programId: 'coffee' },
      program: { status: 'ready', value: { reward: { id: R, state: 'available' } } },
    });
    flow.back();
    expect(list('wallet')).toEqual(BOTH);
  });
});

describe('the other reads', () => {
  it('a program’s page with the reward of another program is a failure', async () => {
    const taken = detail(LUNCH, { reward: { ...READY, programId: 'lunch' } });
    const { api, flow, state, list } = await started({ [program('lunch')]: taken });
    await flow.openProgram('lunch');
    expect(state().program).toEqual({ status: 'error', error: {} });
    expect(list('wallet')).toEqual(BOTH);
    api.answers[program('lunch')] = detail(LUNCH);
    await flow.retryProgram();
    expect(state().program).toMatchObject({ status: 'ready', value: { reward: null } });
    // Read again on screen: what it showed stays, marked.
    api.answers[program('lunch')] = taken;
    await flow.refresh();
    expect(state().program).toMatchObject({ status: 'ready', value: { reward: null }, stale: {} });
  });

  it('a wallet that moves a reward to another card keeps the earlier one, marked', async () => {
    const { api, flow, state, list } = await started();
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [{ ...READY, programId: 'lunch' }]);
    await flow.refresh();
    expect(state().wallet).toMatchObject({ stale: true, error: {} });
    expect(list('wallet')).toEqual(BOTH);
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [{ ...READY, state: 'paused' }]);
    await flow.retryList('wallet');
    expect(state().wallet).toMatchObject({ stale: false, error: null });
    expect(list('wallet').rewards).toEqual([`${R} of coffee paused`]);
  });

  it('past programs that claim a current reward do not take the card with it', async () => {
    const { api, flow, state, list } = await started({
      [PAST]: wallet([LUNCH], [{ ...READY, ...collected, programId: 'lunch' }]),
    });
    await flow.openPast();
    expect(state().past).toMatchObject({ loaded: false, error: {}, items: [] });
    expect(list('wallet')).toEqual(BOTH);
    api.answers[PAST] = wallet([VISITS]);
    await flow.retryList('past');
    expect(list('past').cards).toEqual(['visits']);
  });

  it('a next page is held to it too, and is read again from the same place', async () => {
    const { api, flow, list, state } = await started({
      [CURRENT]: wallet([COFFEE], [READY], NEXT.split('=').at(-1)),
      [NEXT]: wallet([LUNCH], [{ ...READY, programId: 'lunch' }]),
    });
    await flow.moreWallet();
    expect(state().wallet.error).toEqual({});
    expect(list('wallet')).toEqual({ ...BOTH, cards: ['coffee'] });
    api.answers[NEXT] = wallet([LUNCH]);
    await flow.retryList('wallet');
    expect(list('wallet')).toEqual(BOTH);
    expect(api.sent).toEqual([CURRENT, NEXT, NEXT]);
  });
});

describe('a reward seen for the first time', () => {
  it('is used when nothing about it was known, and on its own card', async () => {
    const { flow, state, list } = await started({ [CURRENT]: wallet([COFFEE, LUNCH]) });
    await flow.openReward(R);
    expect(state().reward?.status).toBe('ready');
    expect(list('wallet')).toEqual(BOTH);
  });

  it('read alone, it gives way to a list or a program, which read both together', async () => {
    const { api, flow, list } = await started({
      [CURRENT]: wallet([COFFEE, LUNCH]),
      [REWARD]: rewardPage({ ...READY, ...collected, programId: 'lunch' }),
    });
    // Nobody could know better yet.
    await flow.openReward(R);
    expect(list('wallet').cards).toEqual(['coffee']);
    await flow.openProgram('coffee');
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [READY]);
    api.sent.length = 0;
    flow.back();
    await flush();
    // The wrongly removed card is brought back by reading its list again.
    expect(api.sent).toEqual([CURRENT]);
    expect(list('wallet')).toEqual(BOTH);
    // From here on the relation is known.
    await flow.openReward(R);
    expect(list('wallet')).toEqual(BOTH);
  });

  it('a wallet read corrects it at once', async () => {
    const { api, flow, list, state } = await started({
      [CURRENT]: wallet([LUNCH, COFFEE]),
      [REWARD]: rewardPage({ ...READY, programId: 'lunch' }),
    });
    await flow.openReward(R);
    api.answers[CURRENT] = wallet([LUNCH, COFFEE], [READY]);
    flow.selectTab('wallet');
    await flush();
    expect(state().wallet.stale).toBe(false);
    expect(list('wallet')).toEqual({ cards: ['lunch', 'coffee'], rewards: BOTH.rewards });
  });
});

describe('what already protected the cards', () => {
  it('a late contradictory answer, after leaving, changes nothing', async () => {
    const { api, flow, state, list } = await started({
      [REWARD]: rewardPage({ ...READY, ...collected, programId: 'lunch' }),
    });
    const release = api.hold(REWARD);
    const opened = flow.openReward(R);
    flow.back();
    await flush();
    release();
    await opened;
    expect(list('wallet')).toEqual(BOTH);
    expect(state().wallet.stale).toBe(false);
  });

  it('what one account knows does not judge another account’s answers', async () => {
    const first = await started();
    first.flow.dispose();
    const second = await started({
      [CURRENT]: wallet([COFFEE, LUNCH]),
      [REWARD]: rewardPage({ ...READY, programId: 'lunch' }),
    });
    await second.flow.openReward(R);
    expect(second.state().reward?.status).toBe('ready');
    expect(first.list('wallet')).toEqual(BOTH);
  });
});
