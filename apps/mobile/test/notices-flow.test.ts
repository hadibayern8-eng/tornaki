import { describe, expect, it } from 'vitest';
import { createCustomerFlow } from '../src/customer-flow';
import { CURRENT, card, cardsApi, detail, earned as reward, rewardPage, wallet } from './support/cards';
import { customerComplaintView } from './support/complaint-view';
import { plain, receipt } from './support/deletion-server';
import {
  HISTORY,
  PAUSING,
  VISITS,
  changed,
  historyPage,
  line,
  minutesAgo,
  program,
  purchase,
  purchasePath,
  row,
  uuid,
} from './support/history';
import {
  NOTICES,
  changeNotice,
  deletionNotice,
  notice,
  noticeRows,
  noticesAfter,
  noticesPage,
  older,
  record,
  reportNotice,
} from './support/notices';

/**
 * The notices (owner decision 84, Stage C7.1) without React Native: the list and its pages, what each notice opens,
 * and where Back leads. Synthetic data only.
 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const A = uuid(9100);
const B = uuid(9101);
const REPORT = uuid(30);
const reportPath = `/v1/me/complaints/${REPORT}`;
const DELETION = '/v1/me/deletion-request';
const NETWORK = { fail: { code: 'network' } };
const report = (over = {}) => ({
  ...customerComplaintView({ id: REPORT, rewardId: A, shopId: uuid(40) }),
  ...over,
});
const received = { ...plain(), request: receipt() };
/** A return of purchase 1 that paused two rewards, recorded three minutes before its notice came. */
const RETURNED = purchase(
  1,
  {},
  {
    programs: [
      program({ rewardId: A, terms: PAUSING }),
      program({ programId: VISITS, name: 'Visits', currentName: 'Visits', rewardId: B, terms: PAUSING }),
    ],
    changes: [
      changed(20, {
        recordedAt: minutesAgo(-5),
        lines: [
          line({ rewardEffect: 'paused', rewardId: A }),
          line({ programId: VISITS, rewardEffect: 'paused', rewardId: B }),
        ],
      }),
    ],
  },
);
const RETURN = changeNotice(-8, { change: 20, of: 1 });

async function started(answers: Parameters<typeof cardsApi>[0] = {}) {
  const api = cardsApi({
    [CURRENT]: wallet([]),
    [NOTICES]: noticesPage([RETURN, notice(1), reportNotice(2, 30), deletionNotice(3)]),
    [`/v1/me/rewards/${A}`]: rewardPage(reward('coffee', { id: A })),
    [`/v1/me/rewards/${B}`]: rewardPage(reward('books', { id: B })),
    '/v1/me/programs/coffee': detail(card('coffee')),
    [reportPath]: report(),
    [DELETION]: received,
    [purchasePath(1)]: RETURNED,
    [HISTORY]: historyPage([row(1)]),
    ...answers,
  });
  const flow = createCustomerFlow({ call: api.call });
  await flow.start();
  flow.openNotices('home');
  await flush();
  const list = flow.notices.getState;
  const ids = () => list().items.map(({ id }) => Number(id.slice(-12)));
  const at = () => {
    const { tab, screen, noticesOver } = flow.getState();
    const [page] = flow.history.getState().pages.slice(-1);
    if (screen.kind !== 'tabs') return screen.kind;
    if (tab === 'history') return page?.kind ?? 'history';
    return noticesOver ? `${noticesOver}/${tab}` : tab;
  };
  const back = async () => {
    flow.back();
    await flush();
    return at();
  };
  const first = () => {
    const [item] = list().items;
    if (!item) throw new Error('no notice');
    return item;
  };
  return { api, flow, list, ids, at, back, first };
}
/** More pages shown: 1 to 40, and a place for the next. */
async function paged(answers: Parameters<typeof cardsApi>[0] = {}) {
  const all = await started({
    [NOTICES]: noticesPage(noticeRows(1, 20), true),
    [noticesAfter(20)]: noticesPage(noticeRows(21, 40), true),
    [noticesAfter(40)]: noticesPage(noticeRows(41, 45)),
    ...answers,
  });
  await all.flow.notices.more();
  expect(all.ids()).toHaveLength(40);
  return all;
}
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('the list', () => {
  it('a refresh keeps what was loaded, puts the new ones on top, and continues where it was (C7-F06)', async () => {
    const { api, flow, ids, list } = await paged();
    api.answers[NOTICES] = noticesPage([notice(-1), ...noticeRows(1, 19)], true);
    const release = api.hold(NOTICES);
    const refreshed = flow.refresh();
    expect(ids()).toEqual(numbers(1, 40));
    release();
    await refreshed;
    expect(ids()).toEqual([8001, ...numbers(1, 40)]);
    expect(list().nextCursor).toBe(`notices.${uuid(40)}`);
    await flow.notices.more();
    expect(ids()).toEqual([8001, ...numbers(1, 45)]);
  });

  it('a refresh that fails changes nothing but a warning, and Try again reads the list (C7-F06)', async () => {
    const { api, flow, ids, list } = await paged();
    const good = api.answers[NOTICES];
    for (const fail of [NETWORK, { nothing: true }, { fail: { status: 500, code: 'internal' } }]) {
      api.answers[NOTICES] = fail;
      await flow.refresh();
      expect(ids()).toEqual(numbers(1, 40));
      expect(list()).toMatchObject({ loading: false, stale: true, error: {} });
    }
    api.answers[NOTICES] = good;
    await flow.notices.retry();
    expect(ids()).toEqual(numbers(1, 40));
    expect(list()).toMatchObject({ stale: false, error: null });
  });

  it('a refresh that never meets the old ones reads as many as were shown, and not without end', async () => {
    const { api, flow, ids } = await paged();
    api.answers[NOTICES] = noticesPage(noticeRows(101, 120), true);
    api.answers[noticesAfter(120)] = noticesPage(noticeRows(121, 170), true);
    api.sent.length = 0;
    await flow.refresh();
    expect(api.sent).toEqual([NOTICES, noticesAfter(120)]);
    expect(ids()).toEqual(numbers(101, 170));
  });

  it('a failed next page is asked for again from the same place, and nothing is lost', async () => {
    const { api, flow, ids, list } = await paged({ [noticesAfter(40)]: NETWORK });
    await flow.notices.more();
    expect(list()).toMatchObject({ error: { code: 'network' }, nextCursor: `notices.${uuid(40)}` });
    expect(ids()).toEqual(numbers(1, 40));
    api.answers[noticesAfter(40)] = noticesPage(noticeRows(41, 45));
    await flow.notices.retry();
    expect(ids()).toEqual(numbers(1, 45));
  });

  it('a place the API refuses is not asked for again: the list is read from its start (C7-F07)', async () => {
    const refused = { fail: { code: 'invalid_request', status: 400 } };
    const { api, flow, ids, list } = await paged({ [noticesAfter(40)]: refused });
    await flow.notices.more();
    expect(list()).toMatchObject({ stale: true, nextCursor: null });
    expect(ids()).toEqual(numbers(1, 40));
    api.sent.length = 0;
    await flow.notices.retry();
    expect(api.sent[0]).toBe(NOTICES);
    expect(api.sent).not.toContain(noticesAfter(40));
    expect(ids().slice(0, 40)).toEqual(numbers(1, 40));
    expect(list()).toMatchObject({ stale: false, error: null });
  });

  it('pages that lead back to earlier ones are given up after the second time (C7-F07)', async () => {
    const round = noticesPage(noticeRows(21, 40), true);
    const { api, flow, ids, list } = await paged({ [noticesAfter(40)]: round });
    await flow.notices.more();
    expect(list()).toMatchObject({ error: {}, nextCursor: `notices.${uuid(40)}` });
    await flow.notices.retry();
    expect(list()).toMatchObject({ stale: true, nextCursor: null });
    for (let press = 0; press < 5; press += 1) await flow.notices.more();
    expect(api.sent.filter((path) => path === noticesAfter(40))).toHaveLength(2);
    expect(ids()).toEqual(numbers(1, 40));
  });

  it.each([
    ['a next place that is no cursor', { ...noticesPage(noticeRows(41, 45)), nextCursor: '../wallet' }],
    ['a page above the last one', noticesPage(noticeRows(5, 9).map((row) => ({ ...row, id: uuid(77) })))],
    ['a date nobody can read', noticesPage([notice(41, { deliveredAt: 'soon' })])],
    ['no notices', { nextCursor: null }],
  ])('%s is a failed page (C7-F08)', async (_name, answer) => {
    const { flow, ids, list } = await paged({ [noticesAfter(40)]: answer });
    await flow.notices.more();
    expect(ids()).toEqual(numbers(1, 40));
    expect(list().error).not.toBeNull();
  });

  it('two quick presses on Show more ask once; a notice told twice is shown once, also at one instant', async () => {
    const same = { deliveredAt: minutesAgo(21) };
    const { api, flow, ids } = await started({
      [NOTICES]: noticesPage([notice(1), notice(2, same)], true),
      [noticesAfter(2)]: noticesPage([notice(2, same), notice(3, same), notice(4, same)]),
    });
    await Promise.all([flow.notices.more(), flow.notices.more()]);
    expect(api.sent.filter((path) => path === noticesAfter(2))).toHaveLength(1);
    expect(ids()).toEqual([1, 2, 3, 4]);
  });

  it('a page asked for in an earlier visit is dropped, and the next visit keeps the list', async () => {
    const { api, flow, ids, list } = await paged();
    const release = api.hold(noticesAfter(40));
    const late = flow.notices.more();
    flow.selectTab('profile');
    release();
    await late;
    expect(ids()).toEqual(numbers(1, 40));
    expect(list().loading).toBe(false);
    flow.openNotices('profile');
    expect(ids()).toEqual(numbers(1, 40));
    await flush();
    expect(list()).toMatchObject({ loading: false, error: null });
  });

  it('a session that ended clears the list, and no late answer brings it back', async () => {
    const { api, flow, list } = await paged({
      [noticesAfter(40)]: { fail: { code: 'unauthenticated', status: 401 } },
    });
    await flow.notices.more();
    expect(list()).toMatchObject({ items: [], loaded: false, error: { code: 'unauthenticated' } });
    await flow.notices.retry();
    const release = api.hold(NOTICES);
    const late = flow.notices.refresh();
    flow.dispose();
    release();
    await late;
    expect(list().items).toEqual([]);
  });

  it('a second account starts with nothing of the first', async () => {
    const mine = await paged();
    const theirs = createCustomerFlow({ call: mine.api.call });
    expect(theirs.notices.getState().items).toEqual([]);
  });
});

describe('what a notice opens (C7-D01)', () => {
  it.each([
    ['reward_ready', notice(1), `/v1/me/rewards/${A}`, 'reward'],
    ['reward_resumed', notice(1, { kind: 'reward_resumed' }), `/v1/me/rewards/${A}`, 'reward'],
    ['pickup_available', notice(1, { kind: 'pickup_available' }), `/v1/me/rewards/${A}`, 'reward'],
    ['reward_paused', notice(1, { kind: 'reward_paused' }), `/v1/me/rewards/${A}`, 'reward'],
    ['review_resolved', notice(1, { kind: 'review_resolved' }), `/v1/me/rewards/${A}`, 'reward'],
    ['handover_reported', notice(1, { kind: 'handover_reported' }), `/v1/me/rewards/${A}`, 'reward'],
    ['return_recorded', RETURN, purchasePath(1), 'change'],
    ['complaint_response', reportNotice(1, 30), reportPath, 'complaint'],
    ['complaint_escalated', reportNotice(1, 30, { kind: 'complaint_escalated' }), reportPath, 'complaint'],
    ['complaint_rejected', reportNotice(1, 30, { kind: 'complaint_rejected' }), reportPath, 'complaint'],
    ['deletion_received', deletionNotice(1), DELETION, 'receipt'],
  ])(
    '%s: its own record, with one read and nothing sent; Back finds the list as left',
    async (_k, raw, path, to) => {
      const { api, flow, list, at, back, first } = await started({ [NOTICES]: noticesPage([raw]) });
      const before = list();
      api.sent.length = 0;
      await flow.openNotice(first());
      expect(at()).toBe(to);
      expect(api.sent).toEqual([path]);
      expect(await back()).toBe('home/notices');
      expect(list()).toEqual(before);
      expect(api.sent).toEqual([path]);
      expect(await back()).toBe('home');
    },
  );

  it.each([
    ['a change from an older API', older(RETURN)],
    ['a kind of the future', notice(1, { kind: 'gift_card' })],
    ['a reward that is not named', notice(1, { rewardId: null })],
    ['a report that is not named', reportNotice(1, 30, { complaintId: null })],
  ])('%s opens nothing', async (_name, raw) => {
    const { api, flow, at, first } = await started({ [NOTICES]: noticesPage([raw]) });
    api.sent.length = 0;
    await flow.openNotice(first());
    expect(at()).toBe('home/notices');
    expect(api.sent).toEqual([]);
  });

  it('quick taps open one page, and only the first', async () => {
    const { api, flow, at, back, list } = await started();
    const [change, prize] = list().items;
    if (!change || !prize) throw new Error('two notices');
    api.sent.length = 0;
    await Promise.all([flow.openNotice(change), flow.openNotice(change), flow.openNotice(prize)]);
    expect(at()).toBe('change');
    expect(api.sent).toEqual([purchasePath(1)]);
    expect(await back()).toBe('home/notices');
  });

  it('from Profile too: Back leads to the notices, and then to Profile', async () => {
    const { flow, at, back, list } = await started();
    flow.selectTab('profile');
    flow.openNotices('profile');
    await flush();
    for (const item of list().items) {
      await flow.openNotice(item);
      // Also after a while in the background.
      await flow.refresh();
      expect(at()).not.toContain('notices');
      expect(await back()).toBe('profile/notices');
    }
    expect(await back()).toBe('profile');
  });
});

describe('a change of a purchase (C7-R08 to R10)', () => {
  it('found by when it was recorded, although its notice came days later; the history is not read', async () => {
    const late = { ...RETURN, deliveredAt: minutesAgo(-5000) };
    const { api, flow, at, first } = await started({ [NOTICES]: noticesPage([late]) });
    await flow.openNotice(first());
    const { pages, purchase: shown } = flow.history.getState();
    expect(pages).toEqual([{ kind: 'change', changeId: uuid(20) }]);
    expect(shown?.status).toBe('ready');
    expect(at()).toBe('change');
    expect(api.sent.filter((path) => path.startsWith(HISTORY))).toEqual([purchasePath(1)]);
  });

  it.each([
    ['another time', { recordedAt: minutesAgo(-5.01) }],
    ['another kind', { kind: 'correction', fullReturn: null }],
    ['another extent', { fullReturn: true }],
    ['a change of another purchase', { id: uuid(21) }],
  ])('%s than the purchase tells is refused, and never another change', async (_name, over) => {
    const wrong = { ...RETURN, change: { ...(RETURN.change as object), ...over } };
    const { flow, first, back } = await started({ [NOTICES]: noticesPage([wrong]) });
    await flow.openNotice(first());
    expect(flow.history.getState().purchase).toMatchObject({ status: 'error' });
    expect(await back()).toBe('home/notices');
  });

  it('a return of an extent nobody knows opens as one', async () => {
    const unknown = { ...RETURN, change: { ...(RETURN.change as object), fullReturn: null } };
    const answer = structuredClone(RETURNED) as { changes: { fullReturn: boolean | null }[] };
    for (const entry of answer.changes) entry.fullReturn = null;
    const { flow, first } = await started({
      [NOTICES]: noticesPage([unknown]),
      [purchasePath(1)]: answer,
    });
    await flow.openNotice(first());
    expect(flow.history.getState().purchase).toMatchObject({
      status: 'ready',
      value: { changes: [{ fullReturn: null }] },
    });
  });

  it('change, purchase and each of its two rewards, and every step back (C7-J12)', async () => {
    const { api, flow, at, back, first, list } = await started();
    const before = list();
    await flow.openNotice(first());
    flow.history.openPurchase();
    expect(at()).toBe('purchase');
    expect(await back()).toBe('change');
    for (const id of [A, B]) {
      await flow.openChangedReward(id);
      expect(flow.getState()).toMatchObject({ reward: { status: 'ready', value: { id } } });
      expect(await back()).toBe('change');
    }
    expect(await back()).toBe('home/notices');
    expect(list()).toEqual(before);
    expect(flow.history.getState()).toMatchObject({ pages: [], open: null, purchase: null, alone: false });
    expect(api.sent).not.toContain(HISTORY);
  });

  it('Your history from the change reads the list, and Back returns to the notices', async () => {
    const { api, flow, at, back, first } = await started();
    await flow.openNotice(first());
    flow.history.showList();
    await flush();
    expect(at()).toBe('history');
    expect(api.sent.at(-1)).toBe(HISTORY);
    expect(flow.history.getState()).toMatchObject({ alone: false, list: { loaded: true } });
    expect(await back()).toBe('home/notices');
  });

  it('a purchase that is gone or cannot be read says so; its late answer opens nothing after Back', async () => {
    const { api, flow, at, back, first } = await started({ [purchasePath(1)]: NETWORK });
    await flow.openNotice(first());
    expect(flow.history.getState().purchase).toMatchObject({ status: 'error', error: { code: 'network' } });
    api.answers[purchasePath(1)] = { fail: { code: 'purchase_not_found', status: 404 } };
    await flow.history.retry();
    expect(flow.history.getState().purchase).toMatchObject({ error: { code: 'purchase_not_found' } });
    expect(await back()).toBe('home/notices');
    api.answers[purchasePath(1)] = RETURNED;
    const release = api.hold(purchasePath(1));
    const late = flow.openNotice(first());
    expect(await back()).toBe('home/notices');
    await flow.openNotice(record(reportNotice(2, 30)));
    release();
    await late;
    expect(at()).toBe('complaint');
    expect(flow.history.getState()).toMatchObject({ pages: [], purchase: null });
  });
});

describe('a report and the deletion request', () => {
  it.each([
    ['another report', report({ id: uuid(31) })],
    ['nothing in it', {}],
  ])('a report answered with %s is a failed read (C7-F08)', async (_name, answer) => {
    const { flow, at, back } = await started({ [reportPath]: answer });
    await flow.openNotice(record(reportNotice(2, 30)));
    expect(flow.getState()).toMatchObject({ complaint: { status: 'error' } });
    expect(at()).toBe('complaint');
    expect(await back()).toBe('home/notices');
  });

  it('the receipt is only read, and nothing can be requested from it', async () => {
    const { api, flow } = await started({ [DELETION]: plain() });
    await flow.openNotice(record(deletionNotice(3)));
    expect(flow.getState()).toMatchObject({ screen: { kind: 'receipt' }, deletion: { status: 'ready' } });
    await flow.requestDeletion();
    expect(api.sent.filter((path) => path.startsWith('POST'))).toEqual([]);
    api.sent.length = 0;
    await flow.checkDeletion();
    expect(api.sent).toEqual([DELETION]);
  });

  it('back in front, the receipt is read again, and then the notices', async () => {
    const { api, flow, back } = await started();
    await flow.openNotice(record(deletionNotice(3)));
    api.sent.length = 0;
    await flow.refresh();
    expect(api.sent).toEqual([DELETION]);
    expect(await back()).toBe('home/notices');
    expect(api.sent).toEqual([DELETION, NOTICES]);
  });
});
