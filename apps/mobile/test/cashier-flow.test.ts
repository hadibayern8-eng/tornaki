import { describe, expect, it } from 'vitest';
import { createCashierFlow, type Call } from '../src/cashier-flow';
import type { Tile, TilesResponse } from '../src/cashier-tiles';
import { customerUi } from '../src/customer-ui';
import { describeError } from '../src/error-info';
import { tileLines } from '../src/till/text';

/**
 * The cashier panel's state (decision 30): a language switch re-renders it without reading the
 * assignments again, reopening the shop or starting another shift; shop changes and retries still
 * go to the server; answers that arrive late never replace newer state.
 */
const SHOP_1 = { id: 's1', name: 'Cedar Cup · Shop 1' };
const SHOP_2 = { id: 's2', name: 'Cedar Cup · Shop 2' };
const retailer = { id: 'r1', name: 'Retailer A' };
const tile: Tile = {
  programId: 'p1',
  version: 1,
  name: 'Cedar coffee card',
  emblem: 'cup',
  earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1 },
  reward: { kind: 'item', description: 'Free coffee' },
  sharing: 'sharing',
  endsAt: '2027-03-31T20:00:00.000Z',
  timeZone: 'Asia/Beirut',
  status: 'available',
};

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

class FakeApi {
  requests: string[] = [];
  shops = [SHOP_1, SHOP_2];
  failing = new Set<string>();
  /** The next response with this key is lost after the server applied the request. */
  losing = new Set<string>();
  /** The next request with this key is answered with this error body. */
  refusing = new Map<string, { code: string }>();
  /** Each shift request's shop and operation key, in the order sent. */
  shifts: { shopId: string; key: string | undefined }[] = [];
  /** Operation keys the server applied (it applies each one once, as the API does). */
  applied = new Set<string>();
  held = new Map<string, Promise<void>>();

  hold(key: string) {
    const gate = deferred();
    this.held.set(key, gate.promise);
    return gate.release;
  }

  count(key: string) {
    return this.requests.filter((request) => request === key).length;
  }

  call: Call = async <T>(method: string, path: string, headers?: Record<string, string>) => {
    const key = `${method} ${path}`;
    this.requests.push(key);
    const shiftShop = /^POST \/v1\/shops\/(\w+)\/shift$/.exec(key)?.[1];
    if (shiftShop) this.shifts.push({ shopId: shiftShop, key: headers?.['idempotency-key'] });
    const gate = this.held.get(key);
    if (gate) {
      this.held.delete(key);
      await gate;
    }
    await Promise.resolve();
    if (this.failing.has(key)) throw { code: 'network' };
    const refusal = this.refusing.get(key);
    if (refusal) {
      this.refusing.delete(key);
      throw refusal;
    }
    if (key === 'GET /v1/me/assignments') {
      return { assignments: this.shops.map((shop) => ({ role: 'cashier', retailer, shop })) } as T;
    }
    if (shiftShop) {
      this.applied.add(headers?.['idempotency-key'] ?? '');
      if (this.losing.delete(key)) throw { code: 'network' };
      return {} as T;
    }
    const tiles = /^GET \/v1\/shops\/(\w+)\/program-tiles$/.exec(key);
    if (tiles) {
      const shop = this.shops.find((candidate) => candidate.id === tiles[1]);
      if (!shop) throw { code: 'forbidden' };
      return {
        shop,
        operationalStatus: 'active',
        tiles: shop.id === 's1' ? [tile] : [],
      } satisfies TilesResponse as T;
    }
    throw { code: 'not_found' };
  };
}

/** What CashierTiles shows for the state in one language. */
function shown(state: ReturnType<ReturnType<typeof createCashierFlow>['getState']>, locale: 'en' | 'ar') {
  if (state.kind === 'error') return [describeError(locale, state.error)];
  if (state.kind === 'tiles')
    return state.data.tiles.map((entry) => `${entry.name}: ${tileLines(entry, customerUi(locale)).rule}`);
  return [];
}

describe('cashier flow: language switching keeps the panel', () => {
  it('keeps the chosen shop and its tiles; no assignment read, shift start or tile read repeats', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    await flow.start();
    expect(flow.getState()).toMatchObject({ kind: 'choose' });
    await flow.openShop('s1', true);
    const before = flow.getState();
    const sent = [...api.requests];

    for (const locale of ['ar', 'en'] as const) shown(flow.getState(), locale);

    expect(flow.getState()).toBe(before);
    expect(api.requests).toEqual(sent);
    expect(api.requests).toEqual([
      'GET /v1/me/assignments',
      'POST /v1/shops/s1/shift',
      'GET /v1/shops/s1/program-tiles',
    ]);
    expect(before).toMatchObject({ kind: 'tiles', canChange: true, data: { shop: SHOP_1 } });
  });

  it('keeps the shop choice, the empty shop and the no-shop state', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    await flow.start();
    const choose = flow.getState();
    shown(choose, 'ar');
    expect(flow.getState()).toBe(choose);

    await flow.openShop('s2', true);
    expect(flow.getState()).toMatchObject({ kind: 'tiles', data: { tiles: [] } });

    const none = new FakeApi();
    none.shops = [];
    const empty = createCashierFlow(none.call);
    await empty.start();
    expect(empty.getState()).toEqual({ kind: 'no-shops' });
    expect(none.requests).toEqual(['GET /v1/me/assignments']);
  });

  it('opens the only shop directly, without a choice', async () => {
    const api = new FakeApi();
    api.shops = [SHOP_1];
    const flow = createCashierFlow(api.call);
    await flow.start();
    expect(flow.getState()).toMatchObject({ kind: 'tiles', canChange: false });
    expect(api.count('POST /v1/shops/s1/shift')).toBe(1);
  });
});

describe('cashier flow: shop changes, errors and retries', () => {
  it('"Change shop" reads the assignments again and opens the new shop on the server', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    await flow.start();
    await flow.openShop('s1', true);
    await flow.start();
    await flow.openShop('s2', true);
    expect(api.count('GET /v1/me/assignments')).toBe(2);
    expect(api.count('POST /v1/shops/s2/shift')).toBe(1);
    expect(flow.getState()).toMatchObject({ kind: 'tiles', data: { shop: SHOP_2 } });
  });

  it('keeps an error as its code, in either language, and retries the same shop', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    await flow.start();
    api.failing.add('GET /v1/shops/s1/program-tiles');
    await flow.openShop('s1', true);
    const failed = flow.getState();
    // The shift start was confirmed, so only the tiles are retried (ST-04).
    expect(failed).toEqual({
      kind: 'error',
      error: { code: 'network' },
      retry: { kind: 'tiles', shopId: 's1', canChange: true, canReconcile: false, role: null },
    });
    expect(shown(failed, 'en')).toEqual(['We cannot reach Tornaki. Check your connection and try again.']);
    expect(shown(failed, 'ar')).toEqual(['تعذّر الاتصال بـ Tornaki. تحقّق من اتصالك وحاول مجددًا.']);
    expect(flow.getState()).toBe(failed);

    api.failing.clear();
    await flow.retry();
    expect(api.count('POST /v1/shops/s1/shift')).toBe(1);
    expect(api.count('GET /v1/shops/s1/program-tiles')).toBe(2);
    expect(flow.getState()).toMatchObject({ kind: 'tiles', canChange: true, data: { shop: SHOP_1 } });
  });

  it('retries the start when the assignments could not be read', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    api.failing.add('GET /v1/me/assignments');
    await flow.start();
    expect(flow.getState()).toMatchObject({ kind: 'error', retry: { kind: 'start' } });
    api.failing.clear();
    await flow.retry();
    expect(flow.getState()).toMatchObject({ kind: 'choose' });
    expect(api.count('GET /v1/me/assignments')).toBe(2);
  });

  it('renders an unknown error code with the generic message', () => {
    expect(describeError('en', { code: 'brand_new' })).toBe('Something went wrong. Try again.');
  });
});

describe('cashier flow: late answers', () => {
  it('an older start cannot replace a newer one', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    const releaseFirst = api.hold('GET /v1/me/assignments');
    const first = flow.start();
    api.shops = [SHOP_2];
    await flow.start(); // newer: one shop, opened directly
    releaseFirst();
    await first;
    expect(flow.getState()).toMatchObject({ kind: 'tiles', data: { shop: SHOP_2 } });
  });

  it('a stale shift answer after a newer selection is dropped; each selection has its own key', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    await flow.start();
    const release = api.hold('POST /v1/shops/s1/shift');
    const older = flow.openShop('s1', true);
    await flow.start();
    await flow.openShop('s2', true);
    release();
    await older;
    expect(flow.getState()).toMatchObject({ kind: 'tiles', data: { shop: SHOP_2 } });
    expect(api.count('GET /v1/shops/s1/program-tiles')).toBe(0);
    expect(new Set(api.shifts.map((shift) => shift.key)).size).toBe(2);
  });

  it('after the panel closes (sign-out), nothing more is read and no state changes', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    await flow.start();
    const release = api.hold('POST /v1/shops/s1/shift');
    const pending = flow.openShop('s1', true);
    flow.close();
    release();
    await pending;
    expect(flow.getState()).toEqual({ kind: 'loading' });
    expect(api.count('GET /v1/shops/s1/program-tiles')).toBe(0);
  });
});

describe('cashier flow: shift operation identity (ST-04, owner decision 37)', () => {
  const KEY_FORMAT = /^[A-Za-z0-9_-]{8,128}$/;

  it('sends one operation key per logical shift start, in the server format', async () => {
    const api = new FakeApi();
    api.shops = [SHOP_1];
    const flow = createCashierFlow(api.call);
    await flow.start();
    expect(api.shifts).toHaveLength(1);
    expect(api.shifts[0]?.key).toMatch(KEY_FORMAT);
  });

  it('retries an uncertain shift start with the same key, which the server applies once', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    await flow.start();
    api.losing.add('POST /v1/shops/s1/shift'); // applied by the server, answer lost
    await flow.openShop('s1', true);
    const failed = flow.getState();
    expect(failed).toMatchObject({
      kind: 'error',
      error: { code: 'network' },
      retry: { kind: 'open', shopId: 's1' },
    });
    api.failing.add('POST /v1/shops/s1/shift'); // the retry fails too: still unknown
    await flow.retry();
    expect(flow.getState()).toMatchObject({ kind: 'error', retry: { kind: 'open', shopId: 's1' } });
    api.failing.clear();
    await flow.retry();
    expect(flow.getState()).toMatchObject({ kind: 'tiles', data: { shop: SHOP_1 } });
    const keys = api.shifts.map((shift) => shift.key);
    expect(keys).toHaveLength(3);
    expect(keys[0]).toMatch(KEY_FORMAT);
    expect(new Set(keys).size).toBe(1);
    expect(api.applied.size).toBe(1);
  });

  it('a new deliberate selection gets a new key, also for the same shop', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    await flow.start();
    await flow.openShop('s1', true);
    await flow.start(); // Change shop
    await flow.openShop('s2', true);
    await flow.start();
    await flow.openShop('s1', true); // deliberately back to Shop 1
    expect(api.shifts.map((shift) => shift.shopId)).toEqual(['s1', 's2', 's1']);
    expect(new Set(api.shifts.map((shift) => shift.key)).size).toBe(3);
  });

  it('the automatic single-shop opening of each new start is a new operation', async () => {
    const api = new FakeApi();
    api.shops = [SHOP_1];
    const first = createCashierFlow(api.call);
    await first.start();
    const second = createCashierFlow(api.call); // a new signed-in session mounts a new panel
    await second.start();
    expect(new Set(api.shifts.map((shift) => shift.key)).size).toBe(2);
  });

  it('a confirmed start whose tiles failed retries only the tiles, as often as needed', async () => {
    const api = new FakeApi();
    api.shops = [SHOP_1];
    const flow = createCashierFlow(api.call);
    api.failing.add('GET /v1/shops/s1/program-tiles');
    await flow.start();
    expect(flow.getState()).toEqual({
      kind: 'error',
      error: { code: 'network' },
      retry: { kind: 'tiles', shopId: 's1', canChange: false, canReconcile: false, role: null },
    });
    await flow.retry();
    api.failing.clear();
    await flow.retry();
    expect(flow.getState()).toMatchObject({ kind: 'tiles', canChange: false, data: { shop: SHOP_1 } });
    expect(api.count('POST /v1/shops/s1/shift')).toBe(1);
    expect(api.count('GET /v1/shops/s1/program-tiles')).toBe(3);
  });

  it('a superseded or reused operation is not retried with its key: the retry starts afresh', async () => {
    for (const code of ['shift_superseded', 'idempotency_key_reused']) {
      const api = new FakeApi();
      const flow = createCashierFlow(api.call);
      await flow.start();
      api.refusing.set('POST /v1/shops/s1/shift', { code });
      await flow.openShop('s1', true);
      expect(flow.getState()).toEqual({ kind: 'error', error: { code }, retry: { kind: 'start' } });
      await flow.retry();
      expect(flow.getState()).toMatchObject({ kind: 'choose' });
      expect(api.count('GET /v1/me/assignments')).toBe(2);
    }
  });

  it('a language switch on an error or the tiles creates no operation and sends nothing', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    await flow.start();
    api.losing.add('POST /v1/shops/s1/shift');
    await flow.openShop('s1', true);
    const failed = flow.getState();
    const sent = [...api.requests];
    for (const locale of ['ar', 'en'] as const) shown(flow.getState(), locale);
    expect(flow.getState()).toBe(failed);
    expect(api.requests).toEqual(sent);
    await flow.retry();
    const tiles = flow.getState();
    const after = [...api.requests];
    for (const locale of ['ar', 'en'] as const) shown(flow.getState(), locale);
    expect(flow.getState()).toBe(tiles);
    expect(api.requests).toEqual(after);
    expect(api.shifts).toHaveLength(2);
    expect(api.shifts[0]?.key).toMatch(KEY_FORMAT);
    expect(api.shifts[1]?.key).toBe(api.shifts[0]?.key);
  });

  it('closing the panel during a retried start drops its answer', async () => {
    const api = new FakeApi();
    const flow = createCashierFlow(api.call);
    await flow.start();
    api.losing.add('POST /v1/shops/s1/shift');
    await flow.openShop('s1', true);
    const release = api.hold('POST /v1/shops/s1/shift');
    const retrying = flow.retry();
    flow.close();
    release();
    await retrying;
    expect(flow.getState()).toEqual({ kind: 'loading' });
    expect(api.count('GET /v1/shops/s1/program-tiles')).toBe(0);
  });
});

/** Owner decision 89, D88-F05: the programs of an open shop are read again only where that is safe. */
describe('cashier flow: the programs are read again', () => {
  const TILES = 'GET /v1/shops/s1/program-tiles';
  async function opened(idle = () => true) {
    const api = new FakeApi();
    let time = 0;
    const flow = createCashierFlow(api.call, undefined, { idle, now: () => time });
    await flow.start();
    await flow.openShop('s1', true);
    return { api, flow, wait: (ms: number) => (time += ms) };
  }

  it('on request: one read, no shift start, the tiles on screen meanwhile', async () => {
    const { api, flow } = await opened();
    const release = api.hold(TILES);
    const first = flow.refresh();
    expect(flow.getState()).toMatchObject({ kind: 'tiles', refreshing: true, data: { tiles: [tile] } });
    await flow.refresh();
    release();
    await first;
    expect(flow.getState()).toMatchObject({ refreshing: false, refreshError: null, canChange: true });
    expect(api.count(TILES)).toBe(2);
    expect(api.count('POST /v1/shops/s1/shift')).toBe(1);
  });

  it('a failed or unusable answer keeps the tiles and says so', async () => {
    const { api, flow } = await opened();
    api.failing.add(TILES);
    await flow.refresh();
    expect(flow.getState()).toMatchObject({
      kind: 'tiles',
      refreshing: false,
      refreshError: { code: 'network' },
      data: { tiles: [tile] },
    });
    api.failing.clear();
    api.shops = [{ ...SHOP_1, name: '' }, SHOP_2];
    await flow.refresh();
    expect(flow.getState()).toMatchObject({ refreshError: { code: 'network' }, data: { shop: SHOP_1 } });
    api.shops = [SHOP_1, SHOP_2];
    await flow.refresh();
    expect(flow.getState()).toMatchObject({ refreshError: null });
  });

  it('an assignment that ended leaves the shop: a retry reads the assignments again', async () => {
    const { api, flow } = await opened();
    api.refusing.set(TILES, { code: 'forbidden' });
    await flow.refresh();
    expect(flow.getState()).toMatchObject({ kind: 'error', retry: { kind: 'start' } });
  });

  it('never during a sale; an answer that arrives in one is put aside and asked for again after it', async () => {
    let busy = true;
    const { api, flow } = await opened(() => !busy);
    await flow.refresh();
    expect(api.count(TILES)).toBe(1);

    busy = false;
    const release = api.hold(TILES);
    const reading = flow.refresh();
    busy = true;
    const before = flow.getState();
    release();
    await reading;
    const after = flow.getState();
    expect(after.kind === 'tiles' && before.kind === 'tiles' && after.data === before.data).toBe(true);
    busy = false;
    await flow.returned();
    expect(api.count(TILES)).toBe(3);
    await flow.returned();
    expect(api.count(TILES)).toBe(3);
  });

  it('a late answer never replaces another shop, nor a closed panel', async () => {
    const { api, flow } = await opened();
    const release = api.hold(TILES);
    const late = flow.refresh();
    await flow.openShop('s2', true);
    release();
    await late;
    expect(flow.getState()).toMatchObject({ data: { shop: SHOP_2, tiles: [] }, refreshing: false });
  });

  it('back in the foreground or from a sale only when old enough or known to be out of date', async () => {
    const { api, flow, wait } = await opened();
    await flow.foreground();
    await flow.returned();
    expect(api.count(TILES)).toBe(1);
    flow.markOutdated();
    await flow.returned();
    expect(api.count(TILES)).toBe(2);
    wait(16_000);
    await flow.returned();
    expect(api.count(TILES)).toBe(2);
    await flow.foreground();
    expect(api.count(TILES)).toBe(3);
  });
});
