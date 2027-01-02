import { describe, expect, it } from 'vitest';
import { createCustomerFlow } from '../src/customer-flow';
import { createSessionRefresher } from '../src/refresh';
import { createSignInFlow } from '../src/sign-in-flow';
import { CURRENT, PAST, card, cardsApi, detail, earned as reward, rewardPage, wallet } from './support/cards';
import { ControlledStorage, ManualDeadline } from './support/controls';
import { Answer, FakeApi } from './support/fake-api';
import {
  HISTORY,
  PAUSING,
  cancelled,
  change,
  changed,
  collected,
  earned,
  historyPage,
  line,
  minutesAgo,
  numberOf,
  program,
  purchase,
  purchasePath,
  report,
  row,
  rows,
  uuid,
  waiting,
} from './support/history';

/**
 * The history in the app (owner decision 82): one list that keeps what it loaded, the pages of a purchase over
 * it, and the way back from everything it opens. Synthetic data only.
 */
const after = (n: number, kind = 'purchase') => `${HISTORY}?cursor=history-${kind}.${uuid(n)}`;
const REFUSED = { fail: { code: 'invalid_request', status: 400 } };
const OFFLINE = { fail: { code: 'network' } };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function opened(answers: Parameters<typeof cardsApi>[0]) {
  const api = cardsApi({ [CURRENT]: wallet([]), [PAST]: wallet([]), ...answers });
  const flow = createCustomerFlow({ call: api.call });
  await flow.start();
  flow.openHistory();
  await flush();
  api.sent.length = 0;
  const history = () => flow.history.getState();
  const shown = () => history().list.items.map(({ id }) => numberOf(id));
  const asked = () => api.sent.filter((path) => path.startsWith(HISTORY));
  const open = (n: number) => {
    const record = history().list.items.find(({ id }) => id === uuid(n));
    if (!record) throw new Error(`no record ${n}`);
    return flow.openRecord(record);
  };
  return { api, flow, history, shown, asked, open, list: () => history().list };
}
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
/** Three pages of the history: 1 to 20, 21 to 40, 41 to 60. */
const THREE = {
  [HISTORY]: historyPage(rows(1, 20), true),
  [after(20)]: historyPage(rows(21, 40), true),
  [after(40)]: historyPage(rows(41, 60)),
};
async function twoPages(answers: Parameters<typeof cardsApi>[0] = {}) {
  const view = await opened({ ...THREE, ...answers });
  await view.flow.history.more();
  view.api.sent.length = 0;
  expect(view.shown()).toEqual(range(1, 40));
  return view;
}

describe('F02: the list keeps what it loaded', () => {
  it('a refresh reads one page and keeps the others, with the place to continue from', async () => {
    const { flow, shown, asked, list } = await twoPages();
    await flow.refresh();
    expect(asked()).toEqual([HISTORY]);
    expect(shown()).toEqual(range(1, 40));
    expect(list().loading).toBe(false);
    expect(list().stale).toBeFalsy();
    await flow.history.more();
    expect(shown()).toEqual(range(1, 60));
  });

  it('newer records join at the top; none is lost or shown twice', async () => {
    const { api, flow, shown } = await twoPages();
    api.answers[HISTORY] = historyPage([row(-1), row(0), ...rows(1, 18)], true);
    await flow.refresh();
    expect(shown()).toEqual(range(-1, 40));
  });

  it('more new records than a page: read until they meet the ones shown', async () => {
    const { api, flow, shown, asked } = await twoPages();
    api.answers[HISTORY] = historyPage(rows(-29, -10), true);
    api.answers[after(-10)] = historyPage(rows(-9, 10), true);
    await flow.refresh();
    expect(asked()).toEqual([HISTORY, after(-10)]);
    expect(shown()).toEqual(range(-29, 40));
  });

  it('a purchase still waiting further down is read again; a settled one is not', async () => {
    const waits = (n: number, state: string) =>
      rows(21, 40).map((item) => (item.id === uuid(n) ? { ...item, state } : item));
    const { api, flow, asked, list } = await twoPages({
      [after(20)]: historyPage(waits(30, 'waiting'), true),
    });
    api.answers[after(20)] = historyPage(waits(30, 'complete'), true);
    await flow.refresh();
    expect(asked()).toEqual([HISTORY, after(20)]);
    expect(list().items[29]?.state).toBe('complete');
    api.sent.length = 0;
    await flow.refresh();
    expect(asked()).toEqual([HISTORY]);
  });

  it.each([
    ['no connection', OFFLINE],
    ['a server fault', { fail: { status: 503 } }],
    ['an answer that cannot be used', { items: [{ kind: 'purchase' }], nextCursor: null }],
  ])('%s: the records stay under a warning, and Try again brings the list up to date', async (_, failure) => {
    const { api, flow, shown, list } = await twoPages();
    const before = api.answers[HISTORY];
    api.answers[HISTORY] = failure;
    await flow.refresh();
    expect(shown()).toEqual(range(1, 40));
    expect(list()).toMatchObject({ stale: true, loaded: true, loading: false });
    api.answers[HISTORY] = before;
    await flow.history.retry();
    expect(shown()).toEqual(range(1, 40));
    expect(list().stale).toBeFalsy();
    expect(list().error).toBeNull();
  });

  it('a first read that fails shows its error and is read again', async () => {
    const { api, flow, list, shown } = await opened({ [HISTORY]: OFFLINE });
    expect(list()).toMatchObject({ loaded: false, error: { code: 'network' }, items: [] });
    api.answers[HISTORY] = historyPage([]);
    await flow.history.retry();
    expect(list()).toMatchObject({ loaded: true, error: null });
    expect(shown()).toEqual([]);
  });
});

describe('F04: pages that lead nowhere', () => {
  it('a place that leads back is asked for once more, then given up; the list is then read whole', async () => {
    const { api, flow, shown, asked, list } = await twoPages({ [after(40)]: historyPage(rows(1, 20), true) });
    await flow.history.more();
    expect(list().error).toEqual({});
    expect(list().stale).toBeFalsy();
    await flow.history.retry();
    expect(asked()).toEqual([after(40), after(40)]);
    expect(list()).toMatchObject({ stale: true, nextCursor: null });
    expect(shown()).toEqual(range(1, 40));
    await flow.history.more();
    expect(asked()).toHaveLength(2);
    api.answers[after(40)] = THREE[after(40)];
    await flow.history.retry();
    expect(asked().slice(2)).toEqual([HISTORY, after(20)]);
    expect(shown()).toEqual(range(1, 40));
    await flow.history.more();
    expect(shown()).toEqual(range(1, 60));
    expect(list().nextCursor).toBeNull();
  });

  it('a place the API refuses is not asked for again', async () => {
    const { flow, shown, asked, list } = await twoPages({ [after(40)]: REFUSED });
    await flow.history.more();
    expect(list()).toMatchObject({ stale: true, nextCursor: null });
    await flow.history.retry();
    expect(asked()).toEqual([after(40), HISTORY, after(20)]);
    expect(shown()).toEqual(range(1, 40));
  });

  it('a refresh through pages that go round ends, and changes nothing', async () => {
    const { api, flow, shown, asked, list } = await twoPages();
    api.answers[HISTORY] = historyPage(rows(-29, -10), true);
    api.answers[after(-10)] = historyPage(rows(-29, -10), true);
    await flow.refresh();
    expect(asked()).toHaveLength(2);
    expect(shown()).toEqual(range(1, 40));
    expect(list().stale).toBe(true);
  });

  it('a page above the records shown is refused', async () => {
    const { flow, shown, list } = await twoPages({ [after(40)]: historyPage(rows(-5, -1)) });
    await flow.history.more();
    expect(shown()).toEqual(range(1, 40));
    expect(list().error).toEqual({});
  });

  it('pressing Show more twice asks once', async () => {
    const { api, flow, asked, shown } = await twoPages();
    const release = api.hold(after(40));
    const first = flow.history.more();
    await flow.history.more();
    release();
    await first;
    expect(asked()).toEqual([after(40)]);
    expect(shown()).toEqual(range(1, 60));
  });
});

describe('R08: a record is its kind and its ID', () => {
  it('a purchase, its return and an earned reward of one ID and one instant are three rows', async () => {
    const at = row(1).at;
    const items = [change(1, 1, { at }), row(1), earned(1, { at })];
    const { history } = await opened({ [HISTORY]: historyPage(items) });
    expect(new Set(history().list.items.map(({ identity }) => identity)).size).toBe(3);
  });

  it('the next page may bring the same ID under another kind', async () => {
    const { flow, list } = await opened({
      [HISTORY]: historyPage([row(1)], true),
      [after(1)]: historyPage([change(1, 1, { at: row(1).at }), row(2)]),
    });
    await flow.history.more();
    expect(list().items.map(({ kind }) => kind)).toEqual(['purchase', 'return', 'purchase']);
  });
});

describe('a purchase and its changes', () => {
  const CHANGE = change(20, 1, { at: minutesAgo(-60) });
  const RETURNED = purchase(1, {}, { changes: [changed(20)] });
  const answers = {
    [HISTORY]: historyPage([CHANGE, row(1), row(2, { state: 'waiting' })]),
    [purchasePath(1)]: RETURNED,
    [purchasePath(2)]: waiting(2),
  };
  const pages = (view: { history: () => { pages: { kind: string }[] } }) =>
    view.history().pages.map(({ kind }) => kind);

  it('the receipt, its one change, its terms, and back through each to the list', async () => {
    const view = await opened(answers);
    const { flow, open, history, asked } = view;
    await open(1);
    expect(pages(view)).toEqual(['purchase']);
    expect(history().purchase).toMatchObject({ status: 'ready', value: { receiptReference: 'G-042' } });
    flow.history.openChanges();
    expect(pages(view)).toEqual(['purchase', 'change']);
    // The receipt is already under the change: it is returned to, not put on top of itself.
    flow.history.openPurchase();
    expect(pages(view)).toEqual(['purchase']);
    flow.history.openTerms();
    flow.back();
    expect(pages(view)).toEqual(['purchase']);
    flow.back();
    expect(pages(view)).toEqual([]);
    expect(flow.getState().tab).toBe('history');
    // One read of the purchase served every page, and the list was not read again.
    expect(asked()).toEqual([purchasePath(1)]);
  });

  it('several changes are listed first', async () => {
    const second = changed(21, { kind: 'correction', lines: [] });
    const view = await opened({
      ...answers,
      [purchasePath(1)]: purchase(1, {}, { changes: [changed(20), second] }),
    });
    await view.open(1);
    view.flow.history.openChanges();
    expect(pages(view)).toEqual(['purchase', 'changes']);
    view.flow.history.openChange(uuid(21));
    expect(pages(view)).toEqual(['purchase', 'changes', 'change']);
  });

  it('a change opens at itself, with its purchase behind a link', async () => {
    const view = await opened(answers);
    await view.open(20);
    expect(view.history().pages).toEqual([{ kind: 'change', changeId: uuid(20) }]);
    view.flow.history.openPurchase();
    expect(pages(view)).toEqual(['change', 'purchase']);
    view.flow.history.showList();
    expect(pages(view)).toEqual([]);
  });

  it('a change its purchase does not know is a failure, not an empty page', async () => {
    const view = await opened({ ...answers, [purchasePath(1)]: purchase(1) });
    await view.open(20);
    expect(view.history().purchase).toMatchObject({ status: 'error' });
  });

  it('opened while a page of the list is on its way: both arrive (R01)', async () => {
    const { api, flow, open, shown, history } = await twoPages({ [purchasePath(3)]: purchase(3) });
    const release = api.hold(after(40));
    const reading = flow.history.more();
    await open(3);
    release();
    await reading;
    expect(shown()).toEqual(range(1, 60));
    expect(history().purchase?.status).toBe('ready');
  });

  it('an answer for the purchase left before never shows over the next one', async () => {
    const view = await opened(answers);
    const release = view.api.hold(purchasePath(1));
    const first = view.open(1);
    view.flow.back();
    await view.open(2);
    release();
    await first;
    expect(view.history().purchase).toMatchObject({ value: { id: uuid(2) } });
  });

  it('settled meanwhile: the row follows its page, and a late list never makes it wait again', async () => {
    const { api, flow, open, list } = await opened(answers);
    const release = api.hold(HISTORY);
    const late = flow.refresh();
    api.answers[purchasePath(2)] = purchase(2);
    await open(2);
    expect(list().items[2]?.state).toBe('complete');
    release();
    await late;
    expect(list().items[2]?.state).toBe('complete');
  });

  it('the page follows the list when that learns more', async () => {
    const { api, flow, open, history } = await opened(answers);
    const release = api.hold(HISTORY);
    api.answers[HISTORY] = historyPage([row(1), row(2, { state: 'cancelled' })]);
    const reading = flow.refresh();
    await open(2);
    expect(history().purchase).toMatchObject({ value: { state: 'waiting' } });
    api.answers[purchasePath(2)] = cancelled(2);
    api.answers[HISTORY] = historyPage([row(1), row(2, { state: 'cancelled' })]);
    release();
    await reading;
    await flush();
    expect(history().purchase).toMatchObject({ value: { state: 'cancelled' } });
  });

  it('a read again that fails keeps the page under a warning; one that is gone takes it away', async () => {
    const { api, flow, open, history } = await opened(answers);
    await open(1);
    api.answers[purchasePath(1)] = OFFLINE;
    await flow.refresh();
    expect(history().purchase).toMatchObject({ status: 'ready', stale: { code: 'network' }, reading: false });
    api.answers[purchasePath(1)] = { fail: { code: 'purchase_not_found', status: 404 } };
    await flow.history.retry();
    expect(history().purchase).toMatchObject({ status: 'error', lasting: true });
  });

  it('back from the background on a page: the list under it is read when it is shown again', async () => {
    const { api, flow, open, asked, shown } = await opened(answers);
    await open(1);
    api.sent.length = 0;
    await flow.refresh();
    expect(asked()).toEqual([purchasePath(1)]);
    api.answers[HISTORY] = historyPage([CHANGE, row(0), row(1), row(2)]);
    flow.back();
    await flush();
    expect(asked()).toEqual([purchasePath(1), HISTORY]);
    expect(shown()).toHaveLength(4);
  });
});

describe('D02: rewards and reports open over the history and lead back to it', () => {
  const A = uuid(5);
  const answers = {
    [HISTORY]: historyPage([
      change(20, 1, { at: minutesAgo(-60) }),
      collected(3, 5),
      report(4),
      earned(5),
      row(21),
    ]),
    [`/v1/me/rewards/${A}`]: rewardPage(reward('coffee', { id: A })),
    '/v1/me/programs/coffee': detail(card('coffee')),
    [`/v1/me/complaints/${uuid(4)}`]: { id: uuid(4) },
    [purchasePath(1)]: purchase(
      1,
      {},
      {
        programs: [program({ rewardId: A, terms: PAUSING })],
        changes: [changed(20, { lines: [line({ rewardEffect: 'paused', rewardId: A })] })],
      },
    ),
  };
  const front = (flow: ReturnType<typeof createCustomerFlow>) => {
    const { tab, screen } = flow.getState();
    return `${tab}:${screen.kind}`;
  };

  it.each([
    ['collected', 3],
    ['earned', 5],
  ])('a reward %s opens the reward itself, its terms, and comes back without a new read', async (_, n) => {
    const { api, flow, open, asked } = await opened(answers);
    await open(n);
    expect(flow.getState().screen).toMatchObject({ kind: 'reward', rewardId: A, history: true });
    await flow.openTerms();
    expect(front(flow)).toBe('history:program');
    flow.back();
    await flush();
    expect(front(flow)).toBe('history:reward');
    api.sent.length = 0;
    flow.back();
    expect(front(flow)).toBe('history:tabs');
    expect(asked()).toEqual([]);
  });

  it('a report opens, also read again, and comes back to the list', async () => {
    const { flow, open } = await opened(answers);
    await open(4);
    expect(front(flow)).toBe('history:complaint');
    await flow.refresh();
    flow.back();
    await flush();
    expect(front(flow)).toBe('history:tabs');
  });

  it('the reward of a return comes back to that return', async () => {
    const { flow, open, history } = await opened(answers);
    await open(20);
    await flow.openChangedReward(A);
    flow.back();
    expect(front(flow)).toBe('history:tabs');
    expect(history().pages).toEqual([{ kind: 'change', changeId: uuid(20) }]);
  });

  it('decision 82C: two rewards of one change, one after the other, and a late answer of the first', async () => {
    const other = uuid(6);
    const { api, flow, open, asked, history } = await opened({
      ...answers,
      [`/v1/me/rewards/${other}`]: rewardPage(reward('tea', { id: other })),
    });
    await open(20);
    const before = history();
    api.sent.length = 0;
    const release = api.hold(`/v1/me/rewards/${A}`);
    const late = flow.openChangedReward(A);
    flow.back();
    await flow.openChangedReward(other);
    release();
    await late;
    expect(flow.getState().screen).toMatchObject({ kind: 'reward', rewardId: other });
    expect(flow.getState().reward).toMatchObject({ status: 'ready', value: { id: other } });
    flow.back();
    expect(front(flow)).toBe('history:tabs');
    expect(history()).toEqual(before);
    expect(asked()).toEqual([]);
  });

  it('the history asked for from that reward is the list, and Back still leads out', async () => {
    const { flow, open } = await opened(answers);
    await open(3);
    flow.openHistory();
    await flush();
    expect(front(flow)).toBe('history:tabs');
    flow.back();
    expect(front(flow)).toBe('home:tabs');
  });
});

describe('Back leaves the history where it was opened', () => {
  it('from Profile: Profile; from Home and the wallet: there, not read again', async () => {
    const { api, flow } = await opened({ [HISTORY]: historyPage([]) });
    flow.back();
    expect(flow.getState().tab).toBe('home');
    expect(api.sent).toEqual([]);
    flow.selectTab('wallet');
    await flush();
    flow.openHistory();
    await flush();
    api.sent.length = 0;
    flow.back();
    expect(flow.getState().tab).toBe('wallet');
    expect(api.sent).toEqual([]);
    flow.selectTab('profile');
    flow.openHistory();
    await flush();
    flow.back();
    expect(flow.getState().tab).toBe('profile');
  });
});

describe('nothing of it outlives the session', () => {
  it('signing out clears the records, and a late answer brings none back', async () => {
    const { api, flow, open, history } = await opened({
      [HISTORY]: historyPage([row(1)]),
      [purchasePath(1)]: purchase(1),
    });
    await open(1);
    const release = [api.hold(HISTORY), api.hold(purchasePath(1))];
    const late = [flow.history.refresh(), flow.history.openList()];
    flow.dispose();
    for (const go of release) go();
    await Promise.all(late);
    expect(history()).toMatchObject({
      list: { items: [], loaded: false },
      purchase: null,
      pages: [],
      open: null,
    });
  });

  it('a session no longer accepted takes the records away', async () => {
    const { api, flow, open, history } = await opened({
      [HISTORY]: historyPage([row(1)]),
      [purchasePath(1)]: purchase(1),
    });
    await open(1);
    api.answers[purchasePath(1)] = { fail: { code: 'unauthenticated', status: 401 } };
    await flow.refresh();
    expect(history()).toMatchObject({ list: { items: [], loaded: false }, purchase: null });
  });
});

describe('decision 82A, C6-01: one rule says how a purchase stands', () => {
  const ANSWER = { waiting, complete: (n: number) => purchase(n), cancelled };
  type State = keyof typeof ANSWER;
  const FINAL = ['complete', 'cancelled'] as const;
  const list = (state: State) => historyPage([row(1), row(2, { state })]);
  const at = (state: State) => opened({ [HISTORY]: list(state), [purchasePath(2)]: ANSWER[state](2) });
  const told = ({ history }: Awaited<ReturnType<typeof opened>>) => {
    const { purchase: shown, list: rowsShown } = history();
    return [rowsShown.items[1]?.state, shown?.status === 'ready' ? shown.value.state : shown?.status];
  };

  it.each(FINAL)('waiting becomes %s, from the list and from the page', async (state) => {
    const view = await at('waiting');
    view.api.answers[purchasePath(2)] = ANSWER[state](2);
    await view.open(2);
    expect(told(view)).toEqual([state, state]);
    const other = await at('waiting');
    other.api.answers[HISTORY] = list(state);
    await other.flow.refresh();
    expect(told(other)[0]).toBe(state);
  });

  it.each(FINAL)(
    'scenario A: a page asked for before the list said %s never makes it wait again',
    async (state) => {
      const view = await at('waiting');
      const { api, flow, open, asked } = view;
      const releaseList = api.hold(HISTORY);
      api.answers[HISTORY] = list(state);
      const reading = flow.refresh();
      const releasePage = api.hold(purchasePath(2));
      const opening = open(2);
      releaseList();
      await reading;
      expect(told(view)).toEqual([state, 'loading']);
      api.answers[purchasePath(2)] = ANSWER[state](2);
      releasePage();
      await opening;
      expect(told(view)).toEqual([state, state]);
      // Asked once more, for the one answer that was out of date.
      expect(asked()).toEqual([HISTORY, purchasePath(2), purchasePath(2)]);
    },
  );

  it.each(FINAL)(
    'an old answer that stays old after %s is a failed read, asked for twice and no more',
    async (state) => {
      const view = await at('waiting');
      view.api.answers[HISTORY] = list(state);
      await view.flow.refresh();
      view.api.sent.length = 0;
      await view.open(2);
      await flush();
      expect(told(view)).toEqual([state, 'error']);
      expect(view.asked()).toHaveLength(2);
      // Left and opened again: still never waiting; and right as soon as the server is.
      view.flow.back();
      await view.open(2);
      expect(told(view)).toEqual([state, 'error']);
      view.api.answers[purchasePath(2)] = ANSWER[state](2);
      await view.flow.history.retry();
      expect(told(view)).toEqual([state, state]);
    },
  );

  it('a page shown as waiting is not relabelled: it stays whole, under a warning, until it is read', async () => {
    const view = await at('waiting');
    const { api, flow, open, history } = view;
    const release = api.hold(HISTORY);
    api.answers[HISTORY] = list('cancelled');
    const reading = flow.refresh();
    await open(2);
    api.answers[purchasePath(2)] = OFFLINE;
    release();
    await reading;
    await flush();
    expect(history().purchase).toMatchObject({
      value: { state: 'waiting', programs: [{ status: 'provisional' }] },
      stale: { code: 'network' },
      reading: false,
    });
    expect(told(view)[0]).toBe('cancelled');
    api.answers[purchasePath(2)] = cancelled(2);
    await flow.history.retry();
    expect(told(view)).toEqual(['cancelled', 'cancelled']);
    expect(history().purchase).not.toHaveProperty('stale');
  });

  it.each([
    ['complete', 'cancelled'],
    ['cancelled', 'complete'],
  ] as const)('scenario B: %s is never replaced by a page that says %s', async (known, said) => {
    const view = await at(known);
    view.api.answers[purchasePath(2)] = ANSWER[said](2);
    await view.open(2);
    expect(told(view)).toEqual([known, 'error']);
    // Nor over a page that was read before.
    const other = await at(known);
    await other.open(2);
    other.api.answers[purchasePath(2)] = ANSWER[said](2);
    await other.flow.refresh();
    expect(told(other)).toEqual([known, known]);
    expect(other.history().purchase).toMatchObject({ stale: {}, reading: false });
  });

  it.each([
    ['complete', 'cancelled'],
    ['cancelled', 'complete'],
  ] as const)('a list that turns %s into %s is a failed read: nothing of it is kept', async (known, said) => {
    const view = await at(known);
    view.api.answers[HISTORY] = historyPage([row(0), row(1), row(2, { state: said })]);
    await view.flow.refresh();
    expect(view.shown()).toEqual([1, 2]);
    expect(told(view)[0]).toBe(known);
    expect(view.list()).toMatchObject({ stale: true, loading: false });
  });

  it.each(FINAL)('a late list that still waits changes nothing after the page said %s', async (state) => {
    const view = await at('waiting');
    const release = view.api.hold(HISTORY);
    const late = view.flow.refresh();
    view.api.answers[purchasePath(2)] = ANSWER[state](2);
    await view.open(2);
    release();
    await late;
    await flush();
    expect(told(view)).toEqual([state, state]);
    expect(view.asked()).toEqual([HISTORY, purchasePath(2)]);
  });

  it('another customer starts without what was known of this one', async () => {
    const first = await at('cancelled');
    first.flow.dispose();
    const second = await at('waiting');
    await second.open(2);
    expect(told(second)).toEqual(['waiting', 'waiting']);
  });
});

describe('decision 82A, C6-03: a page is about the record it was opened from', () => {
  const AT = minutesAgo(-60);
  const item = change(20, 1, { at: AT });
  const withChange = (over: Record<string, unknown>, facts = {}) =>
    purchase(1, facts, { changes: [changed(20, over)] });
  const at = (answer: unknown, first: ReturnType<typeof row> = item) =>
    opened({ [HISTORY]: historyPage([first, row(1)]), [purchasePath(1)]: answer });

  it.each<[string, unknown]>([
    ['a correction under the ID of a return', withChange({ kind: 'correction', fullReturn: null })],
    ['a full return that the list calls partial', withChange({ fullReturn: true })],
    ['a return of another time', withChange({ recordedAt: minutesAgo(-61) })],
    ['a purchase without the return', purchase(1)],
    ['another purchase', { ...withChange({}), purchase: purchase(3).purchase }],
  ])('refuses %s', async (_, answer) => {
    const view = await at(answer);
    await view.open(20);
    expect(view.history().purchase).toMatchObject({ status: 'error' });
    expect(view.shown()).toEqual([20, 1]);
    view.api.answers[purchasePath(1)] = withChange({});
    await view.flow.history.retry();
    expect(view.history().purchase).toMatchObject({ status: 'ready' });
  });

  it.each([
    ['bought at another time', { purchasedAt: minutesAgo(9) }],
    ['claimed at another time', { claimedAt: minutesAgo(-5) }],
  ])('refuses a purchase %s than its row says', async (_, facts) => {
    const view = await at(purchase(1, facts));
    await view.open(1);
    expect(view.history().purchase).toMatchObject({ status: 'error' });
  });

  it.each<[string, unknown]>([
    ['loses a change', purchase(1)],
    ['gives a change another kind', withChange({ kind: 'correction', fullReturn: null })],
    ['moves the purchase to another time', withChange({}, { purchasedAt: minutesAgo(9) })],
  ])('a newer answer that %s leaves what was shown, under a warning', async (_, answer) => {
    const view = await at(withChange({}));
    await view.open(1);
    view.api.answers[purchasePath(1)] = answer;
    await view.flow.refresh();
    expect(view.history().purchase).toMatchObject({
      status: 'ready',
      value: { changes: [{ kind: 'return' }] },
      stale: {},
    });
  });

  it('what may change does: names, the receipt number, a review that closes, a new change', async () => {
    const view = await at(withChange({}));
    await view.open(1);
    const fixed = changed(21, {
      kind: 'correction',
      fullReturn: null,
      recordedAt: minutesAgo(-70),
      lines: [],
    });
    view.api.answers[purchasePath(1)] = purchase(
      1,
      { currentShopName: 'Cedar', receiptReference: 'G-099' },
      { changes: [changed(20), fixed] },
    );
    await view.flow.refresh();
    expect(view.history().purchase).toMatchObject({
      value: { currentShopName: 'Cedar', changes: [{}, {}] },
    });
    expect(view.history().purchase).not.toHaveProperty('stale');
  });
});

describe('decision 82A, C6-04: what was cleared stays cleared', () => {
  const REFUSAL = { fail: { code: 'session_expired', status: 401 } };
  const answers = { ...THREE, [purchasePath(3)]: purchase(3) };
  const CLEARED = {
    list: { items: [], nextCursor: null, loading: false, loaded: false },
    pages: [],
    purchase: null,
  };

  it.each([
    ['an answer', null],
    ['a failure', OFFLINE],
  ])('a purchase is refused while the list is read: %s of the list changes nothing', async (_, late) => {
    const view = await twoPages(answers);
    if (late) view.api.answers[HISTORY] = late;
    const release = view.api.hold(HISTORY);
    const reading = view.flow.refresh();
    view.api.answers[purchasePath(3)] = REFUSAL;
    await view.open(3);
    expect(view.history()).toMatchObject(CLEARED);
    release();
    await reading;
    expect(view.history()).toMatchObject(CLEARED);
    expect(view.list().error).toEqual({ code: 'session_expired' });
  });

  it('the same while the next page is read', async () => {
    const view = await twoPages({ ...answers, [purchasePath(3)]: REFUSAL });
    const release = view.api.hold(after(40));
    const reading = view.flow.history.more();
    await view.open(3);
    release();
    await reading;
    expect(view.history()).toMatchObject(CLEARED);
  });

  it.each([
    ['an answer', null],
    ['a failure', OFFLINE],
  ])('the list is refused while a purchase is read: %s of the purchase changes nothing', async (_, late) => {
    const view = await twoPages({ ...answers, ...(late && { [purchasePath(3)]: late }) });
    const releaseList = view.api.hold(HISTORY);
    view.api.answers[HISTORY] = REFUSAL;
    const reading = view.flow.refresh();
    const releasePage = view.api.hold(purchasePath(3));
    const opening = view.open(3);
    releaseList();
    await reading;
    expect(view.history()).toMatchObject(CLEARED);
    releasePage();
    await opening;
    expect(view.history()).toMatchObject(CLEARED);
  });

  it('a new read after it shows the records again, with nothing known from before', async () => {
    const view = await twoPages({ ...answers, [purchasePath(3)]: REFUSAL });
    await view.open(3);
    await view.flow.history.retry();
    expect(view.shown()).toEqual(range(1, 20));
    expect(view.list().error).toBeNull();
    view.api.answers[purchasePath(3)] = purchase(3);
    await view.open(3);
    expect(view.history().purchase?.status).toBe('ready');
  });
});

/** The app around it: the real sign-in flow, its renewal of tokens, and the customer's area of one session. */
describe('decision 82A, C6-04: in the whole app', () => {
  const LIST = `GET ${HISTORY}?limit=20`;
  const ONE = `GET ${purchasePath(1)}`;
  const REFRESH = 'POST /v1/auth/sessions/refresh';
  async function app() {
    const api = new FakeApi();
    const storage = new ControlledStorage();
    storage.value = FakeApi.stored(api.issue());
    for (const view of ['current', 'past'])
      api.data.set(`GET /v1/me/wallet?view=${view}&limit=20`, () => wallet([]));
    api.data.set(LIST, () => historyPage([row(1)]));
    api.data.set(ONE, () => purchase(1));
    const http = api.http;
    const refresher = createSessionRefresher({ http, storage, signOutDeadline: new ManualDeadline().start });
    // As transport.ts throws a refusal: with its status.
    const call: typeof api.call = async (...request) => {
      try {
        return await api.call(...request);
      } catch (failure) {
        const { code } = failure as { code?: string };
        throw code === 'session_expired' || code === 'unauthenticated'
          ? { ...(failure as object), status: 401 }
          : failure;
      }
    };
    const signIn = createSignInFlow({ call, refresher });
    await signIn.start();
    const flow = createCustomerFlow({
      call: signIn.authed,
    });
    // The signed-in area goes with its session, as SignInScreen renders it.
    signIn.subscribe(() => {
      if (signIn.getState().step.kind !== 'done') flow.dispose();
    });
    await flow.start();
    flow.openHistory();
    await flush();
    const items = () => flow.history.getState().list.items;
    expect(items()).toHaveLength(1);
    const openFirst = async () => {
      const [record] = items();
      if (record) await flow.openRecord(record);
    };
    return { api, signIn, flow, items, openFirst };
  }

  it('the renewal fails for a passing reason: still signed in, and a late list brings nothing back', async () => {
    const { api, signIn, flow, items, openFirst } = await app();
    const held = api.hold(LIST, 'after');
    const reading = flow.refresh();
    await held.reached;
    api.latest.accessExpired = true;
    // The refresher tries twice before it gives up for now.
    api.answer(REFRESH, 503);
    api.answer(REFRESH, 503);
    await openFirst();
    expect(items()).toEqual([]);
    held.release();
    await reading;
    expect(items()).toEqual([]);
    expect(signIn.getState().step.kind).toBe('done');
    await flow.history.retry();
    expect(items()).toHaveLength(1);
  });

  it('an access token that only ran out is renewed: nothing is cleared, and nobody is signed out', async () => {
    const { api, signIn, flow, items, openFirst } = await app();
    api.latest.accessExpired = true;
    await openFirst();
    expect(items()).toHaveLength(1);
    expect(flow.history.getState().purchase?.status).toBe('ready');
    expect(signIn.getState().step.kind).toBe('done');
  });

  it.each(['the session ended', 'the customer signed out'])(
    '%s: a late list brings nothing back',
    async (how) => {
      const { api, signIn, flow, items, openFirst } = await app();
      const held = api.hold(LIST, 'after');
      const reading = flow.refresh();
      await held.reached;
      if (how === 'the session ended') {
        api.latest.revoked = 'sign_out';
        await openFirst();
      } else await signIn.signOut();
      held.release();
      await reading;
      expect(items()).toEqual([]);
      expect(signIn.getState().step.kind).toBe('start');
    },
  );

  it('a refusal that belongs to an operation clears nothing and ends no session', async () => {
    const { api, signIn, items, openFirst } = await app();
    api.data.set(ONE, () => new Answer(403, { code: 'forbidden' }));
    await openFirst();
    expect(items()).toHaveLength(1);
    expect(signIn.getState().step.kind).toBe('done');
  });
});
