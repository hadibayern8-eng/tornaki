import { describe, expect, it } from 'vitest';
import { createCustomerFlow, customerCanGoBack } from '../src/customer-flow';
import { homeContent } from '../src/home/home-content';
import { hasNew, SEEN_PATH } from '../src/notices/notice-mark';
import { CURRENT, NOW, card, cardsApi, detail, earned, rewardPage, wallet } from './support/cards';
import { flush } from './support/controls';
import { HISTORY, historyPage } from './support/history';
import { NOTICES, marked, notice, noticeRows, noticesAfter, noticesPage } from './support/notices';

/**
 * Home as it reads, fails and is returned to, and the mark for new notices (owner decision 87, Stage C8). The server
 * is a table of answers; races are staged by holding them.
 */
const DOWN = { fail: { code: 'network' } };
const program = (id: string) => `/v1/me/programs/${id}`;
const COFFEE = card('coffee', { balance: 7 });
const LUNCH = card('lunch', { balance: 9 });

function customer(answers: Parameters<typeof cardsApi>[0] = {}) {
  const api = cardsApi({
    [CURRENT]: wallet([COFFEE, LUNCH]),
    [program('coffee')]: detail(COFFEE),
    [program('lunch')]: detail(LUNCH),
    [NOTICES]: marked(3, 3),
    [HISTORY]: historyPage([]),
    [`PUT`]: undefined,
    ...answers,
  });
  const puts: unknown[] = [];
  const limits: string[] = [];
  let clock = 0;
  const flow = createCustomerFlow({
    call: async <T>(method: string, path: string, headers?: Record<string, string>, body?: unknown) => {
      if (method === 'PUT') puts.push(body);
      const limit = /limit=(\d+)/.exec(path)?.[1];
      if (limit) limits.push(`${path.split('?')[0]} ${limit}`);
      return api.call<T>(method, path);
    },
    newId: () => 'key',
    clocks: () => ({ steady: clock, wall: 1_000_000 + clock }),
  });
  const state = () => flow.getState();
  return {
    api,
    flow,
    state,
    puts,
    limits,
    /** Time passes on the phone, on both of its clocks. */
    pass: (ms: number) => (clock += ms),
    content: () => homeContent(state().wallet, flow.serverNow()),
    earning: () => flow.home.getState().earning,
    mark: () => hasNew(flow.notices.mark.getState()),
    async opened() {
      await flow.start();
      api.sent.length = 0;
      limits.length = 0;
    },
  };
}
/** `n` cards from `from`, and the cursor after them. */
const many = (from: number, n: number, over = {}) =>
  Array.from({ length: n }, (_, i) =>
    card(`00000000-0000-4000-8000-${String(from + i).padStart(12, '0')}`, { balance: 1, ...over }),
  );
const pageOf = (rows: ReturnType<typeof many>, more: boolean) =>
  wallet(rows, [], more ? `wallet-current.${rows.at(-1)?.id}` : null);
const after = (rows: ReturnType<typeof many>) => `${CURRENT}&cursor=wallet-current.${rows.at(-1)?.id}`;
/** `pages` pages of 50 cards; the last of them promises another when `more`. */
function long(pages: number, more = false) {
  const all = Array.from({ length: pages }, (_, page) => many(1 + page * 50, 50));
  const answers = Object.fromEntries(
    all.map((rows, page) => [
      page === 0 ? CURRENT : after(all[page - 1] ?? []),
      pageOf(rows, more || page < pages - 1),
    ]),
  );
  return { all, answers };
}

describe('what Home asks for', () => {
  it('the cards and the mark together, then the one program; the longest page', async () => {
    const { api, flow, limits, content, earning } = customer();
    const release = [api.hold(CURRENT), api.hold(NOTICES)];
    const started = flow.start();
    expect(api.sent).toEqual([CURRENT, NOTICES]);
    release.forEach((go) => go());
    await started;
    expect(api.sent).toEqual([CURRENT, NOTICES, program('lunch')]);
    expect(limits).toEqual(['/v1/me/wallet 50', '/v1/me/notices 1']);
    expect(content().card?.id).toBe('lunch');
    expect(earning()).toMatchObject({ programId: 'lunch', status: 'known', detail: { earningOpen: true } });
  });

  it('no card: two requests, and really empty', async () => {
    const { api, flow, content } = customer({ [CURRENT]: wallet([]) });
    await flow.start();
    expect(api.sent).toEqual([CURRENT, NOTICES]);
    expect(content().empty).toBe(true);
  });

  it.each([1, 2, 4])('%i pages of 50 are read to the end, and then there is a next card', async (pages) => {
    const { all, answers } = long(pages);
    const last = all.at(-1)?.at(-1)?.id ?? '';
    const { api, flow, state, content } = customer(answers);
    await flow.start();
    expect(api.sent.filter((path) => path.startsWith(CURRENT))).toHaveLength(pages);
    expect(state().wallet.items).toHaveLength(pages * 50);
    expect(content()).toMatchObject({ complete: true });
    expect(state().wallet.items.at(-1)?.id).toBe(last);
  });

  it('more than four pages: it stops, claims nothing, and the wallet goes on from there', async () => {
    const { answers, all } = long(4, true);
    const fifth = many(201, 20);
    const { api, flow, state, content } = customer({
      ...answers,
      [after(all[3] ?? [])]: pageOf(fifth, false),
    });
    await flow.start();
    expect(api.sent.filter((path) => path.startsWith(CURRENT))).toHaveLength(4);
    expect(content()).toMatchObject({ complete: false, empty: false });
    // Returning to Home does not go beyond the bound either.
    api.sent.length = 0;
    flow.selectTab('wallet');
    flow.back();
    await flush();
    expect(api.sent).toEqual([]);
    flow.selectTab('wallet');
    await flow.moreWallet();
    expect(state().wallet).toMatchObject({ nextCursor: null });
    expect(state().wallet.items).toHaveLength(220);
  });

  it('what the first page says is there before the second, and nothing is complete yet', async () => {
    const { all, answers } = long(2);
    const { api, flow, state, content } = customer(answers);
    const second = after(all[0] ?? []);
    const release = api.hold(second);
    const started = flow.start();
    await flush();
    expect(state().wallet).toMatchObject({ loaded: true, loading: true });
    expect(content().complete).toBe(false);
    expect(flow.notices.mark.getState()).toEqual({ arrived: 3, seen: 3 });
    release();
    await started;
    expect(content().complete).toBe(true);
  });

  it('two refreshes at once are one', async () => {
    const { api, flow, opened } = customer();
    await opened();
    await Promise.all([flow.refresh(), flow.home.refresh(), flow.refresh()]);
    expect(api.sent).toEqual([CURRENT, NOTICES, program('lunch')]);
  });

  it('Home and Wallet change places without asking; the cards are the same', async () => {
    const { api, flow, state, opened } = customer();
    await opened();
    const { items } = state().wallet;
    flow.selectTab('wallet');
    flow.selectTab('home');
    await flush();
    expect(api.sent).toEqual([]);
    expect(state().wallet.items).toBe(items);
  });

  it('a wallet refreshed to its first page is completed when Home is shown', async () => {
    const rows = many(1, 30);
    const { api, flow, state, content, opened } = customer({ [CURRENT]: pageOf(rows, false) });
    await opened();
    flow.selectTab('wallet');
    api.answers[CURRENT] = pageOf(rows.slice(0, 20), true);
    api.answers[after(rows.slice(0, 20))] = pageOf(rows.slice(20), false);
    await flow.refresh();
    expect(state().wallet.items).toHaveLength(20);
    flow.selectTab('home');
    await flush();
    await flush();
    expect(content().complete).toBe(true);
    expect(state().wallet.items).toHaveLength(30);
  });
});

describe('each part fails alone', () => {
  it('the notices: the cards stay, the mark keeps what it knew and claims nothing', async () => {
    const { api, flow, content, mark } = customer({ [NOTICES]: marked(3, 1) });
    await flow.start();
    expect(mark()).toBe(true);
    api.answers[NOTICES] = DOWN;
    await flow.refresh();
    expect(mark()).toBe(true);
    expect(content().card?.id).toBe('lunch');
    const other = customer({ [NOTICES]: DOWN });
    await other.flow.start();
    expect(other.mark()).toBe(false);
    expect(other.flow.notices.mark.getState()).toBeNull();
    expect(other.content().card?.id).toBe('lunch');
  });

  it('the program: the progress stays, and whether it can earn is not known', async () => {
    const { api, flow, content, earning } = customer({ [program('lunch')]: DOWN });
    await flow.start();
    expect(content().card?.id).toBe('lunch');
    expect(earning()).toEqual({ programId: 'lunch', status: 'unknown' });
    // An answer about another program, or a damaged one, is none.
    api.answers[program('lunch')] = detail(COFFEE);
    await flow.refresh();
    expect(earning()).toEqual({ programId: 'lunch', status: 'unknown' });
    api.answers[program('lunch')] = detail(LUNCH, { earningOpen: false });
    await flow.refresh();
    expect(earning()).toMatchObject({ status: 'known', detail: { earningOpen: false } });
    // What was known of a pause is not turned into permission by a failure.
    api.answers[program('lunch')] = DOWN;
    await flow.refresh();
    expect(earning()).toEqual({ programId: 'lunch', status: 'unknown' });
  });

  it('the cards at the first start: an error, while the mark is there; Try again reads all', async () => {
    const { api, flow, state, mark } = customer({ [CURRENT]: DOWN, [NOTICES]: marked(1, 0) });
    await flow.start();
    expect(state().wallet).toMatchObject({ loaded: false, error: { code: 'network' } });
    expect(mark()).toBe(true);
    api.answers[CURRENT] = wallet([COFFEE]);
    await flow.home.retry();
    expect(state().wallet).toMatchObject({ loaded: true, error: null, items: [{ id: 'coffee' }] });
  });

  it('a failed refresh keeps the cards with the time of their reading, and never half of a new list', async () => {
    const { all, answers } = long(2);
    const { api, flow, state, opened, pass } = customer(answers);
    await opened();
    const before = state().wallet;
    pass(60_000);
    api.answers[after(all[0] ?? [])] = DOWN;
    await flow.refresh();
    expect(state().wallet).toMatchObject({ stale: true, error: { code: 'network' }, loading: false });
    expect(state().wallet.items.map(({ id }) => id)).toEqual(before.items.map(({ id }) => id));
    expect(state().wallet.nextCursor).toBeNull();
    expect(state().wallet.readAt).toEqual(before.readAt);
    api.answers[after(all[0] ?? [])] = pageOf(all[1] ?? [], false);
    await flow.home.retry();
    expect(state().wallet).toMatchObject({ stale: false, error: null });
    expect(state().wallet.readAt).not.toEqual(before.readAt);
  });

  it('a later page at the first start: what was read stays, and only the rest is asked for again', async () => {
    const { all, answers } = long(2);
    const second = after(all[0] ?? []);
    const { api, flow, state, content, opened } = customer({ ...answers, [second]: DOWN });
    await opened();
    expect(state().wallet).toMatchObject({ loaded: true, loading: false, error: { code: 'network' } });
    expect(state().wallet.stale).toBeFalsy();
    expect(content()).toMatchObject({ complete: false });
    api.answers[second] = answers[second];
    await flow.home.retry();
    expect(api.sent.filter((path) => path.startsWith(CURRENT))).toEqual([second]);
    expect(content().complete).toBe(true);
  });
});

describe('only a whole and current reading names the next card (decision 87A, C8-01)', () => {
  const REFUSED = { fail: { code: 'invalid_request', status: 400 } };
  const reads = (sent: string[]) => sent.filter((path) => path.startsWith(CURRENT));

  it('a refused place: the cards stay, one of them can earn, and still nothing is complete', async () => {
    const { all, answers } = long(2);
    const [first = [], rest = []] = all;
    const id = first[0]?.id ?? '';
    const { api, flow, state, content, earning } = customer({
      ...answers,
      [program(id)]: detail(first[0] ?? COFFEE),
      [after(first)]: REFUSED,
    });
    await flow.start();
    expect(state().wallet).toMatchObject({ loaded: true, nextCursor: null, stale: true });
    expect(content()).toMatchObject({ card: { id }, complete: false, empty: false });
    expect(earning()).toMatchObject({ programId: id, status: 'known', detail: { earningOpen: true } });
    // Coming back to Home asks for nothing and claims nothing.
    api.sent.length = 0;
    flow.selectTab('profile');
    flow.back();
    await flush();
    expect(reads(api.sent)).toEqual([]);
    expect(content().complete).toBe(false);
    // Try again reads from the newest card, and a whole reading says it again.
    api.answers[after(first)] = pageOf(rest, false);
    await flow.home.retry();
    expect(reads(api.sent)).toEqual([CURRENT, after(first)]);
    expect(content()).toMatchObject({ card: { id }, complete: true });
    expect(state().wallet).toMatchObject({ stale: false, error: null });
  });

  it('pages that lead back: asked for once more, then given up, and never complete', async () => {
    const { all, answers } = long(2);
    const [first = [], rest = []] = all;
    const { api, flow, state, content } = customer({ ...answers, [after(first)]: pageOf(first, true) });
    await flow.start();
    expect(state().wallet.stale).toBeFalsy();
    expect(content().complete).toBe(false);
    await flow.home.retry();
    expect(state().wallet).toMatchObject({ nextCursor: null, stale: true });
    expect(state().wallet.items).toHaveLength(50);
    expect(content()).toMatchObject({ complete: false, empty: false });
    api.answers[after(first)] = pageOf(rest, false);
    await flow.home.retry();
    expect(content().complete).toBe(true);
    expect(state().wallet.items).toHaveLength(100);
  });

  it('a failed refresh over a whole reading: the same card, no longer called next, until one succeeds', async () => {
    const { api, flow, content, earning } = customer();
    await flow.start();
    expect(content()).toMatchObject({ card: { id: 'lunch' }, complete: true });
    api.answers[CURRENT] = DOWN;
    api.answers[program('lunch')] = DOWN;
    await flow.refresh();
    expect(content()).toMatchObject({ card: { id: 'lunch' }, complete: false, empty: false });
    expect(earning()).toEqual({ programId: 'lunch', status: 'unknown' });
    api.answers[CURRENT] = wallet([COFFEE, LUNCH]);
    api.answers[program('lunch')] = detail(LUNCH);
    await flow.home.retry();
    expect(content()).toMatchObject({ card: { id: 'lunch' }, complete: true });
  });

  it('an empty wallet whose refresh failed is not called empty', async () => {
    const { api, flow, content } = customer({ [CURRENT]: wallet([]) });
    await flow.start();
    api.answers[CURRENT] = DOWN;
    await flow.refresh();
    expect(content()).toMatchObject({ complete: false, empty: false });
  });

  it('beyond 200 cards: a place refused in the wallet completes nothing on Home', async () => {
    const { answers, all } = long(4, true);
    const { flow, state, content } = customer({ ...answers, [after(all[3] ?? [])]: REFUSED });
    await flow.start();
    expect(content()).toMatchObject({ complete: false, more: true });
    flow.selectTab('wallet');
    await flow.moreWallet();
    expect(state().wallet.items).toHaveLength(200);
    expect(content()).toMatchObject({ complete: false, more: false });
  });

  it('a later page under the warning does not make the cards above it current', async () => {
    const { answers, all } = long(1, true);
    const second = after(all[0] ?? []);
    const { api, flow, state, content } = customer({ ...answers, [second]: DOWN });
    await flow.start();
    api.answers[CURRENT] = DOWN;
    await flow.refresh();
    expect(state().wallet.stale).toBe(true);
    api.answers[second] = pageOf(many(51, 20), false);
    await flow.moreWallet();
    expect(state().wallet.items).toHaveLength(70);
    expect(state().wallet).toMatchObject({ stale: true, error: { code: 'network' }, loading: false });
    expect(content().complete).toBe(false);
  });
});

describe('late answers', () => {
  it('a reading from before the background never replaces the one after it', async () => {
    const { api, flow, state, opened } = customer();
    await opened();
    const release = api.hold(CURRENT);
    const old = flow.refresh();
    flow.setForeground(false);
    api.answers[CURRENT] = wallet([COFFEE]);
    expect(flow.setForeground(true)).toBe(true);
    const fresh = flow.refresh();
    release();
    await Promise.all([old, fresh]);
    expect(state().wallet.items.map(({ id }) => id)).toEqual(['coffee']);
    expect(flow.home.getState()).toMatchObject({ reading: false, earning: { programId: 'coffee' } });
  });

  it('a program read on its own page is newer than what Home asked before', async () => {
    const { api, flow, earning, opened } = customer();
    await opened();
    const release = api.hold(program('lunch'));
    const reading = flow.refresh();
    await flush();
    api.answers[program('lunch')] = detail(LUNCH, { earningOpen: false });
    const page = flow.openProgram('lunch');
    release();
    await Promise.all([reading, page]);
    expect(earning()).toMatchObject({ status: 'known', detail: { earningOpen: false } });
  });

  it('after the session ended nothing of Home or of the mark is left, and nothing comes back', async () => {
    const { api, flow, state, opened, mark } = customer({ [NOTICES]: marked(2, 0) });
    await opened();
    const release = [api.hold(CURRENT), api.hold(NOTICES)];
    const late = flow.refresh();
    flow.dispose();
    release.forEach((go) => go());
    await late;
    expect(state()).toMatchObject({ wallet: { items: [], rewards: [], loaded: false }, program: null });
    expect(mark()).toBe(false);
    expect(flow.notices.mark.getState()).toBeNull();
    expect(flow.home.getState()).toEqual({ reading: false, earning: null });
  });
});

describe('deadlines', () => {
  const SOON = new Date(Date.parse(NOW) + 60_000).toISOString();
  const DONE = card('done', { balance: 10, completed: true, endsAt: SOON });

  it('one that passed while another page was in front: Home reads when it is shown again, once', async () => {
    const { api, flow, content, opened, pass } = customer({
      [CURRENT]: wallet([COFFEE, DONE], [earned('done', { deadline: SOON })]),
    });
    await opened();
    expect(content().rewards).toHaveLength(1);
    flow.selectTab('profile');
    pass(63_000);
    // The phone alone stops calling it ready.
    expect(content().rewards).toEqual([]);
    api.answers[CURRENT] = {
      ...wallet([COFFEE]),
      serverTime: new Date(Date.parse(NOW) + 63_000).toISOString(),
    };
    flow.back();
    await flush();
    expect(api.sent).toContain(CURRENT);
    api.sent.length = 0;
    flow.selectTab('profile');
    flow.back();
    await flush();
    expect(api.sent).toEqual([]);
  });

  it('a phone whose clock was set does not decide: the steady count does', async () => {
    let wall = 0;
    let steady = 0;
    const api = cardsApi({
      [CURRENT]: wallet([DONE], [earned('done', { deadline: SOON })]),
      [NOTICES]: marked(0, 0, []),
    });
    const flow = createCustomerFlow({ call: api.call, clocks: () => ({ steady, wall }) });
    await flow.start();
    wall = 10 * 24 * 3_600_000;
    steady = 5_000;
    expect(flow.serverNow()).toBe(Date.parse(NOW) + 5_000);
  });
});

describe('Back to Home', () => {
  const READY = earned('done', { id: '00000000-0000-4000-8000-0000000000a1' });
  const DONE = card('done', { balance: 10, completed: true });
  const answers = {
    [CURRENT]: wallet([COFFEE, LUNCH, DONE], [READY]),
    [`/v1/me/rewards/${READY.id}`]: rewardPage({ ...READY }),
  };
  it.each([
    ['a card', (flow: ReturnType<typeof createCustomerFlow>) => flow.openProgram('lunch')],
    ['a reward', (flow: ReturnType<typeof createCustomerFlow>) => flow.openReward(READY.id)],
    ['the history', (flow: ReturnType<typeof createCustomerFlow>) => flow.openHistory()],
    ['the notices', (flow: ReturnType<typeof createCustomerFlow>) => flow.openNotices('home')],
    ['the wallet', (flow: ReturnType<typeof createCustomerFlow>) => flow.selectTab('wallet')],
    ['Profile', (flow: ReturnType<typeof createCustomerFlow>) => flow.selectTab('profile')],
  ])('from %s: as it was left, and the cards are not read again', async (_what, open) => {
    const { api, flow, state, opened } = customer(answers);
    await opened();
    await open(flow);
    await flush();
    expect(customerCanGoBack(state())).toBe(true);
    api.sent.length = 0;
    flow.back();
    await flush();
    expect(state()).toMatchObject({ tab: 'home', screen: { kind: 'tabs' }, noticesOver: null });
    expect(customerCanGoBack(state())).toBe(false);
    expect(api.sent).toEqual([]);
  });

  it('a notice opened over Home leads back through the notices, also through the history', async () => {
    const { flow, state, opened } = customer(answers);
    await opened();
    flow.openNotices('home');
    await flush();
    flow.openHistory();
    await flush();
    flow.back();
    expect(state()).toMatchObject({ tab: 'notices', noticesOver: 'home' });
    flow.back();
    expect(state()).toMatchObject({ tab: 'home', noticesOver: null });
  });

  it('a reward collected meanwhile is gone when Home is shown again', async () => {
    const { api, flow, content, opened } = customer(answers);
    await opened();
    expect(content().rewards).toHaveLength(1);
    api.answers[`/v1/me/rewards/${READY.id}`] = rewardPage({
      ...READY,
      state: 'collected',
      collectedAt: NOW,
      collectedShop: 'Shop 1',
    });
    await flow.openReward(READY.id);
    flow.back();
    expect(content().rewards).toEqual([]);
  });

  it('after an answer about a handover Home is read again', async () => {
    const handover = { reviewId: 'v1', reportedAt: NOW, shop: 'Shop 1' };
    const asked = { ...READY, handoverPending: true, handover };
    const path = `/v1/me/rewards/${READY.id}`;
    const { api, flow, opened } = customer({
      [CURRENT]: wallet([DONE], [asked]),
      [path]: rewardPage(asked),
      [`POST`]: undefined,
    });
    await opened();
    await flow.openReward(READY.id);
    api.answers[`${path}/handover`] = {
      rewardId: READY.id,
      reviewId: 'v1',
      answer: 'not_received',
      state: 'available',
    };
    await flow.answerHandover('not_received');
    const answered = flow.getState().uncertain === null;
    api.sent.length = 0;
    flow.back();
    await flush();
    expect(api.sent.includes(CURRENT)).toBe(answered);
  });
});

describe('the mark for new notices (C8-D06 to D08)', () => {
  async function onList(arrived: number, seen: number, answers = {}) {
    const all = customer({ [NOTICES]: marked(arrived, seen), ...answers });
    all.api.answers[SEEN_PATH] = { arrived, seen: arrived };
    await all.opened();
    all.flow.openNotices('home');
    await flush();
    return all;
  }

  it('Home’s own question and a list not in front clear nothing', async () => {
    const { flow, mark, puts } = customer({ [NOTICES]: marked(2, 0) });
    await flow.start();
    await flow.refresh();
    expect(mark()).toBe(true);
    await flow.notices.refresh();
    flow.noticesShown();
    await flush();
    expect(puts).toEqual([]);
    expect(mark()).toBe(true);
  });

  it('the list shown reports the number of its own reading, once; the answer clears the mark', async () => {
    const { flow, mark, puts } = await onList(30, 4);
    expect(mark()).toBe(true);
    flow.noticesShown();
    flow.noticesShown();
    await flush();
    expect(puts).toEqual([{ arrived: 30 }]);
    expect(mark()).toBe(false);
  });

  it('a notice that arrived after the reading stays new', async () => {
    const { api, flow, mark, puts } = await onList(5, 4);
    api.answers[SEEN_PATH] = { arrived: 6, seen: 5 };
    flow.noticesShown();
    await flush();
    expect(puts).toEqual([{ arrived: 5 }]);
    expect(mark()).toBe(true);
  });

  it('a later page brings no later number: only that of the first page is reported', async () => {
    const { api, flow, puts } = await onList(22, 0);
    api.answers[noticesAfter(20)] = marked(25, 0, noticeRows(21, 25), false);
    await flow.notices.more();
    flow.noticesShown();
    await flush();
    expect(puts).toEqual([{ arrived: 22 }]);
  });

  it.each([
    ['fails', DOWN],
    ['is damaged', { arrived: 3, seen: 9 }],
    ['says nothing', {}],
  ])(
    'a report that %s leaves the mark, and is sent again only with the next reading',
    async (_what, answer) => {
      const { api, flow, mark, puts } = await onList(5, 4);
      api.answers[SEEN_PATH] = answer;
      flow.noticesShown();
      await flush();
      expect(mark()).toBe(true);
      flow.noticesShown();
      await flush();
      expect(puts).toHaveLength(1);
      api.answers[SEEN_PATH] = { arrived: 5, seen: 5 };
      await flow.refresh();
      flow.noticesShown();
      await flush();
      expect(puts).toEqual([{ arrived: 5 }, { arrived: 5 }]);
      expect(mark()).toBe(false);
    },
  );

  it('a failed or damaged reading of the list reports nothing, also over an older list', async () => {
    for (const bad of [DOWN, { notices: 'no', nextCursor: null, arrived: 9, seen: 0 }]) {
      const { api, flow, puts, mark } = await onList(5, 4);
      // Shown while the app is away: not seen by anyone.
      flow.setForeground(false);
      flow.noticesShown();
      flow.setForeground(true);
      api.answers[NOTICES] = bad;
      await flow.refresh();
      flow.noticesShown();
      await flush();
      expect(puts).toEqual([]);
      expect(mark()).toBe(true);
    }
  });

  it.each([
    ['no notice, and three arrived', { ...noticesPage([]), arrived: 3, seen: 0 }],
    ['fewer notices than arrived, and no more of them', marked(5, 0, noticeRows(1, 2), false)],
    ['more notices than arrived', marked(1, 0, noticeRows(1, 2))],
    ['another page, and none left for it', marked(2, 0, noticeRows(1, 2), true)],
    ['one number only', { ...noticesPage(noticeRows(1, 2)), arrived: 2 }],
    ['numbers that are none', { ...noticesPage([]), arrived: '3', seen: 0 }],
  ])(
    'an answer with %s is none: no report, the list and the mark stay (decision 87A, C8-02)',
    async (_what, bad) => {
      // As the first answer: the list is not there, and nothing is marked.
      const first = customer({ [NOTICES]: bad });
      await first.flow.start();
      first.flow.openNotices('home');
      await flush();
      first.flow.noticesShown();
      await flush();
      expect(first.puts).toEqual([]);
      expect(first.flow.notices.mark.getState()).toBeNull();
      expect(first.flow.notices.getState()).toMatchObject({ loaded: false, error: {} });
      // Over a good list.
      const { api, flow, puts, mark } = await onList(2, 1);
      api.answers[NOTICES] = bad;
      await flow.refresh();
      flow.noticesShown();
      await flush();
      expect(puts).toEqual([]);
      expect(mark()).toBe(true);
      expect(flow.notices.mark.getState()).toEqual({ arrived: 2, seen: 1 });
      expect(flow.notices.getState()).toMatchObject({ stale: true, loaded: true });
      expect(flow.notices.getState().items).toHaveLength(2);
      // The next good one is shown and reported.
      api.answers[NOTICES] = marked(3, 1, noticeRows(0, 2));
      api.answers[SEEN_PATH] = { arrived: 3, seen: 3 };
      await flow.refresh();
      flow.noticesShown();
      await flush();
      expect(puts).toEqual([{ arrived: 3 }]);
      expect(mark()).toBe(false);
    },
  );

  it('fewer arrived than the list already shows: the number never goes back, so the answer is none', async () => {
    const { api, flow, puts } = await onList(2, 1);
    api.answers[NOTICES] = { ...noticesPage([]), arrived: 0, seen: 0 };
    await flow.refresh();
    flow.noticesShown();
    await flush();
    expect(flow.notices.getState().items).toHaveLength(2);
    expect(flow.notices.getState().stale).toBe(true);
    expect(puts).toEqual([]);
  });

  it('an account without notices: nothing to show, mark or report', async () => {
    const { flow, mark, puts } = await onList(0, 0);
    flow.noticesShown();
    await flush();
    expect(flow.notices.getState()).toMatchObject({ loaded: true, items: [], error: null });
    expect([mark(), puts]).toEqual([false, []]);
  });

  it('a later page is judged by its place: more may have arrived since, never fewer than are there', async () => {
    const { api, flow, puts } = await onList(22, 0);
    api.answers[noticesAfter(20)] = marked(21, 0, noticeRows(21, 22), false);
    await flow.notices.more();
    expect(flow.notices.getState().items).toHaveLength(20);
    expect(flow.notices.getState().error).not.toBeNull();
    api.answers[noticesAfter(20)] = marked(23, 0, noticeRows(21, 22), false);
    await flow.notices.more();
    expect(flow.notices.getState()).toMatchObject({ error: null, nextCursor: null });
    expect(flow.notices.getState().items).toHaveLength(22);
    flow.noticesShown();
    await flush();
    expect(puts).toEqual([{ arrived: 22 }]);
  });

  it('another phone was shown more meanwhile: its later numbers hold', async () => {
    const { api, flow, mark, puts } = await onList(2, 1);
    api.answers[SEEN_PATH] = { arrived: 4, seen: 4 };
    flow.noticesShown();
    await flush();
    expect(puts).toEqual([{ arrived: 2 }]);
    expect(flow.notices.mark.getState()).toEqual({ arrived: 4, seen: 4 });
    expect(mark()).toBe(false);
  });

  it('an older answer that comes late brings no mark back', async () => {
    const { api, flow, mark } = await onList(5, 4);
    const release = api.hold(NOTICES);
    const late = flow.notices.mark.read();
    flow.noticesShown();
    await flush();
    expect(mark()).toBe(false);
    release();
    await late;
    expect(mark()).toBe(false);
  });

  it('another phone read them: the next successful reading says so', async () => {
    const { api, flow, mark } = customer({ [NOTICES]: marked(5, 0) });
    await flow.start();
    expect(mark()).toBe(true);
    api.answers[NOTICES] = marked(5, 5);
    await flow.refresh();
    expect(mark()).toBe(false);
  });

  it('an API without the numbers: the list works, and nothing is marked or reported', async () => {
    const { flow, mark, puts } = customer({ [NOTICES]: noticesPage([notice(1)]) });
    await flow.start();
    flow.openNotices('home');
    await flush();
    flow.noticesShown();
    await flush();
    expect(flow.notices.getState().items).toHaveLength(1);
    expect(flow.notices.mark.getState()).toBeNull();
    expect([mark(), puts]).toEqual([false, []]);
  });

  it('a session that is refused leaves no mark', async () => {
    const { api, flow, mark } = customer({ [NOTICES]: marked(5, 0) });
    await flow.start();
    api.answers[NOTICES] = { fail: { code: 'unauthenticated', status: 401 } };
    await flow.notices.mark.read();
    expect(mark()).toBe(false);
    expect(flow.notices.mark.getState()).toBeNull();
  });
});
