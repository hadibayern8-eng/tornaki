import { afterAll, describe, expect, it } from 'vitest';
import { checkoutCanLeave, type SaleCommand, type SaleView } from '../src/checkout-flow';
import { collectionCanClose, type CollectionState } from '../src/collection-flow';
import { flush } from './support/controls';
import { FakeCollections } from './support/fake-collections';
import { FakeSales, OFFER, purchaseQr, saleId, saleView } from './support/fake-sales';
import { checkout, collection } from './support/recovery-flows';
import {
  altered,
  alteredSale,
  BAD_LINKS,
  contradictory,
  MISREAD_LINKS,
  UNREADABLE,
  wire,
  type Spoil,
} from './support/wire';

/**
 * Owner decisions 65B and 65C (MDA-059 to MDA-062): a successful status whose body cannot be used, is of
 * another shop, or contradicts itself, is no answer. The
 * servers are fakes that apply a key once; the answers travel through the app's own transport and are
 * spoiled after the server recorded the request. What each field may hold is tested with the readers, in
 * packages/domain/test; here, what the flows do. The real API and database:
 * response-integrity.int.test.ts.
 */
const fetchBefore = globalThis.fetch;
afterAll(() => void (globalThis.fetch = fetchBefore));

const without = (name: string) => altered((body) => ({ ...body, [name]: undefined }));
const BAD_SALES: [string, Spoil][] = [
  ['no sale', without('sale')],
  ['a null sale', altered((body) => ({ ...body, sale: null }))],
  ['a sale with only its ID', altered((body) => ({ ...body, sale: { id: saleId(1) } }))],
  ['a sale without its ID', alteredSale({ id: undefined })],
  ['an ID that is not one', alteredSale({ id: 'sale' })],
  ['a status nobody knows', alteredSale({ status: 'paid' })],
  ['no version', alteredSale({ version: undefined })],
  ['a version as text', alteredSale({ version: '2' })],
  ['a time that is not one', alteredSale({ serverTime: 'soon' })],
  ['details that cannot be drawn', alteredSale({ credits: null })],
  // Owner decision 65C: whole, and about another shop, or at odds with itself.
  ['a sale of another shop', alteredSale({ shopId: 's2' })],
  ['a sale without its shop', alteredSale({ shopId: undefined })],
  ['a release its status does not give', contradictory],
  ['an offer outcome its status cannot have', alteredSale({ offerStatus: 'lapsed', offer: OFFER })],
];
const BAD_QRS: [string, Spoil][] = [
  ['no QR field', without('qr')],
  ['a first answer with a null QR', altered((body) => ({ ...body, qr: null }))],
  ['an empty QR', altered((body) => ({ ...body, qr: {} }))],
  ['a token that is not one', altered((body) => ({ ...body, qr: { ...purchaseQr(), token: 'tq_x' } }))],
  [
    'the link of another token',
    altered((body) => ({ ...body, qr: { ...purchaseQr(), claimUrl: purchaseQr(2).claimUrl } })),
  ],
  ['a deadline that is not one', altered((body) => ({ ...body, qr: { ...purchaseQr(), deadline: 'soon' } }))],
  [
    'a deadline that is not the sale’s',
    altered((body) => ({ ...body, qr: purchaseQr(1, '2027-06-01T10:06:00.000Z') })),
  ],
  ...BAD_LINKS,
  ...MISREAD_LINKS,
];

function shop(options: Parameters<typeof checkout>[1] = {}) {
  const api = new FakeSales();
  const wired = wire(api.call);
  return { ...wired, ...checkout(api, { ...options, call: wired.call }) };
}
const posts = (api: FakeSales | FakeCollections, end: string) =>
  api.requests.filter(({ method, path }) => method === 'POST' && path.endsWith(end));

describe('a purchase whose successful answer cannot be used (MDA-059)', () => {
  it.each([...UNREADABLE, ...BAD_SALES, ...BAD_QRS])(
    '%s: held as sent, twice over, and Try again finds it',
    async (_, spoil) => {
      const { api, flow, type, form, sale, everyWayOut, spoil: next } = shop();
      flow.open('p1');
      type('2');
      next('/sales', spoil, { times: 2 });
      await flow.submit();
      const lost = form();
      expect(lost).toMatchObject({
        kind: 'form',
        busy: false,
        unconfirmed: true,
        error: { code: 'network' },
      });
      expect(checkoutCanLeave(lost)).toBe(false);
      await everyWayOut();
      expect(form()).toEqual(lost);
      // The replay says so itself, so its own spoiled answer is not mistaken for a new purchase either.
      await flow.submit();
      if (flow.getState().kind === 'form') {
        expect(form()).toEqual(lost);
        await flow.submit();
      }
      const sent = posts(api, '/sales');
      expect(new Set(sent.map((request) => JSON.stringify(request))).size).toBe(1);
      expect(api.effects.filter((effect) => effect.startsWith('create'))).toEqual([`create ${saleId(1)}`]);
      expect(sale()).toMatchObject({
        kind: 'sale',
        sale: { id: saleId(1), status: 'issued' },
        uncertain: null,
      });
      expect(sale().qr).not.toBeNull();
    },
  );

  it('a replay without its QR is an answer: one fresh QR replaces the one never shown', async () => {
    const { api, flow, type, sale } = shop();
    flow.open('p1');
    type('2');
    api.fail('create', 'after');
    await flow.submit();
    await flow.submit();
    expect(api.effects).toEqual([`create ${saleId(1)}`, `qr ${saleId(1)}`]);
    expect(sale()).toMatchObject({ qr: { token: expect.any(String) }, uncertain: null });
  });

  it('a replay of a purchase that moved on meanwhile shows it as it is, without another QR', async () => {
    const { api, flow, type, sale } = shop();
    flow.open('p1');
    type('2');
    api.fail('create', 'after');
    await flow.submit();
    api.change(saleId(1), { status: 'voided', voidReason: 'bill_cancelled', qrDeadline: null });
    await flow.submit();
    expect(sale()).toMatchObject({ sale: { status: 'voided' }, qr: null });
    expect(posts(api, '/qr')).toHaveLength(0);
  });

  it('sign-out still ends it at once', async () => {
    const { api, flow, type, spoil } = shop();
    flow.open('p1');
    type('2');
    spoil('/sales', () => '{}');
    await flow.submit();
    flow.close();
    await flow.submit();
    expect(posts(api, '/sales').length).toBeLessThanOrEqual(2);
    expect(new Set(api.keys('create')).size).toBe(1);
  });
});

describe('a correction whose successful answer cannot be used', () => {
  it.each([
    ...UNREADABLE,
    ...BAD_SALES,
    ...BAD_QRS,
    ['another sale', alteredSale({ id: saleId(9) })],
    ['the sale as it was before', alteredSale({ version: 2, status: 'editing' })],
  ] as [string, Spoil][])('%s: the same correction is kept and recorded once', async (_, spoil) => {
    const { api, flow, type, form, sale, everyWayOut, spoil: next } = shop();
    flow.open('p1');
    type('2');
    await flow.submit();
    await flow.edit();
    type('4');
    next('/qr', spoil);
    await flow.submit();
    const lost = form();
    expect(lost).toMatchObject({
      unconfirmed: true,
      editing: { id: saleId(1) },
      fields: { programs: { p1: '4' } },
    });
    await everyWayOut();
    expect(form()).toEqual(lost);
    await flow.submit();
    const [first, second, fresh] = posts(api, '/qr');
    expect(second).toEqual(first);
    // The QR that was never shown is replaced once, deliberately, without the inputs.
    expect(fresh?.body).not.toHaveProperty('inputs');
    expect(posts(api, '/qr')).toHaveLength(3);
    expect(sale()).toMatchObject({ sale: { id: saleId(1), status: 'issued' }, uncertain: null });
    expect(sale().qr).not.toBeNull();
  });
});

const START: Record<SaleCommand, Partial<SaleView>> = {
  edit: { status: 'issued' },
  qr: { status: 'qr_expired', qrDeadline: null },
  park: { status: 'scanned', offerStatus: 'open' },
  resume: { status: 'parked', offerStatus: 'open' },
  'finish-without-offer': { status: 'scanned', offerStatus: 'open' },
  'confirm-paid': { status: 'approved', offerStatus: 'approved' },
  void: { status: 'approved', offerStatus: 'approved' },
};
const COMMANDS = Object.keys(START) as SaleCommand[];
const send = (flow: ReturnType<typeof checkout>['flow'], command: SaleCommand) =>
  ({
    edit: () => flow.edit(),
    qr: () => flow.regenerate(),
    park: () => flow.park(),
    resume: () => flow.resume(),
    'finish-without-offer': () => flow.finishWithoutOffer(),
    'confirm-paid': () => flow.confirmPaid('R-1', ''),
    void: () => flow.voidSale('bill_cancelled'),
  })[command]();

describe('a sale command whose successful answer cannot be used', () => {
  const opened = async (command: SaleCommand) => {
    const setup = shop();
    setup.api.add({ ...START[command], version: 4 });
    await setup.flow.show(saleId(1));
    return setup;
  };
  const CASES: [string, Spoil][] = [
    ...UNREADABLE,
    ...BAD_SALES,
    ['another sale', alteredSale({ id: saleId(9) })],
    ['the sale as it was before', alteredSale({ version: 4 })],
    ['the right version with a state the command never leaves', alteredSale({ status: 'claimed' })],
  ];

  describe.each(COMMANDS)('%s', (command) => {
    it.each(CASES)(
      '%s: the operation and the last valid sale are kept until a read tells',
      async (_, spoil) => {
        const { api, flow, sale, spoil: next } = await opened(command);
        const before = sale().sale;
        next(`/${command}`, spoil);
        // The read that follows cannot be used either.
        next(`/${saleId(1)}`, () => '{}', { method: 'GET' });
        await send(flow, command);
        expect(sale()).toMatchObject({ kind: 'sale', busy: null, uncertain: { command, version: 4 } });
        expect(sale().sale).toEqual(before);
        const [key] = api.keys(command);
        expect(sale().uncertain?.key).toBe(key);

        // A valid read settles it: the server had done it, and nothing is sent again.
        flow.pause();
        flow.resumeVisible();
        await flush();
        await flush();
        expect(sale()).toMatchObject({ uncertain: null, sale: { version: 5 } });
        expect(api.keys(command)).toEqual([key]);
        expect(api.effects).toEqual([`${command} ${saleId(1)}`]);
      },
    );
  });

  it.each(COMMANDS)('%s: Try again sends the same request, and its replay is accepted', async (command) => {
    const { api, flow, sale, spoil } = await opened(command);
    spoil(`/${command}`, () => '');
    spoil(`/${saleId(1)}`, () => '', { method: 'GET' });
    await send(flow, command);
    expect(sale().uncertain).toMatchObject({ command });
    await flow.retry();
    const [first, second, ...rest] = posts(api, `/${command}`);
    expect(second).toEqual(first);
    // Only a QR that was never shown is asked for once more, as a new operation.
    expect(rest).toHaveLength(command === 'qr' ? 1 : 0);
    expect(api.effects).toHaveLength(command === 'qr' ? 2 : 1);
    const state = flow.getState();
    if (command === 'edit') expect(state).toMatchObject({ kind: 'form', editing: { id: saleId(1) } });
    else expect(state).toMatchObject({ kind: 'sale', uncertain: null, error: null });
  });

  it('a payment is never shown as paid by an answer that is not one', async () => {
    const { flow, sale, spoil } = await opened('confirm-paid');
    spoil('/confirm-paid', alteredSale({ id: saleId(9), status: 'settled' }));
    spoil(`/${saleId(1)}`, () => '{}', { method: 'GET' });
    await send(flow, 'confirm-paid');
    expect(sale()).toMatchObject({ sale: { status: 'approved' }, uncertain: { command: 'confirm-paid' } });
    // Nothing else is done to the sale while its payment is unknown.
    await flow.voidSale('payment_failed');
    expect(sale().uncertain).toMatchObject({ command: 'confirm-paid' });
  });

  it('an Edit whose replay finds the sale voided opens no correction', async () => {
    const { api, flow, sale, spoil } = await opened('edit');
    spoil('/edit', () => '');
    spoil(`/${saleId(1)}`, () => '', { method: 'GET' });
    await send(flow, 'edit');
    api.change(saleId(1), { status: 'voided', voidReason: 'bill_cancelled' });
    await flow.retry();
    expect(sale()).toMatchObject({ kind: 'sale', sale: { status: 'voided' }, uncertain: null });
  });

  it.each([
    ['nothing', undefined],
    ['an empty sale', { sale: {} }],
    ['another sale', { sale: { id: saleId(9), status: 'voided', version: 9 } }],
    ['another whole sale', { sale: saleView({ id: saleId(9), status: 'voided', version: 9 }) }],
    ['the sale at another shop', { sale: saleView({ shopId: 's2', status: 'voided', version: 9 }) }],
    [
      'a sale that contradicts itself',
      { sale: { ...saleView({ status: 'voided', version: 9 }), releasesCashier: false } },
    ],
  ])('a refusal that carries %s still ends the operation, and the sale stays', async (_, details) => {
    const { api, flow, sale } = await opened('confirm-paid');
    const before = sale().sale;
    api.fail('confirm-paid', { code: 'sale_version_conflict', status: 409, details } as never);
    await send(flow, 'confirm-paid');
    expect(sale()).toMatchObject({ uncertain: null, error: { code: 'sale_version_conflict' } });
    expect(sale().sale).toEqual(before);
  });

  it('a refusal that carries the sale as it is now shows it', async () => {
    const { api, flow, sale } = await opened('confirm-paid');
    const now = saleView({ status: 'voided', offerStatus: 'released', version: 5 });
    api.fail('confirm-paid', {
      code: 'sale_version_conflict',
      status: 409,
      details: { sale: now },
    } as never);
    await send(flow, 'confirm-paid');
    expect(sale()).toMatchObject({ sale: now, uncertain: null, error: { code: 'sale_version_conflict' } });
  });
});

describe('reads of a sale', () => {
  const BAD: [string, Spoil][] = [
    ...UNREADABLE,
    ...BAD_SALES,
    ['another sale', alteredSale({ id: saleId(9), version: 9 })],
    ['an earlier version', alteredSale({ version: 3, status: 'voided' })],
  ];

  it.each(BAD)('a poll with %s changes nothing, waits, and a valid one follows', async (_, spoil) => {
    const waits: (() => void)[] = [];
    const sleep = () => new Promise<void>((resolve) => waits.push(resolve));
    const { api, flow, sale, spoil: next, left } = shop({ sleep });
    api.add({ ...START['confirm-paid'], version: 4 });
    api.polls = 3;
    next('/status', spoil, { method: 'GET', times: 2 });
    await flow.show(saleId(1));
    const before = sale();
    await flush();
    expect(sale()).toEqual({ ...before, connection: 'retrying' });
    // One wait for each failed read: no loop without a pause.
    expect(waits).toHaveLength(1);
    waits.shift()?.();
    await flush();
    expect(waits).toHaveLength(1);
    expect(left()).toBe(0);
    api.change(saleId(1), { status: 'voided', voidReason: 'payment_failed' });
    waits.shift()?.();
    await flush();
    expect(sale()).toMatchObject({ sale: { status: 'voided', version: 5 }, connection: 'live' });
  });

  it('an unanswered payment survives unusable polls and is settled by a valid one', async () => {
    const waits: (() => void)[] = [];
    const { api, flow, sale, spoil } = shop({ sleep: () => new Promise((resolve) => waits.push(resolve)) });
    api.add({ ...START['confirm-paid'], version: 4 });
    await flow.show(saleId(1));
    spoil('/confirm-paid', () => '');
    spoil(`/${saleId(1)}`, () => '{}', { method: 'GET' });
    spoil('/status', () => '{}', { method: 'GET' });
    api.polls = 2;
    await flow.confirmPaid('R-1', '');
    await flush();
    expect(sale()).toMatchObject({ sale: { status: 'approved' }, uncertain: { command: 'confirm-paid' } });
    waits.shift()?.();
    await flush();
    expect(sale()).toMatchObject({ sale: { status: 'settled' }, uncertain: null, error: null });
    expect(api.effects).toEqual([`confirm-paid ${saleId(1)}`]);
  });

  it('a refusal to judge Try again does not stop the reads that can settle a payment', async () => {
    const { api, flow, sale, spoil } = shop();
    api.add({ ...START['confirm-paid'], version: 4 });
    await flow.show(saleId(1));
    spoil('/confirm-paid', () => '');
    spoil(`/${saleId(1)}`, () => '', { method: 'GET' });
    await flow.confirmPaid('R-1', '');
    api.fail('confirm-paid', { code: 'rate_limited', status: 429 });
    api.polls = 1;
    await flow.retry();
    await flush();
    expect(sale()).toMatchObject({ sale: { status: 'settled' }, uncertain: null });
    expect(new Set(api.keys('confirm-paid')).size).toBe(1);
  });

  it.each([...UNREADABLE, ...BAD_SALES] as [string, Spoil][])(
    'a sale opened from the list with %s stays in the list, with the reason',
    async (_, spoil) => {
      const { api, flow, spoil: next } = shop();
      api.add({ ...START.resume, version: 4 });
      await flow.openParked();
      next(`/${saleId(1)}`, spoil, { method: 'GET' });
      await flow.show(saleId(1));
      expect(flow.getState()).toMatchObject({ kind: 'list', error: { code: 'network' }, sales: [{}] });
      await flow.show(saleId(1));
      expect(flow.getState()).toMatchObject({ kind: 'sale', sale: { status: 'parked' } });
    },
  );

  it.each([
    ...UNREADABLE,
    ['no sales', without('sales')],
    ['an entry that is not a sale', altered((body) => ({ ...body, sales: [{}] }))],
    [
      'an entry of another shop',
      altered((body) => ({
        ...body,
        sales: [...(body.sales as unknown[]), saleView({ id: saleId(2), shopId: 's2', status: 'parked' })],
      })),
    ],
    ['no word on the next page', without('nextCursor')],
  ] as [string, Spoil][])('a list with %s shows none of it and can be read again', async (_, spoil) => {
    const { api, flow, spoil: next } = shop();
    api.add({ ...START.resume, version: 4 });
    next('/sales', spoil, { method: 'GET' });
    await flow.openParked();
    expect(flow.getState()).toMatchObject({
      kind: 'list',
      sales: [],
      error: { code: 'network' },
      busy: false,
    });
    await flow.reloadList();
    expect(flow.getState()).toMatchObject({ kind: 'list', sales: [{ id: saleId(1) }], error: null });
  });

  it.each([...UNREADABLE, ['an offer without a value', () => '{"offers":[{"id":"o"}]}']] as [
    string,
    Spoil,
  ][])('offers with %s: the purchase goes on without one', async (_, spoil) => {
    const { flow, form, spoil: next } = shop();
    next('/offers', spoil, { method: 'GET' });
    flow.open('p1');
    await flush();
    expect(form().offers).toEqual([]);
  });
});

type Attempt = Extract<CollectionState, { kind: 'attempt' }>;
const patched = (patch: Record<string, unknown>) => altered((body) => ({ ...body, ...patch }));
const OTHER = '50000000-0000-4000-8000-000000000009';
const BAD_ATTEMPTS: [string, Spoil][] = [
  ...UNREADABLE,
  ['another attempt', patched({ attemptId: OTHER, status: 'confirmed', endReason: 'customer_confirmed' })],
  // Owner decision 65C, MDA-061: whole and final, but at another shop.
  [
    'another shop, confirmed',
    patched({ shopId: 's2', status: 'confirmed', endReason: 'customer_confirmed', qrExpiresAt: null }),
  ],
  [
    'another shop, cancelled',
    patched({ shopId: 's2', status: 'cancelled', endReason: 'cancelled', qrExpiresAt: null }),
  ],
  ['no shop', patched({ shopId: undefined })],
  ['a confirmation the customer did not give', patched({ status: 'confirmed', endReason: 'cancelled' })],
  ['no attempt ID', patched({ attemptId: undefined, status: 'cancelled' })],
  ['no status', patched({ status: undefined })],
  ['a status nobody knows', patched({ status: 'collected' })],
  ['no reward', patched({ status: 'confirmed', reward: undefined })],
  ['a discount of nothing', patched({ reward: { programName: 'A', description: 'B', kind: 'discount' } })],
  ['a deadline that is not one', patched({ activeUntil: 'soon' })],
  ['no server time', patched({ serverTime: undefined })],
  ['an expiry without its reason', patched({ status: 'expired', endReason: null })],
];

function counter() {
  const api = new FakeCollections();
  const wired = wire(api.call);
  const setup = { ...wired, ...collection(api, wired.call) };
  return {
    ...setup,
    attempt: () => setup.flow.getState() as Attempt,
    bad: (spoil: Spoil, times = 1) =>
      setup.spoil(`/${api.attempt?.attemptId}`, spoil, { method: 'GET', times }),
  };
}

describe('a read of a collection that cannot be used (MDA-060)', () => {
  it.each(BAD_ATTEMPTS)('%s, after a lost QR answer: nothing is released', async (_, spoil) => {
    const { api, flow, verify, everyWayOut, tick, timer, attempt, bad, left } = counter();
    await verify();
    api.fail('qr', 'after');
    await flow.issueQr();
    const lost = attempt();
    expect(lost).toMatchObject({ attempt: { status: 'reserved' }, unconfirmed: 'qr' });
    bad(spoil, 3);
    for (let round = 0; round < 3; round += 1) {
      await tick();
      expect(attempt()).toEqual(lost);
      expect(collectionCanClose(attempt())).toBe(false);
      everyWayOut();
      expect(attempt()).toEqual(lost);
      expect(timer()).not.toBeNull();
    }
    expect(left()).toBe(0);
    // A valid read brings the attempt up to date; the command is still the one that was sent.
    await tick();
    expect(attempt()).toMatchObject({ attempt: { status: 'qr_issued' }, unconfirmed: 'qr' });
    await flow.retry();
    expect(new Set(api.keys('qr')).size).toBe(1);
    expect(attempt()).toMatchObject({ unconfirmed: null, qrLost: true });
    await flow.issueQr();
    api.change({ status: 'confirmed', qrExpiresAt: null });
    await tick();
    expect(attempt()).toMatchObject({ attempt: { status: 'confirmed' } });
    flow.back();
    expect(flow.getState().kind).toBe('closed');
    expect(api.effects).toEqual(['verify', 'qr', 'qr']);
  });

  it.each(['cancel', 'report'] as const)(
    'after a lost %s answer: held, then settled by a valid read',
    async (lost) => {
      const { api, flow, verify, everyWayOut, tick, attempt, bad } = counter();
      await verify();
      await flow.issueQr();
      api.fail(lost, 'after');
      await (lost === 'cancel' ? flow.cancel() : flow.reportHandover());
      const before = attempt();
      bad(() => '{}', 2);
      await tick();
      await tick();
      everyWayOut();
      expect(attempt()).toEqual(before);
      expect(before.unconfirmed).toBe(lost);
      await tick();
      expect(attempt()).toMatchObject({
        attempt: { status: lost === 'cancel' ? 'cancelled' : 'handover_review' },
        unconfirmed: null,
      });
      expect(api.keys(lost)).toHaveLength(1);
    },
  );

  it.each(BAD_ATTEMPTS)('%s, with nothing unanswered: the QR stays on screen', async (_, spoil) => {
    const { flow, verify, tick, attempt, bad } = counter();
    await verify();
    await flow.issueQr();
    const before = attempt();
    expect(before.qr).not.toBeNull();
    bad(spoil);
    await tick();
    expect(attempt()).toEqual(before);
    flow.close();
    expect(flow.getState().kind).toBe('attempt');
  });

  it.each([
    ['confirmed', 'customer_confirmed'],
    ['cancelled', 'cancelled'],
    ['expired', 'reservation_expired'],
    ['expired', 'qr_expired'],
    ['handover_review', null],
    ['review_closed', 'reward_paused'],
  ] as const)('a valid %s (%s) is still accepted', async (status, endReason) => {
    const { api, flow, verify, tick, attempt } = counter();
    await verify();
    await flow.issueQr();
    api.change({ status, endReason, qrExpiresAt: null, canReissue: status === 'expired' });
    await tick();
    expect(attempt()).toMatchObject({ attempt: { status, endReason }, qr: null });
    expect(collectionCanClose(attempt())).toBe(true);
  });

  it('a read overtaken by a newer one, across the background, changes nothing', async () => {
    const { api, flow, verify, tick, attempt } = counter();
    await verify();
    await flow.issueQr();
    const older = api.hold('read');
    await tick();
    await older.reached;
    flow.setForeground(false);
    flow.setForeground(true);
    api.change({ status: 'confirmed', qrExpiresAt: null });
    await tick();
    expect(attempt().attempt.status).toBe('confirmed');
    older.release();
    await flush();
    expect(attempt().attempt.status).toBe('confirmed');
  });

  it('a read sent while a command was on its way does not undo that command', async () => {
    const { api, flow, verify, tick, attempt } = counter();
    await verify();
    await flow.issueQr();
    const command = api.hold('cancel');
    const sending = flow.cancel();
    await command.reached;
    flow.setForeground(true);
    const read = api.hold('read');
    await tick();
    await read.reached;
    command.release();
    await sending;
    expect(attempt().attempt.status).toBe('cancelled');
    read.release();
    await flush();
    expect(attempt().attempt.status).toBe('cancelled');
  });

  it('a late read of an earlier attempt, or after sign-out, changes nothing', async () => {
    const { api, flow, verify, tick, attempt } = counter();
    await verify();
    await flow.issueQr();
    const late = api.hold('read');
    await tick();
    await late.reached;
    await flow.cancel();
    flow.close();
    api.codes.add('GHJKLM');
    await verify('GHJKLM');
    api.change({ attemptId: OTHER });
    late.release();
    await flush();
    expect(attempt()).toMatchObject({ attempt: { status: 'reserved' } });

    const after = api.hold('read');
    await tick();
    await after.reached;
    const shown = attempt();
    flow.dispose();
    after.release();
    await flush();
    expect(attempt()).toEqual(shown);
  });
});

describe('a reward command whose successful answer cannot be used', () => {
  it.each([
    ...BAD_ATTEMPTS.filter(([name]) => name !== 'another attempt'),
    ['another shop', patched({ shopId: 's2' })],
  ] as [string, Spoil][])(
    'a verification with %s: held, and Try again makes one reservation',
    async (_, spoil) => {
      const { api, flow, verify, everyWayOut, spoil: next } = counter();
      next('/reward-collections', spoil);
      await verify();
      const lost = flow.getState();
      expect(lost).toMatchObject({ kind: 'entry', unconfirmed: true, code: 'ABCDEF' });
      everyWayOut();
      expect(flow.getState()).toEqual(lost);
      await flow.retry();
      const [first, second] = posts(api, '/reward-collections');
      expect(second).toEqual(first);
      expect(api.effects).toEqual(['verify']);
      expect(flow.getState()).toMatchObject({ kind: 'attempt', attempt: { status: 'reserved' } });
    },
  );

  const STILL_OPEN: [string, Spoil] = [
    'the attempt as it was before',
    patched({ status: 'reserved', qr: null }),
  ];
  it.each(
    (['qr', 'cancel', 'report'] as const).flatMap((command) =>
      [
        ...BAD_ATTEMPTS,
        STILL_OPEN,
        ...(command === 'qr'
          ? [['no QR field', without('qr')] as [string, Spoil], ...BAD_LINKS, ...MISREAD_LINKS]
          : []),
      ].map(([name, spoil]) => [command, name, spoil] as const),
    ),
  )('%s with %s: the command is kept and recorded once', async (command, _, spoil) => {
    const { api, flow, verify, everyWayOut, attempt, spoil: next } = counter();
    await verify();
    if (command === 'report') await flow.issueQr();
    const end = { qr: '/qr', cancel: '/cancel', report: '/handover-report' }[command];
    next(end, spoil);
    await { qr: flow.issueQr, cancel: flow.cancel, report: flow.reportHandover }[command]();
    const lost = attempt();
    expect(lost).toMatchObject({ unconfirmed: command, busy: null });
    everyWayOut();
    expect(attempt()).toEqual(lost);
    await flow.retry();
    expect(new Set(api.keys(command)).size).toBe(1);
    expect(attempt()).toMatchObject({ unconfirmed: null, error: null });
    expect(api.effects.filter((effect) => effect === command)).toHaveLength(1);
  });
});

describe('the shop and the state of a sale (decision 65C)', () => {
  it('a purchase waiting for its scan is not left on the word of an answer that contradicts itself', async () => {
    const { api, flow, sale, spoil } = shop();
    api.add({ status: 'issued', version: 1 });
    await flow.show(saleId(1));
    const before = sale();
    expect(checkoutCanLeave(before)).toBe(false);
    spoil(`/${saleId(1)}`, alteredSale({ status: 'issued', releasesCashier: true }), { method: 'GET' });
    flow.pause();
    flow.resumeVisible();
    await flush();
    expect(sale().sale).toEqual(before.sale);
    expect(checkoutCanLeave(flow.getState())).toBe(false);
    flow.back();
    flow.leave();
    flow.done();
    expect(flow.getState().kind).toBe('sale');
    // The scan itself does release the cashier.
    api.change(saleId(1), { status: 'scanned' });
    flow.pause();
    flow.resumeVisible();
    await flush();
    expect(checkoutCanLeave(flow.getState())).toBe(true);
    flow.back();
    expect(flow.getState().kind).toBe('closed');
  });

  it.each([
    ['issued', 'open', false],
    ['editing', 'none', false],
    ['qr_expired', 'open', false],
    ['scanned', 'open', false],
    ['scanned', 'closed_without_offer', true],
    ['parked', 'open', true],
    ['approved', 'approved', false],
    ['claimed', 'none', true],
    ['settled', 'settled', true],
    ['voided', 'released', true],
    ['expired', 'lapsed', true],
  ] as const)('%s, offer %s: read as it is, released %s', async (status, offerStatus, releases) => {
    const { api, flow, sale } = shop();
    api.add({ status, offerStatus, version: 4 });
    await flow.show(saleId(1));
    expect(sale()).toMatchObject({ kind: 'sale', sale: { status, releasesCashier: releases } });
    flow.back();
    expect(flow.getState().kind).toBe(releases ? 'closed' : 'sale');
  });

  it('a sale of another shop never opens, and the right one does afterwards', async () => {
    const { api, flow, spoil } = shop();
    api.add({ ...START['confirm-paid'], version: 4 });
    await flow.openReconciliation();
    const foreign = { shopId: 's2', reference: 'WXYZ2345' };
    spoil(`/${saleId(1)}`, alteredSale(foreign), { method: 'GET' });
    await flow.show(saleId(1));
    expect(flow.getState()).toMatchObject({ kind: 'list', error: { code: 'network' } });
    expect(JSON.stringify(flow.getState())).not.toContain('WXYZ2345');
    await flow.show(saleId(1));
    expect(flow.getState()).toMatchObject({ kind: 'sale', sale: { shopId: 's1' }, error: null });
  });

  it('another shop’s answers settle no payment, whichever way they come', async () => {
    const waits: (() => void)[] = [];
    const { api, flow, sale, spoil, left } = shop({
      sleep: () => new Promise((resolve) => waits.push(resolve)),
    });
    api.add({ ...START['confirm-paid'], version: 4 });
    await flow.show(saleId(1));
    const foreign = alteredSale({ shopId: 's2' });
    spoil('/confirm-paid', foreign, { times: 2 });
    spoil(`/${saleId(1)}`, foreign, { method: 'GET', times: 2 });
    spoil('/status', foreign, { method: 'GET' });
    api.polls = 1;
    await flow.confirmPaid('R-1', '');
    await flush();
    const held = { sale: { shopId: 's1', status: 'approved' }, uncertain: { command: 'confirm-paid' } };
    expect(sale()).toMatchObject(held);
    const request = sale().uncertain;
    await flow.retry();
    await flush();
    expect(sale()).toMatchObject(held);
    expect(sale().uncertain).toEqual(request);
    expect(left()).toBe(0);
    expect(checkoutCanLeave(flow.getState())).toBe(false);
    // Nothing was sent that nobody pressed.
    expect(posts(api, '/confirm-paid')).toHaveLength(2);
    await flow.retry();
    expect(sale()).toMatchObject({ sale: { shopId: 's1', status: 'settled' }, uncertain: null });
    expect(new Set(posts(api, '/confirm-paid').map((sent) => JSON.stringify(sent))).size).toBe(1);
    expect(api.effects).toEqual([`confirm-paid ${saleId(1)}`]);
  });

  it('after a change of shop, a late or misdirected answer of the last shop changes nothing', async () => {
    const unresolved = new Map();
    const api = new FakeSales();
    const wired = wire(api.call);
    const at = (shopId: string) => checkout(api, { shopId, unresolved, call: wired.call });
    api.add({ ...START['confirm-paid'], version: 4 });
    api.add({ ...START['confirm-paid'], id: saleId(2), shopId: 's2', reference: 'WXYZ2345', version: 4 });
    const first = at('s1');
    await first.flow.show(saleId(1));
    const late = api.hold('confirm-paid');
    const paying = first.flow.confirmPaid('R-1', '');
    await late.reached;
    first.flow.close();

    const second = at('s2');
    // The other shop's sale, asked for here by mistake, is not this shop's.
    await second.flow.openParked();
    await second.flow.show(saleId(1));
    expect(second.flow.getState()).toMatchObject({ kind: 'list', error: { code: 'network' } });
    await second.flow.show(saleId(2));
    const shown = second.flow.getState();
    late.release();
    await paying;
    await flush();
    expect(second.flow.getState()).toEqual(shown);
    expect(api.effects).toEqual([`confirm-paid ${saleId(1)}`]);
  });
});
