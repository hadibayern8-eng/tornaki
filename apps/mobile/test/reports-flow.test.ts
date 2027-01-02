import { describe, expect, it } from 'vitest';
import {
  createCustomerFlow,
  customerCanGoBack,
  reportChanged,
  reportReady,
  type CustomerFlow,
} from '../src/customer-flow';
import { standingOf } from '../src/reports/report-text';
import { CURRENT, cardsApi, earned, rewardPage, wallet } from './support/cards';
import { HISTORY, historyPage, minutesAgo, uuid } from './support/history';
import { NOTICES, noticesPage, record, reportNotice } from './support/notices';
import {
  GEMMAYZEH,
  HAMRA,
  REPORTS,
  REWARD,
  STANDINGS,
  report,
  reportPath,
  reportRows,
  reportsAfter,
  reportsPage,
  standing,
} from './support/reports';

/**
 * The customer's reports (owner decision 85, Stage C7.2) without React Native: the list, a report and its refresh,
 * sending and a report that exists already, escalation, and where Back leads. Synthetic data only.
 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const REWARD_PATH = `/v1/me/rewards/${REWARD}`;
const FILE = `POST ${REWARD_PATH}/complaints`;
const ONE = reportPath(90);
const ESCALATE = `POST ${ONE}/escalation`;
const NETWORK = { fail: { code: 'network' } };
const gone = { fail: { code: 'complaint_not_found', status: 404 } };
const shops = [
  { id: HAMRA, name: 'Hamra' },
  { id: GEMMAYZEH, name: 'Gemmayzeh' },
];
const reward = (over = {}) => rewardPage({ ...earned('coffee', { id: REWARD }), shops, ...over });

/** The API of the other flow tests, with keys: an answer may be set for a command too (`POST path`). */
function server(answers: Record<string, unknown> = {}) {
  const api = cardsApi({
    [CURRENT]: wallet([]),
    [REWARD_PATH]: reward(),
    [REPORTS]: reportsPage([report(90)]),
    [ONE]: report(90),
    ...answers,
  });
  const posts: { path: string; key?: string; body: unknown }[] = [];
  const call = (async (
    method: string,
    path: string,
    headers?: Record<string, string>,
    body?: unknown,
  ): Promise<unknown> => {
    if (method === 'GET') return api.call(method, path);
    posts.push({ path: `${method} ${path}`, key: headers?.['idempotency-key'], body });
    return api.call('GET', `${method} ${path}`);
  }) as never;
  const reads = (path: string) => api.sent.filter((sent) => sent === path).length;
  return { ...api, posts, call, reads };
}
async function started(answers: Record<string, unknown> = {}) {
  const api = server(answers);
  let n = 0;
  const flow = createCustomerFlow({ call: api.call, newId: () => `key-${(n += 1)}` });
  await flow.start();
  return { api, flow, state: flow.getState, list: flow.reports.getState };
}
const shown = (flow: CustomerFlow) => {
  const { complaint } = flow.getState();
  return complaint?.status === 'ready' ? complaint.value : null;
};
const openList = async (flow: CustomerFlow) => {
  flow.selectTab('reports');
  await flush();
};

describe('the list (C7-F06, F07, F08)', () => {
  it('stays in sight while it is read again, and under a warning when that fails', async () => {
    const { api, flow, list } = await started();
    await openList(flow);
    const release = api.hold(REPORTS);
    const again = flow.refresh();
    expect(list()).toMatchObject({ loading: true, loaded: true, items: [{ id: uuid(90) }] });
    api.answers[REPORTS] = NETWORK;
    release();
    await again;
    expect(list()).toMatchObject({ items: [{ id: uuid(90) }], loading: false });
    const failing = flow.refresh();
    await failing;
    expect(list()).toMatchObject({ items: [{ id: uuid(90) }], stale: true, error: { code: 'network' } });
    api.answers[REPORTS] = reportsPage([report(90, STANDINGS.replied)]);
    await flow.reports.retry();
    expect(list()).toMatchObject({ stale: false, items: [{ firstRespondedAt: minutesAgo(60) }] });
  });

  it('Back from a report shows it as it was left, with every page, and asks for nothing', async () => {
    const { api, flow, list } = await started({
      [REPORTS]: reportsPage(reportRows(1, 20), true),
      [reportsAfter(20)]: reportsPage(reportRows(21, 25)),
      [reportPath(23)]: reportRows(23, 23)[0],
    });
    await openList(flow);
    await flow.reports.more();
    expect(list().items).toHaveLength(25);
    await flow.openComplaint(uuid(23));
    const before = api.sent.length;
    flow.back();
    await flush();
    expect(flow.getState()).toMatchObject({ tab: 'reports', screen: { kind: 'tabs' } });
    expect(list().items).toHaveLength(25);
    expect(api.sent).toHaveLength(before);
  });

  it('a report read by itself brings its own row up to date', async () => {
    const { api, flow, list } = await started();
    await openList(flow);
    api.answers[ONE] = standing('final');
    await flow.openComplaint(uuid(90));
    flow.back();
    expect(list().items).toMatchObject([{ status: 'closed', outcome: 'rejected_final' }]);
    expect(api.reads(REPORTS)).toBe(1);
  });

  it('a refresh goes past the first known report while one below it can still change', async () => {
    const open = reportRows(1, 25);
    const { api, flow, list } = await started({
      [REPORTS]: reportsPage(open.slice(0, 20), true),
      [reportsAfter(20)]: reportsPage(open.slice(20)),
    });
    await openList(flow);
    await flow.reports.more();
    const settled = { ...standing('final', 25), reward: open[24]?.reward };
    api.answers[reportsAfter(20)] = reportsPage([...open.slice(20, 24), settled]);
    await flow.refresh();
    expect(list().items.at(-1)).toMatchObject({ id: uuid(25), status: 'closed' });
    // Nothing below the first page can change any more: one page is enough.
    const rest = reportRows(21, 25).map((row, index) => ({
      ...standing('final', 21 + index),
      reward: row.reward,
    }));
    api.answers[reportsAfter(20)] = reportsPage(rest);
    await flow.refresh();
    const before = api.reads(reportsAfter(20));
    await flow.refresh();
    expect(api.reads(reportsAfter(20))).toBe(before);
    expect(list().items).toHaveLength(25);
  });

  /** The report `n` of the list, about its own reward, in one of the states of the server. */
  const row = (n: number, name: string, over: Record<string, unknown> = {}) => {
    const view = standing(name, n);
    return { ...view, reward: { ...view.reward, id: uuid(5000 + n), ...over } };
  };
  const rows = (from: number, to: number, name: string) =>
    Array.from({ length: to - from + 1 }, (_, index) => row(from + index, name));
  /** 25 reports on two pages: only the one filed 23 minutes ago may still change. */
  async function withSecondPage(below: { id: string }) {
    const second = (one: { id: string }) => [...rows(21, 22, 'final'), one, ...rows(24, 25, 'closed')];
    const all = await started({
      [REPORTS]: reportsPage(rows(1, 20, 'final'), true),
      [reportsAfter(20)]: reportsPage(second(below)),
    });
    await openList(all.flow);
    await all.flow.reports.more();
    return {
      ...all,
      change: (one: { id: string }) => (all.api.answers[reportsAfter(20)] = reportsPage(second(one))),
      row: () => all.list().items[22],
    };
  }

  // C7.2-02: the decision is final, the pickup that follows it is not.
  it.each([
    ['the pickup is arranged', row(23, 'upheld'), row(23, 'arranged'), 'arranged'],
    [
      'a paused reward is available again',
      row(23, 'arranged', { state: 'paused' }),
      row(23, 'arranged'),
      'arranged',
    ],
    ['its reward is paused', row(23, 'arranged'), row(23, 'arranged', { state: 'paused' }), 'upheld'],
    ['its pickup expires', row(23, 'arranged'), row(23, 'arranged', { state: 'expired' }), 'upheld'],
    [
      'a notice opens an expired pickup again',
      row(23, 'upheld', { state: 'expired' }),
      row(23, 'arranged'),
      'arranged',
    ],
    ['its reward is collected', row(23, 'arranged'), row(23, 'upheldCollected'), 'upheld'],
    [
      'its deadline moves',
      row(23, 'arranged'),
      row(23, 'arranged', { deadline: '2027-02-01T20:00:00.000Z' }),
      'arranged',
    ],
  ])('an upheld report below the first page follows its reward: %s', async (_what, before, after, told) => {
    const { api, flow, list, change, row: shownRow } = await withSecondPage(before);
    expect(shownRow()).toEqual(before);
    change(after);
    const reads = api.sent.length;
    await flow.refresh();
    expect(shownRow()).toEqual(after);
    expect(standingOf(shownRow() as never)).toBe(told);
    expect(list().items).toHaveLength(25);
    // The list is read, never a report by itself.
    expect(api.sent.slice(reads)).toEqual([REPORTS, reportsAfter(20)]);
  });

  it('once its reward is collected nothing of it can change: the first page is enough again', async () => {
    const { api, flow, change, row: shownRow } = await withSecondPage(row(23, 'arranged'));
    change(row(23, 'upheldCollected'));
    await flow.refresh();
    const reads = api.sent.length;
    await flow.refresh();
    expect(api.sent.slice(reads)).toEqual([REPORTS]);
    expect(shownRow()).toMatchObject({ reward: { state: 'collected' } });
  });

  it('a failed read of the page below keeps every report, under a warning', async () => {
    const { api, flow, list, row: shownRow } = await withSecondPage(row(23, 'upheld'));
    api.answers[reportsAfter(20)] = NETWORK;
    await flow.refresh();
    expect(list()).toMatchObject({ stale: true, loading: false, error: { code: 'network' } });
    expect(list().items).toHaveLength(25);
    expect(shownRow()).toEqual(row(23, 'upheld'));
  });

  it('with many pages loaded, a refresh reads only as far as a report can still change', async () => {
    const { api, flow, list } = await started({ [REPORTS]: reportsPage(rows(1, 20, 'final'), true) });
    for (let n = 20; n < 200; n += 20)
      api.answers[reportsAfter(n)] = reportsPage(
        rows(n + 1, n + 20, 'final').map((one, index) => (n + index === 99 ? row(100, 'upheld') : one)),
        true,
      );
    await openList(flow);
    for (let n = 20; n < 200; n += 20) await flow.reports.more();
    expect(list().items).toHaveLength(200);
    const reads = api.sent.length;
    // A refresh asks for longer pages.
    api.answers[reportsAfter(20)] = reportsPage(rows(21, 70, 'final'), true);
    api.answers[reportsAfter(70)] = reportsPage(
      rows(71, 120, 'final').map((one, index) => (index === 29 ? row(100, 'arranged') : one)),
      true,
    );
    await flow.refresh();
    expect(api.sent.slice(reads)).toEqual([REPORTS, reportsAfter(20), reportsAfter(70)]);
    expect(list().items).toHaveLength(200);
    expect(list().items[99]).toEqual(row(100, 'arranged'));
    expect(list().nextCursor).toBe(`complaints.${uuid(200)}`);
  });

  it('a damaged page replaces nothing, and a place that leads back is given up, never asked for ever', async () => {
    const { api, flow, list } = await started({ [REPORTS]: reportsPage(reportRows(1, 20), true) });
    api.answers[reportsAfter(20)] = reportsPage(reportRows(1, 20), true);
    await openList(flow);
    for (let press = 0; press < 5; press += 1) await flow.reports.more();
    expect(list().items).toHaveLength(20);
    expect(list()).toMatchObject({ nextCursor: null, stale: true });
    expect(api.reads(reportsAfter(20))).toBe(2);
    api.answers[REPORTS] = reportsPage([report(1, { actions: null })]);
    await flow.reports.retry();
    expect(list().items).toHaveLength(20);
    api.answers[REPORTS] = reportsPage(reportRows(1, 20));
    await flow.reports.retry();
    expect(list()).toMatchObject({ stale: false, error: null });
  });

  it('a page that gives a known report to another reward or shop is refused', async () => {
    const { api, flow, list } = await started();
    await openList(flow);
    api.answers[REPORTS] = reportsPage([report(90, { shop: { id: GEMMAYZEH, name: 'Gemmayzeh' } })]);
    await flow.refresh();
    expect(list()).toMatchObject({ stale: true, items: [{ shop: { id: HAMRA } }] });
  });

  it('a refused session clears it; signing out clears everything, and no late answer brings it back', async () => {
    const { api, flow, state, list } = await started();
    await openList(flow);
    await flow.openComplaint(uuid(90));
    const release = api.hold(ONE);
    const late = flow.refresh();
    flow.dispose();
    release();
    await late;
    expect(list()).toMatchObject({ items: [], loaded: false });
    expect(state()).toMatchObject({ complaint: null, form: { shopId: '', description: '' } });

    const other = await started();
    await openList(other.flow);
    other.api.answers[REPORTS] = { fail: { code: 'unauthenticated', status: 401 } };
    await other.flow.refresh();
    expect(other.list()).toMatchObject({ items: [], loaded: false, error: { code: 'unauthenticated' } });
  });
});

describe('a report on screen (C7-F06, F08)', () => {
  it('stays while it is read again, and under a warning when that fails or cannot be believed', async () => {
    const { api, flow, state } = await started();
    await openList(flow);
    await flow.openComplaint(uuid(90));
    const release = api.hold(ONE);
    const again = flow.refresh();
    expect(state().complaint).toMatchObject({ status: 'ready', reading: true });
    release();
    await again;
    expect(state().complaint).toEqual({ status: 'ready', value: report(90) });
    for (const answer of [
      NETWORK,
      { fail: { code: 'internal_error', status: 500 } },
      report(90, { actions: null }),
      report(91),
      report(90, { shop: { id: GEMMAYZEH, name: 'Gemmayzeh' } }),
      report(90, { reward: { ...report(90).reward, id: uuid(1) } }),
    ]) {
      api.answers[ONE] = answer;
      await flow.refresh();
      expect(state().complaint).toMatchObject({ status: 'ready', stale: {}, value: { id: uuid(90) } });
      expect(shown(flow)).toEqual(report(90));
    }
    api.answers[ONE] = standing('replied');
    await flow.retry();
    expect(state().complaint).toEqual({ status: 'ready', value: standing('replied') });
  });

  it('one that is gone is taken away, and one opened from another reward is not believed', async () => {
    const { api, flow, state } = await started();
    await flow.openReward(REWARD);
    await flow.openComplaint(uuid(90));
    expect(shown(flow)).not.toBeNull();
    api.answers[ONE] = gone;
    await flow.refresh();
    expect(state().complaint).toMatchObject({ status: 'error', error: { code: 'complaint_not_found' } });
    api.answers[ONE] = report(90, { reward: { ...report(90).reward, id: uuid(1) } });
    await flow.refresh();
    expect(state().complaint).toMatchObject({ status: 'error' });
  });

  it('another report never shows the one before it, not even while it loads', async () => {
    const { api, flow, state } = await started({ [reportPath(91)]: report(91) });
    await openList(flow);
    await flow.openComplaint(uuid(90));
    flow.back();
    const release = api.hold(reportPath(91));
    const second = flow.openComplaint(uuid(91));
    expect(state().complaint).toEqual({ status: 'loading' });
    release();
    await second;
    expect(shown(flow)?.id).toBe(uuid(91));
  });
});

describe('sending a report (C7-F09, F11)', () => {
  async function onForm(answers: Record<string, unknown> = {}) {
    const all = await started(answers);
    await all.flow.openReward(REWARD);
    all.flow.openComplaintForm();
    all.flow.setForm({ shopId: HAMRA, description: '  They refused my coffee ' });
    return all;
  }
  /** As the server answers what it has just created: filed at the time of its answer. */
  const created = (over = {}) => report(90, { serverTime: report(90).filedAt, ...over });

  // C7-R11: the server does not say which request created a report, so its being on file is all that is told.
  it('the one sent is told as being on file, shown at once, and read afresh', async () => {
    const { api, flow, state } = await onForm({ [FILE]: created() });
    const release = api.hold(ONE);
    await flow.fileComplaint();
    expect(state()).toMatchObject({
      done: 'onFile',
      screen: { kind: 'complaint', complaintId: uuid(90), rewardId: REWARD },
      complaint: { status: 'ready', reading: true },
    });
    release();
    await flush();
    expect(state()).toMatchObject({ done: 'onFile', complaint: { value: { id: uuid(90) } } });
    expect(api.posts).toEqual([
      { path: FILE, key: 'key-1', body: { shopId: HAMRA, description: 'They refused my coffee' } },
    ]);
  });

  it.each([
    ['at another shop', report(90, { shop: { id: GEMMAYZEH, name: 'Gemmayzeh' } })],
    ['at the same shop, with other words', report(90, { description: 'Filed last week' })],
    ['rejected by the shop, with other words', { ...standing('rejected'), description: 'Filed last week' }],
  ])('one that exists already, %s, is opened and told as the existing one', async (_what, existing) => {
    const { api, flow, state } = await onForm({ [FILE]: existing, [ONE]: existing });
    await flow.fileComplaint();
    await flush();
    expect(state()).toMatchObject({ done: 'existing', uncertain: null, error: null, held: [], busy: null });
    expect(shown(flow)).toEqual(existing);
    expect(api.posts).toHaveLength(1);
    // No loop: Back leads to the reward, and a new form starts empty.
    flow.back();
    await flush();
    expect(state().screen).toMatchObject({ kind: 'reward', rewardId: REWARD });
  });

  // C7-R11: also an older one in the same words, whatever became of it, is on file and no more.
  it.each([
    ['just created', created()],
    ['filed earlier', report(90)],
    ['rejected by the shop', standing('rejected')],
  ])('one with the shop and words sent, %s, is told as being on file', async (_what, answer) => {
    const { api, flow, state } = await onForm({ [FILE]: answer, [ONE]: answer });
    await flow.fileComplaint();
    await flush();
    expect(state()).toMatchObject({ done: 'onFile', uncertain: null, held: [], busy: null });
    expect(shown(flow)).toEqual(answer);
    expect(api.posts).toHaveLength(1);
  });

  it('an answer about another reward is no answer: held, and sent again with its key', async () => {
    const other = report(90, { reward: { ...report(90).reward, id: uuid(1) } });
    const { api, flow, state } = await onForm({ [FILE]: other });
    await flow.fileComplaint();
    expect(state()).toMatchObject({ uncertain: 'complaint', screen: { kind: 'complaintForm' }, done: null });
    // The one it gets then was filed before: by the first sending, or by something else. Neither is claimed.
    api.answers[FILE] = report(90);
    await flow.retry();
    expect(state()).toMatchObject({ done: 'onFile', uncertain: null });
    expect(api.posts.map(({ key }) => key)).toEqual(['key-1', 'key-1']);
  });

  it('without an answer: no success, no second sending by itself, and one that was there is still told', async () => {
    const { api, flow, state } = await onForm({ [FILE]: NETWORK });
    await flow.fileComplaint();
    await flow.refresh();
    expect(state()).toMatchObject({ uncertain: 'complaint', done: null, form: { shopId: HAMRA } });
    expect(api.posts).toHaveLength(1);
    api.answers[FILE] = report(90, { shop: { id: GEMMAYZEH, name: 'Gemmayzeh' } });
    await flow.retry();
    expect(state().done).toBe('another');
  });

  // C7.2-01: the same words and the same shop do not tell whose sending it was. C7.2-04: a different report does not
  // tell what became of the one sent: it may have been recorded and decided before the other one was filed.
  it.each([
    ['an older report with the same shop and words', report(90), 'onFile'],
    ['one created by the repeated sending itself', created(), 'onFile'],
    [
      'an older report at another shop',
      report(90, { shop: { id: GEMMAYZEH, name: 'Gemmayzeh' } }),
      'another',
    ],
    ['one with other words', report(90, { description: 'Filed last week' }), 'another'],
    [
      'a different one that the shop rejected',
      { ...standing('rejected'), description: 'Filed last week' },
      'another',
    ],
    ['one created now for another shop', created({ shop: { id: GEMMAYZEH, name: 'Gemmayzeh' } }), 'another'],
  ])('after a lost answer, %s is opened and told as what is known', async (_what, answer, told) => {
    const { api, flow, state } = await onForm({ [FILE]: NETWORK, [ONE]: answer });
    await flow.fileComplaint();
    expect(state().uncertain).toBe('complaint');
    api.answers[FILE] = answer;
    await flow.retry();
    await flush();
    expect(state()).toMatchObject({
      done: told,
      uncertain: null,
      held: [],
      screen: { kind: 'complaint', complaintId: uuid(90), rewardId: REWARD },
    });
    expect(shown(flow)).toEqual(answer);
    const [first, second, ...more] = api.posts;
    expect(first).toEqual({
      path: FILE,
      key: 'key-1',
      body: { shopId: HAMRA, description: 'They refused my coffee' },
    });
    expect(second).toEqual(first);
    expect(more).toEqual([]);
  });

  it('a doubt outlasts an answer that judged nothing: a different report after it is told as another', async () => {
    const { api, flow, state } = await onForm({ [FILE]: NETWORK });
    await flow.fileComplaint();
    api.answers[FILE] = { fail: { code: 'rate_limited', status: 429 } };
    await flow.retry();
    expect(state()).toMatchObject({ uncertain: 'complaint', done: null });
    api.answers[FILE] = report(90, { description: 'Filed last week' });
    await flow.retry();
    expect(state()).toMatchObject({ done: 'another', uncertain: null, held: [] });
    expect(api.posts.map(({ key }) => key)).toEqual(['key-1', 'key-1', 'key-1']);
  });

  it('the report read afresh cannot be had: the answer stays, under a warning', async () => {
    const { flow, state } = await onForm({ [FILE]: created(), [ONE]: NETWORK });
    await flow.fileComplaint();
    await flush();
    expect(state().complaint).toMatchObject({ status: 'ready', stale: { code: 'network' } });
    expect(state().done).toBe('onFile');
  });

  it('pressed twice, it is sent once', async () => {
    const { api, flow } = await onForm({ [FILE]: created() });
    await Promise.all([flow.fileComplaint(), flow.fileComplaint(), flow.fileComplaint()]);
    expect(api.posts).toHaveLength(1);
  });

  it('the answer comes after the customer left: it opens nothing, and the reward is read again', async () => {
    const { api, flow, state } = await onForm({ [FILE]: created() });
    const release = api.hold(FILE);
    const sending = flow.fileComplaint();
    flow.back();
    await flush();
    const complaint = { id: uuid(90), status: 'open', reference: '4D69X9YJ' };
    api.answers[REWARD_PATH] = reward({ complaint });
    release();
    await sending;
    await flush();
    expect(state()).toMatchObject({ screen: { kind: 'reward' }, reward: { value: { complaint } } });
  });

  it('a doubt ends when the reward shows an undecided report, and not before', async () => {
    const { api, flow, state } = await onForm({ [FILE]: NETWORK });
    await flow.fileComplaint();
    flow.back();
    await flush();
    flow.openComplaintForm();
    expect(state().held).toHaveLength(1);
    api.answers[REWARD_PATH] = reward({
      complaint: { id: uuid(90), status: 'open', reference: '4D69X9YJ' },
    });
    flow.back();
    await flush();
    flow.openComplaintForm();
    expect(state()).toMatchObject({ held: [], form: { description: '' } });
    expect(api.posts).toHaveLength(1);
  });

  it('a text over the limit is kept whole and never sent; the longest one is', async () => {
    const { api, flow, state } = await onForm({ [FILE]: created() });
    const long = 'م'.repeat(1001);
    flow.setForm({ description: long });
    await flow.fileComplaint();
    expect(state().form.description).toBe(long);
    expect(api.posts).toEqual([]);
    flow.setForm({ description: ` ${'م'.repeat(1000)} ` });
    await flow.fileComplaint();
    expect(api.posts).toMatchObject([{ body: { description: 'م'.repeat(1000) } }]);
  });

  it('refused: the text stays, and nothing is held', async () => {
    const { flow, state } = await onForm({
      [FILE]: { fail: { code: 'complaint_not_allowed', status: 409 } },
    });
    await flow.fileComplaint();
    expect(state()).toMatchObject({
      error: { code: 'complaint_not_allowed' },
      uncertain: null,
      form: { description: '  They refused my coffee ' },
    });
  });
});

describe('the shop of a report (C7-R02)', () => {
  const OTHER = uuid(9200);
  const words = 'They refused my coffee';
  async function opened(over: Record<string, unknown> = {}, answers: Record<string, unknown> = {}) {
    const all = await started({ [REWARD_PATH]: reward(over), [FILE]: NETWORK, ...answers });
    await all.flow.openReward(REWARD);
    all.flow.openComplaintForm();
    return all;
  }

  it('the only one is chosen, which is no change that could be lost', async () => {
    const { api, flow, state } = await opened({ shops: shops.slice(1) });
    expect(state().form).toEqual({ shopId: GEMMAYZEH, description: '' });
    expect(reportChanged(state())).toBe(false);
    flow.setForm({ description: words });
    await flow.fileComplaint();
    expect(api.posts).toMatchObject([{ body: { shopId: GEMMAYZEH, description: words } }]);
  });

  it('of several none is chosen, and nothing is sent before one is', async () => {
    const { api, flow, state } = await opened();
    expect(state().form).toEqual({ shopId: '', description: '' });
    flow.setForm({ description: words });
    expect(reportReady(state())).toBe(false);
    await flow.fileComplaint();
    await flow.retry();
    expect(api.posts).toEqual([]);
    flow.setForm({ shopId: GEMMAYZEH });
    expect(reportReady(state())).toBe(true);
    await flow.fileComplaint();
    expect(api.posts).toMatchObject([{ body: { shopId: GEMMAYZEH, description: words } }]);
  });

  it.each([
    ['without any shop', { shops: [] }, ''],
    ['for a shop that does not take part', {}, uuid(77)],
    ['for a shop that no longer takes part', { shops: shops.slice(1) }, HAMRA],
  ])('%s nothing is sent', async (_what, over, shopId) => {
    const { api, flow, state } = await opened(over);
    flow.setForm({ shopId, description: words });
    expect(reportReady(state())).toBe(false);
    await flow.fileComplaint();
    expect(api.posts).toEqual([]);
  });

  it('the choice of one reward is not that of another, nor of a form opened again', async () => {
    const { flow, state } = await opened(
      {},
      { [`/v1/me/rewards/${OTHER}`]: reward({ id: OTHER, programId: 'books' }) },
    );
    flow.setForm({ shopId: HAMRA, description: words });
    flow.back();
    await flush();
    flow.openComplaintForm();
    expect(state().form).toEqual({ shopId: '', description: '' });
    flow.setForm({ shopId: HAMRA });
    flow.back();
    await flow.openReward(OTHER);
    flow.openComplaintForm();
    expect(state()).toMatchObject({ screen: { rewardId: OTHER }, form: { shopId: '', description: '' } });
  });

  it('one in doubt keeps its shop, words and key when the form is opened again', async () => {
    const { api, flow, state } = await opened();
    flow.setForm({ shopId: GEMMAYZEH, description: words });
    await flow.fileComplaint();
    flow.back();
    await flush();
    flow.openComplaintForm();
    flow.setForm({ shopId: '' });
    expect(state()).toMatchObject({
      uncertain: 'complaint',
      form: { shopId: GEMMAYZEH, description: words },
    });
    await flow.retry();
    expect(api.posts).toHaveLength(2);
    expect(api.posts[1]).toEqual(api.posts[0]);
  });
});

describe('escalation (C7-D04, F14)', () => {
  async function onReport(answers: Record<string, unknown> = {}) {
    const all = await started({ [ESCALATE]: standing('support'), ...answers });
    await openList(all.flow);
    await all.flow.openComplaint(uuid(90));
    return all;
  }

  it('nothing is sent before the question is confirmed, nor by Cancel, Back, Try again or a refresh', async () => {
    const { api, flow, state } = await onReport();
    await flow.escalate();
    flow.askEscalation();
    expect(state().screen).toMatchObject({ kind: 'complaint', question: true });
    await flow.refresh();
    expect(state().screen).toMatchObject({ question: true });
    flow.back();
    expect(state().screen).toEqual({ kind: 'complaint', complaintId: uuid(90) });
    await flow.escalate();
    await flow.retry();
    flow.back();
    expect(state().screen).toEqual({ kind: 'tabs' });
    expect(api.posts).toEqual([]);
  });

  it('confirmed once it is one request, however often it is pressed', async () => {
    const { api, flow, state, list } = await onReport();
    flow.askEscalation();
    await Promise.all([flow.escalate(), flow.escalate(), flow.escalate()]);
    await flush();
    expect(api.posts).toEqual([{ path: ESCALATE, key: 'key-1', body: undefined }]);
    expect(state()).toMatchObject({ done: 'escalate', held: [], screen: { kind: 'complaint' } });
    expect(state().screen).not.toHaveProperty('question');
    expect(list().items).toMatchObject([{ handledBy: 'support' }]);
  });

  it('without an answer: the report stays, and Try again sends the same operation', async () => {
    const { api, flow, state } = await onReport({ [ESCALATE]: NETWORK });
    flow.askEscalation();
    await flow.escalate();
    expect(state()).toMatchObject({ uncertain: 'escalate', done: null, screen: { kind: 'complaint' } });
    expect(state().screen).not.toHaveProperty('question');
    flow.askEscalation();
    expect(state().screen).not.toHaveProperty('question');
    // Still with the shop, as far as the server tells: the doubt stays.
    await flow.refresh();
    expect(state().uncertain).toBe('escalate');
    // An answer that leaves it with the shop cannot be the escalation's.
    api.answers[ESCALATE] = report(90);
    await flow.retry();
    expect(state().uncertain).toBe('escalate');
    api.answers[ESCALATE] = standing('support');
    await flow.retry();
    expect(state()).toMatchObject({ uncertain: null, done: 'escalate' });
    expect(api.posts.map(({ key }) => key)).toEqual(['key-1', 'key-1', 'key-1']);
  });

  it('a later read that shows it with support ends the doubt, without claiming a success', async () => {
    const { api, flow, state } = await onReport({ [ESCALATE]: NETWORK });
    flow.askEscalation();
    await flow.escalate();
    api.answers[ONE] = standing('support');
    await flow.refresh();
    expect(state()).toMatchObject({ uncertain: null, error: null, held: [], done: null });
    await flow.retry();
    expect(api.posts).toHaveLength(1);
  });

  it('too late by now: refused, told, and the report is read again', async () => {
    const { api, flow, state } = await onReport({
      [REPORTS]: reportsPage([standing('rejected')]),
      [ONE]: standing('rejected'),
      [ESCALATE]: { fail: { code: 'escalation_closed', status: 409 } },
    });
    flow.askEscalation();
    api.answers[ONE] = standing('rejectedEnded');
    await flow.escalate();
    await flush();
    expect(state()).toMatchObject({ error: { code: 'escalation_closed' }, held: [], uncertain: null });
    expect(shown(flow)).toMatchObject({ appealEnded: true, canEscalate: false });
    flow.askEscalation();
    expect(state().screen).not.toHaveProperty('question');
  });

  it('a question about a report that changed meanwhile is closed', async () => {
    const { api, flow, state } = await onReport();
    flow.askEscalation();
    api.answers[ONE] = standing('missed');
    await flow.refresh();
    expect(state().screen).not.toHaveProperty('question');
    expect(api.posts).toEqual([]);
  });

  it('confirmed and left: the answer opens nothing, and the list in front is read again', async () => {
    const { api, flow, state, list } = await onReport();
    const release = api.hold(ESCALATE);
    flow.askEscalation();
    const sending = flow.escalate();
    flow.back();
    flow.back();
    api.answers[REPORTS] = reportsPage([standing('support')]);
    release();
    await sending;
    await flush();
    expect(state()).toMatchObject({ screen: { kind: 'tabs' }, tab: 'reports', done: null });
    expect(list().items).toMatchObject([{ handledBy: 'support' }]);
  });
});

describe('where Back leads (J03, J07, J09)', () => {
  const routes = {
    reports: async (flow: CustomerFlow) => {
      await openList(flow);
      await flow.openComplaint(uuid(90));
    },
    reward: async (flow: CustomerFlow) => {
      await flow.openReward(REWARD);
      await flow.openComplaint(uuid(90));
    },
    notices: async (flow: CustomerFlow) => {
      flow.selectTab('notices');
      await flush();
      await flow.openNotice(record(reportNotice(1, 90)));
    },
    history: async (flow: CustomerFlow) => {
      flow.openHistory();
      await flush();
      await flow.openRecord({ kind: 'complaint', id: uuid(90), rewardId: null } as never);
    },
  };
  it.each<[keyof typeof routes, string[]]>([
    ['reports', ['reward', 'complaint', 'reports', 'profile', 'wallet']],
    ['reward', ['reward', 'wallet']],
    ['notices', ['reward', 'complaint', 'notices', 'wallet']],
    ['history', ['reward', 'complaint', 'history', 'wallet']],
  ])('from %s, over the reward and back, and nothing is written', async (route, path) => {
    const { api, flow, state } = await started({
      [NOTICES]: noticesPage([reportNotice(1, 90)]),
      [HISTORY]: historyPage([]),
    });
    await routes[route](flow);
    await flow.openReportedReward();
    const seen: string[] = [];
    const see = () => {
      const { screen, tab } = state();
      seen.push(screen.kind === 'tabs' ? tab : screen.kind);
    };
    see();
    while (customerCanGoBack(state())) {
      flow.back();
      await flush();
      see();
    }
    expect(seen).toEqual(path);
    expect(api.posts).toEqual([]);
  });

  it('the reward leads back to the report it was opened from, which stays shown meanwhile', async () => {
    const { api, flow, state } = await started({
      [REWARD_PATH]: reward({ complaint: { id: uuid(90), status: 'open', reference: '4D69X9YJ' } }),
    });
    await routes.reports(flow);
    await flow.openReportedReward();
    const release = api.hold(ONE);
    const again = flow.openComplaint(uuid(90));
    expect(state()).toMatchObject({
      screen: { kind: 'complaint', complaintId: uuid(90) },
      complaint: { status: 'ready', reading: true },
    });
    expect(state().screen).not.toHaveProperty('rewardId');
    release();
    await again;
    flow.back();
    expect(state()).toMatchObject({ tab: 'reports', screen: { kind: 'tabs' } });
  });

  it('the history opened from a report returns to it', async () => {
    const { flow, state } = await started({ [HISTORY]: historyPage([]) });
    await routes.reports(flow);
    flow.openHistory();
    await flush();
    flow.back();
    await flush();
    expect(state()).toMatchObject({ tab: 'reports', screen: { kind: 'complaint', complaintId: uuid(90) } });
  });
});
