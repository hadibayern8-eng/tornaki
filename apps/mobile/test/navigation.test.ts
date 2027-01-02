import { describe, expect, it } from 'vitest';
import { checkoutBack, createCheckoutFlow, type CheckoutState, type SaleView } from '../src/checkout-flow';
import {
  collectionCanGoBack,
  createCollectionFlow,
  type AttemptView,
  type CollectionState,
} from '../src/collection-flow';
import { createCustomerFlow, customerCanGoBack, type Tab } from '../src/customer-flow';
import { flush } from './support/controls';
import { FakeSales, NOW, saleId, saleView } from './support/fake-sales';
import { rewardPage, walletOf } from './support/cards';
import { notice as noticeOf, record } from './support/notices';

/**
 * Owner decision 65, D3 and D4: where Back leads from every screen, and what it can never do to a
 * purchase, a payment or a reward. Races are staged at gates; what counts is what the fake server
 * recorded, not what was sent. The matrix these tests follow: docs/architecture/mobile-navigation.md.
 */
const programs = [{ programId: 'p1', input: { kind: 'item_quantity' as const, reuseKey: 'item:Cup' } }];

function checkout(api = new FakeSales(), prefix = 'op') {
  let id = 0;
  const flow = createCheckoutFlow({
    call: api.call,
    shopId: 's1',
    programs: programs as never,
    locale: () => 'en',
    newId: () => `${prefix}-${(id += 1)}`,
    sleep: () => new Promise(() => undefined),
    now: () => Date.parse(NOW),
  });
  const typed = () => {
    flow.open('p1');
    flow.setField((fields) => ({ ...fields, programs: { p1: '2' } }));
  };
  return { api, flow, typed };
}
const approved = { status: 'approved', offerStatus: 'approved', version: 4 } as const;
const shown = (flow: ReturnType<typeof checkout>['flow']) =>
  flow.getState() as Extract<CheckoutState, { kind: 'sale' }>;

describe('checkout: where Back leads', () => {
  const on = (sale: Partial<SaleView>, state: Partial<Extract<CheckoutState, { kind: 'sale' }>> = {}) =>
    checkoutBack({
      kind: 'sale',
      leaving: false,
      sale: saleView(sale),
      qr: null,
      skewMs: 0,
      busy: null,
      error: null,
      uncertain: null,
      connection: 'live',
      openedFrom: null,
      ...state,
    });

  it.each([
    ['a QR waiting for its scan', { status: 'issued' }],
    ['an expired QR', { status: 'qr_expired' }],
    ['a sale being corrected', { status: 'editing' }],
    ['an offer still open', { status: 'scanned', offerStatus: 'open' }],
    ['a sale awaiting payment', { status: 'approved' }],
  ] as const)('%s keeps the cashier', (_, sale) => {
    expect(on(sale)).toBe('held');
    expect(on(sale, { openedFrom: 'open' })).toBe('held');
    // The manager's shift close lists unresolved sales: returning to it is always possible.
    expect(on(sale, { openedFrom: 'reconciliation' })).toBe('reconciliation');
    expect(on(sale, { openedFrom: 'reconciliation', busy: 'void' })).toBe('held');
  });

  it.each([
    ['settled', { status: 'settled' }],
    ['voided', { status: 'voided' }],
    ['claimed', { status: 'claimed' }],
    ['expired', { status: 'expired' }],
    ['credited through an outage claim', { status: 'editing', reconciledByOutage: true }],
    ['parked', { status: 'parked', releasesCashier: true }],
    ['scanned, nothing pending', { status: 'scanned', releasesCashier: true }],
  ] as const)('%s returns to where it was opened', (_, sale) => {
    expect(on(sale)).toBe('tiles');
    expect(on(sale, { openedFrom: 'open' })).toBe('open');
    expect(on(sale, { busy: 'resume' })).toBe('held');
  });
});

describe('checkout: Back never abandons or repeats an operation', () => {
  it('while a purchase is sent: held, and the delayed answer opens that purchase once', async () => {
    const { api, flow, typed } = checkout();
    const held = api.hold('create');
    typed();
    const sending = flow.submit();
    await held.reached;
    for (let press = 0; press < 5; press += 1) flow.back();
    expect(flow.getState()).toMatchObject({ kind: 'form', busy: true });
    held.release();
    await sending;
    expect(shown(flow).sale.id).toBe(saleId(1));
    expect(api.effects).toEqual([`create ${saleId(1)}`]);
  });

  it.each(['before', 'after'] as const)(
    'a purchase whose answer was lost %s it was recorded: held; Try again sends the same one',
    async (when) => {
      const { api, flow, typed } = checkout();
      api.fail('create', when);
      typed();
      await flow.submit();
      expect(flow.getState()).toMatchObject({ kind: 'form', unconfirmed: true, error: { code: 'network' } });
      flow.back();
      expect(flow.getState().kind).toBe('form');
      await flow.submit();
      expect(api.keys('create')).toEqual(['op-1', 'op-1']);
      expect(api.effects.filter((effect) => effect.startsWith('create'))).toEqual([`create ${saleId(1)}`]);
      expect(shown(flow).sale.id).toBe(saleId(1));
    },
  );

  it('a refused purchase is no longer pending: Back returns to the programs', async () => {
    const { api, flow, typed } = checkout();
    api.fail('create', { code: 'offer_unavailable', status: 409 });
    typed();
    await flow.submit();
    expect(flow.getState()).toMatchObject({ kind: 'form', unconfirmed: false });
    flow.back();
    expect(flow.getState().kind).toBe('closed');
    expect(api.effects).toEqual([]);
  });

  it('an active QR: Back changes nothing, voids nothing and sends nothing', async () => {
    const { api, flow, typed } = checkout();
    typed();
    await flow.submit();
    const before = flow.getState();
    const { writes } = api;
    flow.back();
    flow.back();
    expect(flow.getState()).toBe(before);
    expect(api.writes).toBe(writes);
    expect(api.sales.get(saleId(1))?.status).toBe('issued');
  });

  it('a payment being confirmed: held; confirmed once whatever is pressed', async () => {
    const { api, flow } = checkout();
    api.add(approved);
    await flow.show(saleId(1));
    const held = api.hold('confirm-paid');
    const confirming = flow.confirmPaid('R-1', '');
    await held.reached;
    flow.back();
    void flow.confirmPaid('R-1', '');
    expect(shown(flow).busy).toBe('confirm-paid');
    held.release();
    await confirming;
    expect(shown(flow).sale.status).toBe('settled');
    expect(api.effects).toEqual([`confirm-paid ${saleId(1)}`]);
    flow.back();
    expect(flow.getState().kind).toBe('closed');
  });

  it('a lost confirmation the server recorded: read as settled, never sent again', async () => {
    const { api, flow } = checkout();
    api.add(approved);
    api.fail('confirm-paid', 'after');
    await flow.show(saleId(1));
    await flow.confirmPaid('', '');
    expect(shown(flow)).toMatchObject({ sale: { status: 'settled' }, uncertain: null });
    expect(api.keys('confirm-paid')).toEqual(['op-1']);
  });

  it('an unconfirmed payment is never taken for a failure: the sale stays, and its identity', async () => {
    const { api, flow } = checkout();
    api.add(approved);
    api.fail('confirm-paid', 'before');
    await flow.show(saleId(1));
    await flow.confirmPaid('R-1', '');
    expect(shown(flow)).toMatchObject({ sale: { status: 'approved' }, uncertain: { key: 'op-1' } });
    flow.back();
    expect(shown(flow).uncertain?.key).toBe('op-1');
    await flow.retry();
    expect(api.keys('confirm-paid')).toEqual(['op-1', 'op-1']);
    expect(api.effects).toEqual([`confirm-paid ${saleId(1)}`]);
  });

  it('left from shift close and reopened: the unconfirmed payment keeps its key', async () => {
    const { api, flow } = checkout();
    api.add(approved);
    api.add({ id: saleId(2), ...approved });
    api.fail('confirm-paid', 'before');
    await flow.openReconciliation();
    await flow.show(saleId(1));
    await flow.confirmPaid('R-1', '');
    flow.back();
    await flush();
    expect(flow.getState()).toMatchObject({ kind: 'list', scope: 'reconciliation' });
    // Another sale has no part in it.
    await flow.show(saleId(2));
    expect(shown(flow).uncertain).toBeNull();
    flow.back();
    await flush();
    await flow.show(saleId(1));
    expect(shown(flow).uncertain).toMatchObject({ key: 'op-1', body: { receiptReference: 'R-1' } });
    await flow.retry();
    expect(api.keys('confirm-paid')).toEqual(['op-1', 'op-1']);
    expect(api.effects).toEqual([`confirm-paid ${saleId(1)}`]);
  });

  it.each(['settled meanwhile', 'still open'] as const)(
    'in the background with a payment on its way, %s: one identity, one effect',
    async (outcome) => {
      const { api, flow } = checkout();
      api.add(approved);
      await flow.show(saleId(1));
      const held = api.hold('confirm-paid');
      const confirming = flow.confirmPaid('', '');
      await held.reached;
      flow.pause();
      if (outcome === 'settled meanwhile') {
        held.release();
        await confirming;
      }
      flow.resumeVisible();
      await flush();
      if (outcome === 'settled meanwhile') expect(shown(flow).sale.status).toBe('settled');
      else {
        expect(shown(flow)).toMatchObject({ busy: null, uncertain: { key: 'op-1' } });
        await flow.retry();
        held.release();
        await confirming;
      }
      expect(new Set(api.keys('confirm-paid'))).toEqual(new Set(['op-1']));
      expect(api.effects).toEqual([`confirm-paid ${saleId(1)}`]);
      expect(shown(flow).sale.status).toBe('settled');
    },
  );

  it('a late answer for the first purchase never lands on the second', async () => {
    const { api, flow } = checkout();
    api.add(approved);
    api.add({ id: saleId(2), ...approved });
    await flow.openReconciliation();
    await flow.show(saleId(1));
    const held = api.hold('confirm-paid');
    const confirming = flow.confirmPaid('', '');
    await held.reached;
    // While it is on its way, no control leaves. The app's return from the background shows it as pending,
    // and shift close may then be read again; the request goes on.
    flow.done();
    await flow.show(saleId(2));
    expect(shown(flow)).toMatchObject({ sale: { id: saleId(1) }, busy: 'confirm-paid' });
    flow.pause();
    flow.resumeVisible();
    await flush();
    flow.done();
    await flush();
    await flow.show(saleId(2));
    held.release();
    await confirming;
    expect(shown(flow).sale).toMatchObject({ id: saleId(2), status: 'approved' });
    expect(api.effects).toEqual([`confirm-paid ${saleId(1)}`]);
  });

  it('parked, listed, resumed: Back walks sale, list, programs without another command', async () => {
    const { api, flow } = checkout();
    api.add({ status: 'scanned', offerStatus: 'open' });
    await flow.show(saleId(1));
    await flow.park();
    flow.back();
    expect(flow.getState().kind).toBe('closed');
    await flow.openParked();
    await flow.show(saleId(1));
    flow.back();
    await flush();
    expect(flow.getState()).toMatchObject({ kind: 'list', scope: 'open' });
    await flow.show(saleId(1));
    await flow.resume();
    // Resumed with its offer open, it keeps the cashier again.
    flow.back();
    expect(shown(flow).sale.status).toBe('scanned');
    expect(api.effects).toEqual([`park ${saleId(1)}`, `resume ${saleId(1)}`]);
  });

  it('Edit: Back does not drop the sale being corrected', async () => {
    const { api, flow, typed } = checkout();
    typed();
    await flow.submit();
    await flow.edit();
    flow.back();
    expect(flow.getState()).toMatchObject({ kind: 'form', editing: { id: saleId(1) } });
    await flow.submit();
    expect(shown(flow).sale).toMatchObject({ id: saleId(1), status: 'issued' });
    expect(api.effects).toEqual([`create ${saleId(1)}`, `edit ${saleId(1)}`, `qr ${saleId(1)}`]);
  });

  it('after sign-out a late answer shows nothing, and the next cashier starts with nothing', async () => {
    const { api, flow } = checkout();
    api.add(approved);
    await flow.show(saleId(1));
    const held = api.hold('confirm-paid');
    const confirming = flow.confirmPaid('', '');
    await held.reached;
    flow.close();
    held.release();
    await confirming;
    expect(shown(flow).sale.status).toBe('approved');
    const next = checkout(api, 'next');
    expect(next.flow.getState()).toEqual({ kind: 'closed' });
    await next.flow.show(saleId(1));
    expect(shown(next.flow)).toMatchObject({ sale: { status: 'settled' }, uncertain: null });
    expect(api.effects).toEqual([`confirm-paid ${saleId(1)}`]);
  });

  it('a session that ends during a payment: nothing repeated, the refusal shown', async () => {
    const { api, flow } = checkout();
    api.add(approved);
    api.fail('confirm-paid', { code: 'unauthenticated', status: 401 });
    await flow.show(saleId(1));
    await flow.confirmPaid('', '');
    flow.back();
    expect(shown(flow)).toMatchObject({ sale: { status: 'approved' }, error: { code: 'unauthenticated' } });
    expect(api.keys('confirm-paid')).toHaveLength(1);
    expect(api.effects).toEqual([]);
  });
});

describe('collection: Back never abandons a reward being handed over', () => {
  const view = (over: Partial<AttemptView> = {}): AttemptView => ({
    attemptId: '50000000-0000-4000-8000-000000000001',
    shopId: 's1',
    status: 'reserved',
    endReason: null,
    reward: {
      programName: 'Royal',
      description: 'Coffee',
      kind: 'item',
      percent: null,
      amountMinor: null,
      currency: null,
    },
    collectionDeadline: NOW,
    canReissue: false,
    activeUntil: NOW,
    qrExpiresAt: null,
    serverTime: NOW,
    ...over,
  });
  const on = (over: Partial<AttemptView>, busy: 'cancel' | null = null): CollectionState => ({
    kind: 'attempt',
    attempt: view(over),
    qr: null,
    qrLost: false,
    skewMs: 0,
    busy,
    error: null,
    unconfirmed: null,
    note: '',
  });

  it.each([
    [{ status: 'reserved' }, false],
    [{ status: 'qr_issued' }, false],
    // It may still need "customer left without confirming".
    [{ status: 'expired', endReason: 'qr_expired' }, false],
    [{ status: 'expired', endReason: 'reservation_expired' }, true],
    [{ status: 'confirmed' }, true],
    [{ status: 'cancelled' }, true],
    [{ status: 'handover_review' }, true],
    [{ status: 'review_closed' }, true],
  ] as const)('%o: %s', (attempt, allowed) => {
    expect(collectionCanGoBack(on(attempt))).toBe(allowed);
    expect(collectionCanGoBack(on(attempt, 'cancel'))).toBe(false);
  });

  it('a verification on its way or unanswered is held, and sent again with its key', async () => {
    const keys: (string | undefined)[] = [];
    let lose = true;
    let id = 0;
    const flow = createCollectionFlow({
      call: (async (_method: string, _path: string, headers?: Record<string, string>) => {
        keys.push(headers?.['idempotency-key']);
        if (lose) throw { code: 'network' };
        return view();
      }) as never,
      shopId: 's1',
      newId: () => `key-${(id += 1)}`,
    });
    flow.open();
    flow.setCode('ABCDEF');
    const verifying = flow.verify();
    flow.back();
    expect(flow.getState()).toMatchObject({ kind: 'entry', busy: true });
    await verifying;
    flow.back();
    expect(flow.getState()).toMatchObject({ kind: 'entry', unconfirmed: true });
    lose = false;
    await flow.retry();
    flow.back();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', attempt: { status: 'reserved' } });
    expect(keys).toEqual(['key-1', 'key-1']);
  });

  it('an empty or refused code goes back to the programs', async () => {
    const flow = createCollectionFlow({
      call: (async () => {
        throw { code: 'reward_code_invalid', status: 404 };
      }) as never,
      shopId: 's1',
    });
    flow.open();
    flow.back();
    expect(flow.getState().kind).toBe('closed');
    flow.open();
    flow.setCode('ABCDEF');
    await flow.verify();
    flow.back();
    expect(flow.getState().kind).toBe('closed');
  });
});

describe('customer: every screen has one parent', () => {
  const REWARD_ID = '10000000-0000-4000-8000-000000000001';
  const setup = () => {
    const sent: string[] = [];
    const flow = createCustomerFlow({
      call: (async (method: string, path: string) => {
        sent.push(`${method} ${path.split('?')[0]}`);
        if (path.startsWith('/v1/me/rewards/')) return rewardPage({ id: path.split('/').at(-1) });
        if (path.startsWith('/v1/me/wallet')) return walletOf([]);
        if (path.startsWith('/v1/me/history')) return { items: [], nextCursor: null };
        return { notices: [], complaints: [], nextCursor: null };
      }) as never,
    });
    const at = () => {
      const { screen, tab } = flow.getState();
      return screen.kind === 'tabs' ? tab : screen.kind;
    };
    /** Presses Back until the first screen, and lists what was shown. */
    const walk = () => {
      const seen = [at()];
      while (customerCanGoBack(flow.getState())) {
        flow.back();
        seen.push(at());
      }
      return seen;
    };
    return { flow, sent, walk, at };
  };

  it.each([
    ['history', ['history', 'home']],
    ['notices', ['notices', 'home']],
    ['profile', ['profile', 'home']],
    ['wallet', ['wallet', 'home']],
    ['access', ['access', 'profile', 'home']],
    ['language', ['language', 'profile', 'home']],
    ['preferences', ['preferences', 'profile', 'home']],
    ['privacy', ['privacy', 'profile', 'home']],
    ['deletion', ['deletion', 'privacy', 'profile', 'home']],
    ['reports', ['reports', 'profile', 'home']],
    ['signOut', ['signOut', 'profile', 'home']],
  ] as const)('%s', (tab, path) => {
    const { flow, walk } = setup();
    if (tab === 'notices') flow.openNotices('home');
    else flow.selectTab(tab);
    expect(walk()).toEqual(path);
  });

  it('a report form and a report return to the reward they came from', async () => {
    const { flow, walk } = setup();
    await flow.openReward('r1');
    flow.openComplaintForm();
    expect(walk()).toEqual(['complaintForm', 'reward', 'home']);
    await flow.openReward('r1');
    await flow.openComplaint('c1');
    // Coming back from the background reads the report again and keeps where it came from.
    await flow.refresh();
    expect(walk()).toEqual(['complaint', 'reward', 'home']);
  });

  it('a report opened from the reports returns to them', async () => {
    const { flow, walk } = setup();
    flow.selectTab('reports');
    await flow.openComplaint('c1');
    expect(walk()).toEqual(['complaint', 'reports', 'profile', 'home']);
  });

  describe('the notices have two ways in, and Back leads to the one taken (decision 73)', () => {
    const notice = record(noticeOf(1, { rewardId: REWARD_ID }));

    it('from the bell of Home: Home', async () => {
      const { flow, walk } = setup();
      flow.openNotices('home');
      await flow.openNotice(notice);
      expect(walk()).toEqual(['reward', 'notices', 'home']);
    });

    it('from Profile: Profile, also after a reward, its history and a return from the background', async () => {
      const { flow, walk, at } = setup();
      flow.selectTab('profile');
      flow.openNotices('profile');
      await flow.openNotice(notice);
      flow.openHistory();
      flow.back();
      await flush();
      expect(at()).toBe('reward');
      await flow.refresh();
      expect(walk()).toEqual(['reward', 'notices', 'profile', 'home']);
    });

    it('from the bell after Profile: Home again', () => {
      const { flow, walk } = setup();
      flow.openNotices('profile');
      flow.back();
      flow.openNotices('home');
      expect(walk()).toEqual(['notices', 'home']);
    });

    it('the list is read once for each opening, and not again after a reward', async () => {
      const { flow, sent } = setup();
      flow.openNotices('profile');
      await flush();
      await flow.openNotice(notice);
      flow.back();
      await flush();
      expect(sent.filter((request) => request === 'GET /v1/me/notices')).toHaveLength(1);
    });
  });

  it('Profile and the pages without a list ask for nothing, and the others only for their own', async () => {
    const { flow, sent } = setup();
    const asked = async (tab: Exclude<Tab, 'notices'>) => {
      sent.length = 0;
      flow.selectTab(tab);
      await flush();
      return [...sent];
    };
    for (const tab of ['profile', 'access', 'language', 'preferences', 'privacy', 'signOut'] as const)
      expect(await asked(tab), tab).toEqual([]);
    expect(await asked('reports')).toEqual(['GET /v1/me/complaints']);
    expect(await asked('deletion')).toEqual(['GET /v1/me/deletion-request']);
  });

  it('on the wallet there is nothing to go back to, and Back never writes', async () => {
    const { flow, sent, walk } = setup();
    await flow.start();
    const before = flow.getState();
    flow.back();
    expect(flow.getState()).toBe(before);
    await flow.openReward('r1');
    flow.openComplaintForm();
    walk();
    await flush();
    expect(sent.filter((request) => !request.startsWith('GET'))).toEqual([]);
  });
});
