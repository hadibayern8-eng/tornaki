import { describe, expect, it } from 'vitest';
import { cardScreens, createCustomerFlow } from '../src/customer-flow';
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
 * The loyalty cards' flow (owner decision 66, C1), without React Native: opening a program and coming
 * back, late and wrong answers, pages, failed refreshes and the end of the session.
 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const COFFEE = card('coffee');
const reward = earned('coffee');

async function started(answers: Parameters<typeof cardsApi>[0] = {}) {
  const api = cardsApi({
    [CURRENT]: wallet([COFFEE, VISITS], [], 'wallet-current.00000000-0000-4000-8000-0000000000a2'),
    [`${CURRENT}&cursor=wallet-current.00000000-0000-4000-8000-0000000000a2`]: wallet([POINTS]),
    '/v1/me/programs/coffee': detail(COFFEE),
    '/v1/me/programs/visits': detail(VISITS),
    ...answers,
  });
  const flow = createCustomerFlow({ call: api.call });
  await openWallet(flow);
  return { api, flow, state: flow.getState };
}
const ids = (items: { id: string }[]) => items.map(({ id }) => id);

describe('opening a program', () => {
  it('and coming back leaves the loaded pages as they were, without another request', async () => {
    const { api, flow, state } = await started();
    await flow.moreWallet();
    const before = state().wallet.items;
    expect(ids(before)).toEqual(['coffee', 'visits', 'points']);
    await flow.openProgram('coffee');
    expect(state()).toMatchObject({ screen: { kind: 'program' }, program: { status: 'ready' } });
    const requests = api.sent.length;
    flow.back();
    await flush();
    expect(state().screen).toEqual({ kind: 'tabs' });
    expect(state().wallet.items).toEqual(before.map((item) => expect.objectContaining({ id: item.id })));
    expect(api.sent).toHaveLength(requests);
    expect(api.sent.filter((path) => !path.startsWith('/v1/me/'))).toEqual([]);
  });

  it('a page still on its way arrives in the wallet underneath', async () => {
    const { api, flow, state } = await started();
    const release = api.hold(`${CURRENT}&cursor=wallet-current.00000000-0000-4000-8000-0000000000a2`);
    const more = flow.moreWallet();
    // A second press while it is on its way asks for nothing.
    await flow.moreWallet();
    await flow.openProgram('coffee');
    release();
    await more;
    expect(ids(state().wallet.items)).toEqual(['coffee', 'visits', 'points']);
    expect(state().wallet.loading).toBe(false);
    expect(api.sent.filter((path) => path.includes('cursor'))).toHaveLength(1);
  });

  it('the answer of a program left or replaced is never shown', async () => {
    const { api, flow, state } = await started();
    const release = api.hold('/v1/me/programs/coffee');
    const first = flow.openProgram('coffee');
    flow.back();
    await flow.openProgram('visits');
    release();
    await first;
    expect(state().program).toMatchObject({ status: 'ready', value: { program: { id: 'visits' } } });
  });

  it('brings its card up to date; a list answer asked for earlier does not undo it', async () => {
    const { api, flow, state } = await started();
    const release = api.hold(CURRENT);
    const refreshed = flow.refresh();
    const done = card('coffee', { balance: 10, completed: true });
    api.answers['/v1/me/programs/coffee'] = detail(done, { reward });
    await flow.openProgram('coffee');
    expect(state().wallet.items[0]).toMatchObject({ balance: 10, completed: true });
    release();
    await refreshed;
    expect(state().wallet.items[0]).toMatchObject({ balance: 10, completed: true });
    // A list asked for later is newer again.
    flow.back();
    api.answers[CURRENT] = wallet([card('coffee', { balance: 4 })]);
    await flow.refresh();
    expect(state().wallet.items).toMatchObject([{ balance: 4 }]);
  });

  it.each([
    ['nothing', null],
    ['another program', detail(VISITS)],
    ['no terms', { ...detail(COFFEE), rewardTerms: undefined }],
    ['an unknown rule', detail(card('coffee', { earning: { mechanic: 'wheel' } as never }))],
    ['a damaged date', detail(card('coffee', { endsAt: 'soon' }))],
    ['a shop without a name', { ...detail(COFFEE), shops: [{ id: 's1' }] }],
    ['another program’s reward', detail(COFFEE, { reward: earned('visits') })],
  ])('an answer with %s is a failure; Try again reads only the program', async (_, answer) => {
    const { api, flow, state } = await started({ '/v1/me/programs/coffee': answer });
    await flow.openProgram('coffee');
    // Not the phone's connection: nothing says so.
    expect(state().program).toEqual({ status: 'error', error: {} });
    expect(state().wallet.items[0]).toMatchObject({ balance: 7 });
    api.answers['/v1/me/programs/coffee'] = detail(COFFEE);
    await flow.retryProgram();
    expect(state().program?.status).toBe('ready');
    const requests = api.sent.length;
    flow.back();
    await flush();
    expect(api.sent).toHaveLength(requests);
  });

  it('after the app was in the background, everything is read again when it is shown', async () => {
    const { api, flow, state } = await started();
    await flow.openProgram('coffee');
    api.sent.length = 0;
    await flow.refresh();
    expect(api.sent).toEqual(['/v1/me/programs/coffee']);
    api.answers[CURRENT] = wallet([card('coffee', { balance: 9 })]);
    flow.back();
    // The cards stay on screen meanwhile.
    expect(state().wallet).toMatchObject({ loaded: true, loading: true, items: [{ id: 'coffee' }, {}] });
    await flush();
    expect(api.sent).toEqual(['/v1/me/programs/coffee', CURRENT]);
    expect(state().wallet.items).toMatchObject([{ balance: 9 }]);
  });
});

describe('the way back', () => {
  it('walks through every level: shops, program, past programs, wallet', async () => {
    const { flow, state } = await started({ [PAST]: wallet([COFFEE]) });
    await flow.openPast();
    await flow.openProgram('coffee');
    flow.openShops();
    const seen = [cardScreens(state().screen).map(({ kind }) => kind)];
    for (let step = 0; step < 3; step += 1) {
      flow.back();
      seen.push(cardScreens(state().screen).map(({ kind }) => kind));
    }
    expect(seen).toEqual([['past', 'program', 'shops'], ['past', 'program'], ['past'], []]);
  });

  it('a reward, its report form and its report return to the program they were opened from', async () => {
    const collected = rewardPage({ ...reward, state: 'collected', collectedAt: NOW, collectedShop: 'Hamra' });
    const { api, flow, state } = await started({
      '/v1/me/programs/coffee': detail(COFFEE, { reward }),
      '/v1/me/rewards/reward-coffee': collected,
      '/v1/me/complaints/c1': { id: 'c1' },
    });
    await flow.openProgram('coffee');
    await flow.openReward(reward.id);
    // What the reward's own page shows is on its program and card at once.
    expect(state().program).toMatchObject({ value: { reward: { state: 'collected' } } });
    flow.openComplaintForm();
    expect(cardScreens(state().screen)).toHaveLength(1);
    flow.back();
    await flush();
    expect(state().screen).toMatchObject({ kind: 'reward', from: { kind: 'program' } });
    await flow.openComplaint('c1');
    flow.back();
    await flush();
    const requests = api.sent.length;
    flow.back();
    await flush();
    expect(state().screen).toEqual({ kind: 'program', programId: 'coffee', past: false });
    expect(api.sent).toHaveLength(requests);
    flow.back();
    expect(state().screen).toEqual({ kind: 'tabs' });
  });

  it('the history opened from the past programs returns to them, and from the wallet to the wallet', async () => {
    const { flow, state } = await started({
      [PAST]: wallet([COFFEE]),
      '/v1/me/history': { items: [], nextCursor: null },
    });
    await flow.openPast();
    flow.openHistory();
    expect(state()).toMatchObject({ tab: 'history', screen: { kind: 'tabs' } });
    flow.back();
    expect(state()).toMatchObject({ tab: 'wallet', screen: { kind: 'past' } });
    flow.back();
    flow.openHistory();
    flow.back();
    expect(state()).toMatchObject({ tab: 'wallet', screen: { kind: 'tabs' } });
    await flush();
  });
});

describe('the lists', () => {
  it('a failed refresh keeps the cards, marked as old, and Try again reads the first page', async () => {
    const { api, flow, state } = await started();
    api.answers[CURRENT] = { fail: { code: 'network' } };
    await flow.refresh();
    expect(state().wallet).toMatchObject({ stale: true, error: { code: 'network' }, items: [{}, {}] });
    api.answers[CURRENT] = wallet([POINTS]);
    await flow.retryList('wallet');
    expect(state().wallet).toMatchObject({ stale: false, error: null, items: [{ id: 'points' }] });
  });

  it('a failed next page keeps the cards as current, and Try again reads that page', async () => {
    const next = `${CURRENT}&cursor=wallet-current.00000000-0000-4000-8000-0000000000a2`;
    const { api, flow, state } = await started({ [next]: { fail: { code: 'network' } } });
    await flow.moreWallet();
    expect(state().wallet).toMatchObject({ error: { code: 'network' }, items: [{}, {}] });
    expect(state().wallet.stale).toBeFalsy();
    api.answers[next] = wallet([VISITS, POINTS, POINTS]);
    await flow.retryList('wallet');
    // A card that comes again is shown once.
    expect(ids(state().wallet.items)).toEqual(['coffee', 'visits', 'points']);
  });

  it('an unusable first page is a failure, not an empty wallet', async () => {
    for (const body of [{}, { programs: [{ id: 'x' }], rewards: [] }, { programs: [COFFEE] }]) {
      const { state } = await started({ [CURRENT]: body });
      expect(state().wallet).toMatchObject({ loaded: false, error: {}, items: [] });
    }
  });

  it('only the latest of two refreshes counts', async () => {
    const { api, flow, state } = await started();
    const release = api.hold(CURRENT);
    const slow = flow.refresh();
    api.answers[CURRENT] = wallet([POINTS]);
    const fast = flow.refresh();
    release();
    await Promise.all([slow, fast]);
    expect(ids(state().wallet.items)).toEqual(['points']);
  });

  it('the shops come page by page, each once; a page of a program left is dropped', async () => {
    const next = '/v1/me/programs/coffee/shops?cursor=program-shops.00000000-0000-4000-8000-0000000000c2';
    const { api, flow, state } = await started({
      '/v1/me/programs/coffee': detail(COFFEE, {
        shopCount: 3,
        nextCursor: 'program-shops.00000000-0000-4000-8000-0000000000c2',
      }),
      [next]: { fail: { code: 'network' } },
    });
    await flow.openProgram('coffee');
    flow.openShops();
    await flow.moreShops();
    expect(state().shops).toMatchObject({ error: { code: 'network' }, items: [{}, {}] });
    api.answers[next] = {
      shops: [
        { id: 's2', name: 'Hamra' },
        { id: 's3', name: 'Jbeil' },
      ],
      nextCursor: null,
    };
    await flow.moreShops();
    expect(ids(state().shops.items)).toEqual(['s1', 's2', 's3']);
    await flow.moreShops();
    expect(api.sent.filter((path) => path.includes('/shops'))).toHaveLength(2);
    flow.back();
    await flow.retryProgram();
    flow.openShops();
    const release = api.hold(next);
    const late = flow.moreShops();
    flow.back();
    flow.back();
    await flow.openProgram('visits');
    release();
    await late;
    expect(ids(state().shops.items)).toEqual(['s1', 's2']);
  });
});

it('after the session ended no answer is shown', async () => {
  const { api, flow, state } = await started();
  const release = api.hold('/v1/me/programs/coffee');
  const open = flow.openProgram('coffee');
  flow.dispose();
  const shown = state();
  release();
  await open;
  expect(state()).toBe(shown);
  expect(shown).toMatchObject({ program: null, wallet: { items: [], loaded: false } });
});
