import { describe, expect, it } from 'vitest';
import { createCustomerFlow } from '../src/customer-flow';
import { CURRENT, NOW, PAST, card, cardsApi, detail, earned, wallet } from './support/cards';

/**
 * Pages of the wallet, the past programs and the shops (owner decision 66B, C1-05): a cursor the API would
 * refuse is never kept, and one it does refuse is never sent again.
 */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const cards = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => card(uuid(from + i)));
const REFUSED = { fail: { code: 'invalid_request', status: 400 } };
const SHOPS = '/v1/me/programs/coffee/shops';

const LISTS = [
  { name: 'wallet', path: CURRENT, list: 'wallet-current', other: 'wallet-past' },
  { name: 'past', path: PAST, list: 'wallet-past', other: 'wallet-current' },
] as const;
const next = (path: string, cursor: string) => `${path}${path.includes('?') ? '&' : '?'}cursor=${cursor}`;

const BAD = (list: string, other: string): [string, string][] => [
  ['no separator', `${list}X`],
  ['no separator, a real ID', `${list}${uuid(2)}`],
  ['no place', `${list}.`],
  ['no UUID', `${list}.bad`],
  ['a UUID in capitals', `${list}.00000000-0000-4000-8000-0000000000AB`],
  ['more than a UUID', `${list}.${uuid(2)}0`],
  ['another list', `notices.${uuid(2)}`],
  ['the other view', `${other}.${uuid(2)}`],
  ['the shops', `program-shops.${uuid(2)}`],
  ['only a UUID', uuid(2)],
];

describe.each(LISTS)('pages of $name', ({ name, path, list, other }) => {
  const own = (n: number) => `${list}.${uuid(n)}`;
  /** A past page holds ended programs, as the API sends them. */
  const page = (from: number, to: number, cursor: string | null = null) =>
    wallet(
      cards(from, to).map((item) => (name === 'past' ? { ...item, status: 'ended' as const } : item)),
      [],
      cursor,
    );
  async function opened(answers: Parameters<typeof cardsApi>[0]) {
    const api = cardsApi({ [CURRENT]: wallet([]), [PAST]: wallet([]), ...answers });
    const flow = createCustomerFlow({ call: api.call });
    await flow.start();
    if (name === 'past') await flow.openPast();
    api.sent.length = 0;
    const more = () => (name === 'past' ? flow.morePast() : flow.moreWallet());
    const shown = () => flow.getState()[name].items.map(({ id }) => id);
    return { api, flow, more, shown, paged: () => flow.getState()[name] };
  }
  const ids = (from: number, to: number) => cards(from, to).map(({ id }) => id);

  it.each(BAD(list, other))('first page, %s: refused, and Try again reads it again', async (_, cursor) => {
    const { api, flow, shown, paged } = await opened({ [path]: page(1, 2, cursor) });
    expect(paged()).toMatchObject({ loaded: false, error: {}, items: [], nextCursor: null });
    api.answers[path] = page(1, 2, own(2));
    await flow.retryList(name);
    expect(shown()).toEqual(ids(1, 2));
    expect(paged()).toMatchObject({ error: null, nextCursor: own(2) });
    expect(api.sent).toEqual([path]);
  });

  it.each([...BAD(list, other), ['the same again', own(2)]] as [string, string][])(
    'next page, %s: refused; Try again repeats that page from the last valid place',
    async (_, cursor) => {
      const at = next(path, own(2));
      const { api, flow, more, shown, paged } = await opened({
        [path]: page(1, 2, own(2)),
        [at]: page(3, 4, cursor),
      });
      await more();
      expect(paged()).toMatchObject({ loaded: true, loading: false, error: {}, nextCursor: own(2) });
      expect(shown()).toEqual(ids(1, 2));
      api.answers[at] = page(3, 4);
      await flow.retryList(name);
      expect(shown()).toEqual(ids(1, 4));
      expect(paged()).toMatchObject({ error: null, nextCursor: null });
      expect(api.sent).toEqual([at, at]);
    },
  );

  it('a page that brings nothing new and promises more is refused: no circle', async () => {
    const { more, shown, paged } = await opened({
      [path]: page(1, 2, own(2)),
      [next(path, own(2))]: page(3, 4, own(4)),
      [next(path, own(4))]: page(1, 2, own(1)),
    });
    await more();
    await more();
    expect(paged()).toMatchObject({ error: {}, nextCursor: own(4) });
    expect(shown()).toEqual(ids(1, 4));
  });

  it('three pages to the end, each program once', async () => {
    const { api, more, shown, paged } = await opened({
      [path]: page(1, 20, own(20)),
      [next(path, own(20))]: page(21, 40, own(40)),
      [next(path, own(40))]: page(41, 43),
    });
    await more();
    await more();
    expect(shown()).toEqual(ids(1, 43));
    expect(paged().nextCursor).toBeNull();
    await more();
    expect(api.sent).toHaveLength(2);
  });

  it('a lost answer is asked for again from the same place, as often as needed', async () => {
    const at = next(path, own(2));
    const { api, flow, more, shown } = await opened({
      [path]: page(1, 2, own(2)),
      [at]: { fail: { code: 'network' } },
    });
    await more();
    await flow.retryList(name);
    api.answers[at] = page(3, 3);
    await flow.retryList(name);
    expect(shown()).toEqual(ids(1, 3));
    expect(api.sent).toEqual([at, at, at]);
  });

  it('a place the API refuses is not sent again: Try again reads the list from its start', async () => {
    const at = next(path, own(2));
    const { api, flow, more, shown, paged } = await opened({ [path]: page(1, 2, own(2)), [at]: REFUSED });
    await more();
    expect(shown()).toEqual(ids(1, 2));
    expect(paged()).toMatchObject({ stale: true, nextCursor: null, error: { code: 'invalid_request' } });
    await more();
    api.answers[path] = page(1, 3);
    await flow.retryList(name);
    expect(shown()).toEqual(ids(1, 3));
    expect(paged()).toMatchObject({ stale: false, error: null });
    expect(api.sent).toEqual([at, path]);
  });

  it('an answer from before the views is continued on the route that issued it', async () => {
    const before = `wallet.${uuid(2)}`;
    const { api, more, shown, paged } = await opened({
      [path]: page(1, 2, before),
      [`/v1/me/wallet?cursor=${before}`]: page(3, 4, `wallet.${uuid(4)}`),
      [`/v1/me/wallet?cursor=wallet.${uuid(4)}`]: page(5, 5),
    });
    await more();
    await more();
    expect(shown()).toEqual(ids(1, 5));
    expect(paged()).toMatchObject({ error: null, nextCursor: null });
    // Never with the view, which refuses that cursor.
    expect(api.sent).toEqual([`/v1/me/wallet?cursor=${before}`, `/v1/me/wallet?cursor=wallet.${uuid(4)}`]);
  });
});

it('without views the two halves come together: each program goes where it belongs', async () => {
  const taken = card(uuid(2), { balance: 10, completed: true });
  const api = cardsApi({
    [CURRENT]: wallet(
      [card(uuid(1)), taken, card(uuid(3), { status: 'ended' })],
      [earned(uuid(2), { state: 'collected', collectedAt: NOW })],
      `wallet.${uuid(3)}`,
    ),
    [`/v1/me/wallet?cursor=wallet.${uuid(3)}`]: wallet([card(uuid(4)), card(uuid(5), { status: 'ended' })]),
  });
  const flow = createCustomerFlow({ call: api.call });
  await flow.start();
  await flow.moreWallet();
  expect(flow.getState().wallet.items.map(({ id }) => id)).toEqual([uuid(1), uuid(4)]);
  expect(flow.getState().wallet.rewards).toEqual([]);
});

describe('pages of the shops', () => {
  const shop = (n: number) => ({ id: uuid(n), name: `Shop ${n}` });
  const at = next(SHOPS, `program-shops.${uuid(2)}`);
  const first = detail(card('coffee'), {
    shopCount: 3,
    shops: [shop(1), shop(2)],
    nextCursor: `program-shops.${uuid(2)}`,
  });
  async function opened(answers: Parameters<typeof cardsApi>[0]) {
    const api = cardsApi({
      [CURRENT]: wallet([card('coffee')]),
      '/v1/me/programs/coffee': first,
      ...answers,
    });
    const flow = createCustomerFlow({ call: api.call });
    await flow.start();
    await flow.openProgram('coffee');
    flow.openShops();
    api.sent.length = 0;
    return { api, flow, shops: () => flow.getState().shops };
  }

  const OTHERS = BAD('program-shops', 'wallet-current').filter(([what]) => what !== 'the shops');
  it.each(OTHERS)('with the program, %s: refused', async (_, cursor) => {
    const { flow } = await opened({ '/v1/me/programs/coffee': { ...first, nextCursor: cursor } });
    expect(flow.getState().program).toEqual({ status: 'error', error: {} });
  });

  it.each([
    ['no separator', 'program-shopsX'],
    ['the wallet', `wallet-current.${uuid(3)}`],
    ['the wallet before the views', `wallet.${uuid(3)}`],
    ['the same again', `program-shops.${uuid(2)}`],
  ])('next page, %s: refused, and Try again repeats it', async (_, cursor) => {
    const { api, flow, shops } = await opened({ [at]: { shops: [shop(3)], nextCursor: cursor } });
    await flow.moreShops();
    expect(shops()).toMatchObject({ error: {}, nextCursor: `program-shops.${uuid(2)}`, items: [{}, {}] });
    api.answers[at] = { shops: [shop(3)], nextCursor: null };
    await flow.moreShops();
    expect(shops().items).toEqual([shop(1), shop(2), shop(3)]);
    expect(api.sent).toEqual([at, at]);
  });

  it('a page that brings nothing new and promises more is refused', async () => {
    const { flow, shops } = await opened({
      [at]: { shops: [shop(1)], nextCursor: `program-shops.${uuid(1)}` },
    });
    await flow.moreShops();
    expect(shops()).toMatchObject({ error: {}, items: [{}, {}] });
  });

  it('a place the API refuses is not sent again: Try again reads the program and its first shops', async () => {
    const { api, flow, shops } = await opened({ [at]: REFUSED });
    await flow.moreShops();
    expect(shops()).toMatchObject({ error: { code: 'invalid_request' }, nextCursor: null, items: [{}, {}] });
    api.answers['/v1/me/programs/coffee'] = { fail: { code: 'network' } };
    await flow.moreShops();
    // Still there, still with a way out.
    expect(shops()).toMatchObject({ loading: false, error: { code: 'network' }, items: [{}, {}] });
    api.answers['/v1/me/programs/coffee'] = first;
    const release = api.hold('/v1/me/programs/coffee');
    const again = flow.moreShops();
    expect(shops()).toMatchObject({ loading: true, error: null });
    release();
    await again;
    expect(shops()).toMatchObject({ error: null, nextCursor: `program-shops.${uuid(2)}`, items: [{}, {}] });
    api.answers[at] = { shops: [shop(3)], nextCursor: null };
    await flow.moreShops();
    expect(shops().items).toHaveLength(3);
    expect(flow.getState().screen.kind).toBe('shops');
    expect(api.sent).toEqual([at, '/v1/me/programs/coffee', '/v1/me/programs/coffee', at]);
    await flush();
  });
});
