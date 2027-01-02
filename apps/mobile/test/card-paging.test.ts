import { describe, expect, it } from 'vitest';
import { createCustomerFlow } from '../src/customer-flow';
import { CURRENT, NOW, PAST, card, cardsApi, detail, earned, wallet, openWallet } from './support/cards';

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
    await openWallet(flow);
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
  await openWallet(flow);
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
    await openWallet(flow);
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

/**
 * Pages that go in a circle (owner decision 66C, C1-07). Progress is what the pages brought, shown or not:
 * an API without views sends current and past programs together, and each list shows its own.
 */
describe.each(LISTS)('pages in a circle, $name', ({ name, path, list }) => {
  const WHOLE = 'wallet';
  const place = (n: number, of: string = list) => `${of}.${uuid(n)}`;
  const at = (n: number, of: string = list) =>
    of === WHOLE ? `/v1/me/wallet?cursor=${place(n, of)}` : next(path, place(n, of));
  /** A program of the list shown, and one of the other list. */
  const own = (n: number) => card(uuid(n), { status: name === 'past' ? 'ended' : 'active' });
  const filtered = (n: number) => card(uuid(n), { status: name === 'past' ? 'active' : 'ended' });
  const page = (items: ReturnType<typeof card>[], to: number | null, of: string = list) =>
    wallet(items, [], to === null ? null : place(to, of));

  async function opened(answers: Parameters<typeof cardsApi>[0]) {
    const api = cardsApi({ [CURRENT]: wallet([]), [PAST]: wallet([]), ...answers });
    const flow = createCustomerFlow({ call: api.call });
    await openWallet(flow);
    if (name === 'past') await flow.openPast();
    api.sent.length = 0;
    const more = () => (name === 'past' ? flow.morePast() : flow.moreWallet());
    const shown = () => flow.getState()[name].items.map(({ id }) => id);
    return { api, flow, more, shown, paged: () => flow.getState()[name] };
  }
  const ids = (...numbers: number[]) => numbers.map(uuid);

  it.each([
    ['A, A', [2]],
    ['A, B, A', [3, 2]],
    ['A, B, C, A', [3, 4, 2]],
    ['A, B, C, B', [3, 4, 3]],
  ])('%s, each page with a new card: refused where it closes', async (_, places) => {
    // Page n+1 is asked for from the place page n named.
    const from = [2, ...places.slice(0, -1)];
    const answers = Object.fromEntries(from.map((n, i) => [at(n), page([own(10 + i)], places[i] as number)]));
    const { api, more, shown, paged } = await opened({ [path]: page([own(1), own(2)], 2), ...answers });
    for (const _place of places) await more();
    expect(paged()).toMatchObject({ error: {}, stale: false, nextCursor: place(from.at(-1) as number) });
    expect(shown()).toEqual(ids(1, 2, ...from.slice(0, -1).map((_n, i) => 10 + i)));
    expect(api.sent).toEqual(from.map((n) => at(n)));
  });

  const circle = {
    [path]: page([own(1), filtered(2)], 2, WHOLE),
    [at(2, WHOLE)]: page([filtered(3)], 3, WHOLE),
    [at(3, WHOLE)]: page([filtered(2)], 2, WHOLE),
  };

  it('without views, through cards this list does not show: it ends, and starts over', async () => {
    const { api, flow, more, shown, paged } = await opened(circle);
    await more();
    expect(paged()).toMatchObject({ error: null, nextCursor: place(3, WHOLE) });
    await more();
    // Once more from the last valid place, in case only that answer was wrong.
    expect(paged()).toMatchObject({ error: {}, stale: false, nextCursor: place(3, WHOLE) });
    await flow.retryList(name);
    // The same again: that place is given up. The cards stay, marked; nothing goes round.
    expect(paged()).toMatchObject({ error: {}, stale: true, nextCursor: null });
    expect(shown()).toEqual(ids(1));
    await more();
    expect(api.sent).toEqual([at(2, WHOLE), at(3, WHOLE), at(3, WHOLE)]);
    // From the first page, with nothing remembered of the circle.
    api.answers[at(3, WHOLE)] = page([own(4)], null, WHOLE);
    await flow.retryList(name);
    expect(paged()).toMatchObject({ error: null, stale: false, nextCursor: place(2, WHOLE) });
    await more();
    await more();
    expect(shown()).toEqual(ids(1, 4));
    expect(paged()).toMatchObject({ error: null, nextCursor: null });
  });

  it('a circle that was one wrong answer: Try again goes on from there', async () => {
    const { api, flow, more, shown, paged } = await opened(circle);
    await more();
    await more();
    api.answers[at(3, WHOLE)] = page([filtered(4)], 4, WHOLE);
    api.answers[at(4, WHOLE)] = page([own(5)], null, WHOLE);
    await flow.retryList(name);
    await more();
    expect(shown()).toEqual(ids(1, 5));
    expect(paged()).toMatchObject({ error: null, stale: false, nextCursor: null });
  });

  it('cards it does not show, sent again under another place, are no progress', async () => {
    const { more, paged } = await opened({ ...circle, [at(3, WHOLE)]: page([filtered(2)], 9, WHOLE) });
    await more();
    await more();
    expect(paged()).toMatchObject({ error: {}, nextCursor: place(3, WHOLE) });
  });

  it('several pages with nothing to show are followed to the end', async () => {
    const { api, more, shown, paged } = await opened({
      [path]: page([filtered(1)], 1, WHOLE),
      ...Object.fromEntries([1, 2, 3, 4].map((n) => [at(n, WHOLE), page([filtered(n + 1)], n + 1, WHOLE)])),
      [at(5, WHOLE)]: page([own(6), filtered(5)], null, WHOLE),
    });
    for (let n = 1; n <= 5; n += 1) {
      expect(paged()).toMatchObject({ error: null, nextCursor: place(n, WHOLE), items: [] });
      await more();
    }
    expect(shown()).toEqual(ids(6));
    expect(paged()).toMatchObject({ error: null, nextCursor: null });
    await more();
    expect(api.sent).toHaveLength(5);
  });

  it('a lost answer is no step: the same page is asked for as often as needed', async () => {
    const lost = { fail: { code: 'network' } };
    const { api, flow, more, shown, paged } = await opened({ ...circle, [at(3, WHOLE)]: lost });
    await more();
    await more();
    for (let time = 0; time < 3; time += 1) await flow.retryList(name);
    expect(paged()).toMatchObject({ error: { code: 'network' }, stale: false });
    api.answers[at(3, WHOLE)] = page([own(4)], null, WHOLE);
    await flow.retryList(name);
    expect(shown()).toEqual(ids(1, 4));
    expect(api.sent.slice(1)).toEqual(Array(5).fill(at(3, WHOLE)));
  });

  it('a list read again starts over; a read that fails keeps the cards and their history', async () => {
    const { api, flow, more, shown, paged } = await opened({
      [path]: page([own(1), own(2)], 2),
      [at(2)]: page([own(3)], 3),
      [at(3)]: page([own(4)], 2),
    });
    await more();
    const first = api.answers[path];
    api.answers[path] = { fail: { code: 'network' } };
    await flow.refresh();
    expect(paged()).toMatchObject({ stale: true, nextCursor: place(3) });
    expect(shown()).toEqual(ids(1, 2, 3));
    // Still the pages read before: leading back to one of them is still a circle.
    await more();
    expect(paged()).toMatchObject({ error: {}, nextCursor: place(3) });
    api.answers[path] = first;
    await flow.retryList(name);
    // The same pages again are no circle now.
    await more();
    expect(paged()).toMatchObject({ error: null, stale: false, nextCursor: place(3) });
    expect(shown()).toEqual(ids(1, 2, 3));
  });

  it('an answer that comes too late leaves no trace', async () => {
    const { api, flow, more, shown, paged } = await opened({
      [path]: page([own(1), own(2)], 2),
      [at(2)]: page([own(3)], 3),
    });
    const release = api.hold(at(2));
    const late = more();
    await flow.refresh();
    release();
    await late;
    expect(shown()).toEqual(ids(1, 2));
    // The page the late answer brought is new to the list read since.
    await more();
    expect(shown()).toEqual(ids(1, 2, 3));
    expect(paged()).toMatchObject({ error: null, nextCursor: place(3) });
  });
});

it('the wallet and the past programs are followed separately, and so is each customer', async () => {
  const shared = (n: number) => `wallet.${uuid(n)}`;
  const both = wallet([card(uuid(1)), card(uuid(2), { status: 'ended' })], [], shared(2));
  const answers = {
    [CURRENT]: both,
    [PAST]: both,
    [`/v1/me/wallet?cursor=${shared(2)}`]: wallet([card(uuid(3), { status: 'ended' })], [], shared(3)),
  };
  const customer = async () => {
    const flow = createCustomerFlow({ call: cardsApi(answers).call });
    await openWallet(flow);
    await flow.moreWallet();
    await flow.openPast();
    await flow.morePast();
    const { wallet: current, past } = flow.getState();
    expect(current).toMatchObject({ error: null, nextCursor: shared(3) });
    expect(past).toMatchObject({ error: null, nextCursor: shared(3) });
    expect(past.items.map(({ id }) => id)).toEqual([uuid(2), uuid(3)]);
    return flow;
  };
  // Signing out and in again, or another customer: the same places are new.
  (await customer()).dispose();
  await customer();
});

it('shops in a circle: refused where it closes, then read again with the program', async () => {
  const shop = (n: number) => ({ id: uuid(n), name: `Shop ${n}` });
  const place = (n: number) => `program-shops.${uuid(n)}`;
  const program = '/v1/me/programs/coffee';
  const from = (n: number) => next(SHOPS, place(n));
  const api = cardsApi({
    [CURRENT]: wallet([card('coffee')]),
    [program]: detail(card('coffee'), { shopCount: 9, shops: [shop(1)], nextCursor: place(1) }),
    [from(1)]: { shops: [shop(2)], nextCursor: place(2) },
    [from(2)]: { shops: [shop(3)], nextCursor: place(1) },
  });
  const flow = createCustomerFlow({ call: api.call });
  await openWallet(flow);
  await flow.openProgram('coffee');
  flow.openShops();
  api.sent.length = 0;
  for (let time = 0; time < 2; time += 1) await flow.moreShops();
  expect(flow.getState().shops).toMatchObject({ error: {}, nextCursor: place(2), items: [{}, {}] });
  await flow.moreShops();
  expect(flow.getState().shops).toMatchObject({ error: {}, stale: true, nextCursor: null, items: [{}, {}] });
  await flow.moreShops();
  expect(flow.getState().shops).toMatchObject({ error: null, nextCursor: place(1), items: [shop(1)] });
  await flow.moreShops();
  expect(flow.getState().shops).toMatchObject({ error: null, nextCursor: place(2) });
  expect(api.sent).toEqual([from(1), from(2), from(2), program, from(1)]);
});
