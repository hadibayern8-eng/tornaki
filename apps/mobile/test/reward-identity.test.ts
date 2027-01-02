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
  openWallet,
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
  await openWallet(flow);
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
    // Nothing of the first account stays (owner decision 87, C8-D10).
    expect(first.list('wallet')).toEqual({ cards: [], rewards: [] });
  });
});

/**
 * Whose reward it is outlasts an answer that leaves it out (owner decision 66C, C1-06): what is shown
 * follows the newest answer, who owns the reward does not change.
 */
describe('a known reward, after an answer without it', () => {
  const TAKEN = earned('lunch', { id: R });
  const NONE = { cards: ['coffee', 'lunch'], rewards: [] };
  /** Known to be of the coffee card, then left out `times` times. */
  async function omitted(answers: Parameters<typeof cardsApi>[0] = {}, times = 1) {
    const opened = await started(answers);
    expect(opened.list('wallet')).toEqual(BOTH);
    opened.api.answers[CURRENT] = wallet([COFFEE, LUNCH]);
    for (let time = 0; time < times; time += 1) await opened.flow.refresh();
    // The omission itself is believed: nothing is kept on screen because it was known once.
    expect(opened.state().wallet).toMatchObject({ stale: false, error: null });
    expect(opened.list('wallet')).toEqual(NONE);
    return opened;
  }

  it.each([1, 3])('left out %i time(s), a wallet cannot give it to another card', async (times) => {
    const { api, flow, state, list } = await omitted({}, times);
    const before = state().wallet.items;
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [TAKEN]);
    await flow.refresh();
    expect(state().wallet).toMatchObject({ stale: true, error: {}, items: before });
    expect(list('wallet')).toEqual(NONE);
    // The right answer is used as ever.
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [READY]);
    await flow.retryList('wallet');
    expect(state().wallet).toMatchObject({ stale: false, error: null });
    expect(list('wallet')).toEqual(BOTH);
  });

  it.each<[string, Partial<RewardSummary>]>([
    ['available', {}],
    ['collected', collected],
  ])('its own page, %s, cannot name another card or remove it', async (_, over) => {
    const { api, flow, state, list } = await omitted({ [REWARD]: rewardPage({ ...TAKEN, ...over }) });
    await flow.openReward(R);
    expect(state().reward).toEqual({ status: 'error', error: {} });
    expect(list('wallet')).toEqual(NONE);
    api.answers[REWARD] = rewardPage({ ...READY, ...over });
    await flow.retry();
    expect(state().reward).toMatchObject({ status: 'ready', value: { programId: 'coffee' } });
    expect(list('wallet').cards).toContain('lunch');
  });

  it('a program’s page cannot take it, whichever page left it out', async () => {
    const { api, flow, state, list } = await started({ [program('coffee')]: detail(COFFEE) });
    await flow.openProgram('coffee');
    expect(state().program).toMatchObject({ status: 'ready', value: { reward: null } });
    flow.back();
    expect(list('wallet')).toEqual(NONE);
    api.answers[program('lunch')] = detail(LUNCH, { reward: TAKEN });
    await flow.openProgram('lunch');
    expect(state().program).toEqual({ status: 'error', error: {} });
    expect(list('wallet')).toEqual(NONE);
    api.answers[program('lunch')] = detail(LUNCH);
    await flow.retryProgram();
    expect(state().program).toMatchObject({ status: 'ready', value: { reward: null } });
  });

  it('a next page and the past programs cannot take it', async () => {
    const { api, flow, state, list } = await omitted({
      [PAST]: wallet([LUNCH], [{ ...TAKEN, ...collected }]),
      [NEXT]: wallet([VISITS], [earned('visits', { id: R })]),
    });
    await flow.openPast();
    expect(state().past).toMatchObject({ loaded: false, error: {}, items: [] });
    flow.back();
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [], NEXT.split('=').at(-1));
    await flow.refresh();
    await flow.moreWallet();
    expect(state().wallet.error).toEqual({});
    expect(list('wallet')).toEqual(NONE);
  });

  it('a past reward, left out, does not come back under a current card', async () => {
    const { api, flow, state, list } = await started({
      [CURRENT]: wallet([LUNCH]),
      [PAST]: wallet([COFFEE], [{ ...READY, ...collected }]),
    });
    await flow.openPast();
    api.answers[PAST] = wallet([{ ...COFFEE, status: 'ended' }]);
    await flow.refresh();
    expect(list('past')).toEqual({ cards: ['coffee'], rewards: [] });
    api.answers[CURRENT] = wallet([LUNCH], [TAKEN]);
    flow.selectTab('wallet');
    await flush();
    expect(state().wallet).toMatchObject({ stale: true, error: {} });
    expect(list('wallet')).toEqual({ cards: ['lunch'], rewards: [] });
    expect(list('past').cards).toEqual(['coffee']);
  });

  it('its card cannot get another reward instead', async () => {
    const other = { ...READY, id: 'reward-new' };
    const { api, flow, state, list } = await omitted({
      '/v1/me/rewards/reward-new': rewardPage(other),
      [program('coffee')]: detail(COFFEE, { reward: other }),
    });
    await flow.openReward('reward-new');
    expect(state().reward).toEqual({ status: 'error', error: {} });
    flow.back();
    await flow.openProgram('coffee');
    expect(state().program).toEqual({ status: 'error', error: {} });
    flow.back();
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [other]);
    await flow.refresh();
    expect(state().wallet).toMatchObject({ stale: true, error: {} });
    expect(list('wallet')).toEqual(NONE);
  });

  it.each<[string, Partial<RewardSummary>]>([
    ['available', {}],
    ['paused', { state: 'paused' }],
    ['extended', { deadline: '2027-01-07T20:00:00.000Z', extendedUntil: '2027-01-07T20:00:00.000Z' }],
    ['under review', { handover: { reviewId: 'v1', reportedAt: NOW, shop: 'Hamra' }, handoverPending: true }],
  ])('comes back to its own card: %s', async (_, over) => {
    const now = { ...READY, ...over };
    const { api, flow, state, list } = await omitted({ [REWARD]: rewardPage(now) });
    await flow.openReward(R);
    expect(state().reward?.status).toBe('ready');
    flow.back();
    expect(state().wallet.rewards).toMatchObject([{ id: R, programId: 'coffee', ...over }]);
    // Read alone now, it is still the reward the wallet showed: another card cannot take it.
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [TAKEN]);
    await flow.refresh();
    expect(state().wallet.stale).toBe(true);
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [now]);
    await flow.refresh();
    expect(state().wallet).toMatchObject({ stale: false, rewards: [over] });
    expect(list('wallet').cards).toEqual(['coffee', 'lunch']);
  });

  it.each<[string, Partial<RewardSummary>]>([
    ['collected', collected],
    ['expired', { state: 'expired' }],
  ])('%s since: only its own card leaves', async (_, over) => {
    const { flow, list } = await omitted({ [REWARD]: rewardPage({ ...READY, ...over }) });
    await flow.openReward(R);
    expect(list('wallet')).toEqual({ cards: ['lunch'], rewards: [] });
  });

  it('late contradictory answers change nothing', async () => {
    const { api, flow, state, list } = await omitted({
      [REWARD]: rewardPage({ ...TAKEN, ...collected }),
      [program('lunch')]: detail(LUNCH, { reward: TAKEN }),
    });
    const release = [api.hold(REWARD), api.hold(program('lunch'))];
    const reads = [flow.openReward(R)];
    flow.back();
    reads.push(flow.openProgram('lunch'));
    flow.back();
    for (const letGo of release) letGo();
    await Promise.all(reads);
    await flush();
    expect(list('wallet')).toEqual(NONE);
    expect(state().wallet.stale).toBe(false);
  });

  it('is known from an answer that came too late to be shown', async () => {
    const { api, flow, state, list } = await started({ [CURRENT]: wallet([COFFEE, LUNCH]) });
    const release = api.hold(program('coffee'));
    const opened = flow.openProgram('coffee');
    flow.back();
    await flow.refresh();
    release();
    await opened;
    expect(list('wallet')).toEqual(NONE);
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [TAKEN]);
    await flow.refresh();
    expect(state().wallet.stale).toBe(true);
    expect(list('wallet')).toEqual(NONE);
  });

  it('two answers at the same moment: the one that contradicts the other is not kept', async () => {
    const { api, flow, state, list } = await started({
      [CURRENT]: wallet([COFFEE, LUNCH]),
      [REWARD]: rewardPage({ ...TAKEN, ...collected }),
    });
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [READY]);
    const release = [api.hold(REWARD), api.hold(CURRENT)];
    const refreshed = flow.refresh();
    const opened = flow.openReward(R);
    for (const letGo of release) letGo();
    await Promise.all([refreshed, opened]);
    expect(state().reward).toEqual({ status: 'error', error: {} });
    expect(list('wallet')).toEqual(BOTH);
  });

  it('read alone and never confirmed, an answer without it leaves the pair open', async () => {
    const { api, flow, state, list } = await started({
      [CURRENT]: wallet([COFFEE, LUNCH]),
      [REWARD]: rewardPage(TAKEN),
    });
    await flow.openReward(R);
    flow.back();
    await flow.refresh();
    expect(list('wallet')).toEqual(NONE);
    api.answers[CURRENT] = wallet([COFFEE, LUNCH], [READY]);
    await flow.refresh();
    expect(state().wallet.stale).toBe(false);
    expect(list('wallet')).toEqual(BOTH);
  });

  it('the next customer of the phone starts without it', async () => {
    const first = await omitted();
    first.flow.dispose();
    const second = await started({ [CURRENT]: wallet([COFFEE, LUNCH], [TAKEN]) });
    expect(second.state().wallet).toMatchObject({ error: null, stale: false });
    expect(second.list('wallet').rewards).toEqual([`${R} of lunch available`]);
    expect(first.list('wallet')).toEqual({ cards: [], rewards: [] });
  });
});
