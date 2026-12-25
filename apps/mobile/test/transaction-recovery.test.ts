import { describe, expect, it } from 'vitest';
import {
  checkoutCanLeave,
  createCheckoutFlow,
  purchaseFormChanged,
  type CheckoutState,
  type SentCommand,
} from '../src/checkout-flow';
import { collectionCanClose, createCollectionFlow, noteWritten } from '../src/collection-flow';
import { createCustomerFlow, reportChanged } from '../src/customer-flow';
import { flush } from './support/controls';
import { FakeCollections } from './support/fake-collections';
import { FakeSales, NOW } from './support/fake-sales';

/**
 * Owner decision 65A: a purchase, a correction or a reward command without a definite answer is never
 * abandoned, edited or replaced, by any action of the flow, and what counts as unsaved input. These call
 * the flows directly, as a control that forgot to be disabled would; the servers are fakes that apply a
 * key once. The rendered controls: component/transaction-recovery.test.tsx. The real API and database:
 * transaction-recovery.int.test.ts.
 */
const PROGRAMS = [
  { programId: 'p1', input: { kind: 'item_quantity' as const, reuseKey: 'item:Cup' } },
  { programId: 'p2', input: { kind: 'eligible_spend' as const, currency: 'USD' as const } },
];
type Form = Extract<CheckoutState, { kind: 'form' }>;
type Sale = Extract<CheckoutState, { kind: 'sale' }>;

function checkout(
  api = new FakeSales(),
  options: { shopId?: string; unresolved?: Map<string, SentCommand> } = {},
) {
  let id = 0;
  let locale: 'en' | 'ar' = 'en';
  const flow = createCheckoutFlow({
    call: api.call,
    shopId: options.shopId ?? 's1',
    programs: PROGRAMS as never,
    locale: () => locale,
    newId: () => `${options.shopId ?? 'op'}-${(id += 1)}`,
    sleep: () => new Promise(() => undefined),
    now: () => Date.parse(NOW),
    ...(options.unresolved ? { unresolved: options.unresolved } : {}),
  });
  const type = (quantity: string) => flow.setField((fields) => ({ ...fields, programs: { p1: quantity } }));
  return {
    api,
    flow,
    type,
    speak: (next: 'en' | 'ar') => (locale = next),
    form: () => flow.getState() as Form,
    sale: () => flow.getState() as Sale,
    /** Every action that could leave the form, change it or start something else. */
    everyWayOut: async () => {
      flow.back();
      flow.leave();
      flow.done();
      type('7');
      flow.setField((fields) => ({ ...fields, offerId: 'other', receiptReference: 'R-7' }));
      flow.open('p2');
      await Promise.all([
        flow.show('sale-1'),
        flow.openParked(),
        flow.openReconciliation(),
        flow.reloadList(),
      ]);
      await Promise.all([flow.edit(), flow.regenerate(), flow.voidSale('bill_cancelled'), flow.retry()]);
      flow.pause();
      flow.resumeVisible();
      await flush();
    },
  };
}
const creations = (api: FakeSales) => api.effects.filter((effect) => effect.startsWith('create'));

describe('an unanswered purchase (MDA-056)', () => {
  it('while it is sent, nothing leaves, changes or repeats it', async () => {
    const { api, flow, type, form, sale, everyWayOut } = checkout();
    flow.open('p1');
    type('2');
    const held = api.hold('create');
    const sending = flow.submit();
    await held.reached;
    await everyWayOut();
    await flow.submit();
    expect(form()).toMatchObject({
      kind: 'form',
      busy: true,
      programId: 'p1',
      fields: { programs: { p1: '2' } },
    });
    held.release();
    await sending;
    expect(sale().sale.id).toBe('sale-1');
    expect(api.keys('create')).toHaveLength(1);
    expect(creations(api)).toEqual(['create sale-1']);
  });

  it.each(['before', 'after'] as const)(
    'lost %s it was recorded: nothing leaves or changes it, and Try again records one purchase',
    async (when) => {
      const { api, flow, type, form, sale, everyWayOut } = checkout();
      flow.open('p1');
      type('2');
      api.fail('create', when);
      await flow.submit();
      const lost = form();
      expect(lost).toMatchObject({ unconfirmed: true, busy: false });
      await everyWayOut();
      expect(form()).toEqual(lost);
      expect(checkoutCanLeave(form())).toBe(false);
      const [first] = api.requests.filter(({ method }) => method === 'POST');
      await flow.submit();
      const again = api.requests.filter(({ path }) => path.endsWith('/sales'));
      expect(again).toHaveLength(2);
      expect(again[1]).toEqual(first);
      expect(creations(api)).toEqual(['create sale-1']);
      expect(sale().sale).toMatchObject({ id: 'sale-1', status: 'issued' });
      // Answered: a QR is on screen, also when the first answer that carried it was lost.
      expect(sale().qr).not.toBeNull();
    },
  );

  it.each([
    ['too many attempts', { code: 'rate_limited', status: 429 }],
    ['a session to renew', { code: 'unauthenticated', status: 401 }],
    ['a server error', { code: 'internal_error', status: 503 }],
    ['silence', 'before'],
  ] as const)('%s answering Try again says nothing about the first sending', async (_, failure) => {
    const { api, flow, type, form } = checkout();
    flow.open('p1');
    type('2');
    api.fail('create', 'after');
    api.fail('create', failure);
    await flow.submit();
    await flow.submit();
    expect(form()).toMatchObject({ unconfirmed: true, busy: false });
    flow.leave();
    type('3');
    await flow.submit();
    expect(new Set(api.keys('create')).size).toBe(1);
    expect(creations(api)).toEqual(['create sale-1']);
  });

  it('a refusal ends it: the form may be corrected, sent as a new purchase, or left', async () => {
    const { api, flow, type, form } = checkout();
    flow.open('p1');
    type('2');
    api.fail('create', 'before');
    api.fail('create', { code: 'offer_unavailable', status: 409 });
    await flow.submit();
    await flow.submit();
    expect(form()).toMatchObject({ unconfirmed: false, error: { code: 'offer_unavailable' } });
    type('3');
    await flow.submit();
    expect(api.keys('create')).toEqual(['op-1', 'op-1', 'op-2']);
    expect(creations(api)).toEqual(['create sale-1']);
  });

  it('a first request that was never judged is not pending', async () => {
    const { api, flow, type, form } = checkout();
    flow.open('p1');
    type('2');
    api.fail('create', { code: 'rate_limited', status: 429 });
    await flow.submit();
    expect(form()).toMatchObject({ unconfirmed: false });
    flow.leave();
    expect(flow.getState().kind).toBe('closed');
  });

  it('a language switch between the sendings changes neither the amount nor the identity', async () => {
    const { api, flow, speak } = checkout();
    flow.open('p2');
    flow.setField((fields) => ({ ...fields, programs: { p2: '4.50' } }));
    api.fail('create', 'after');
    await flow.submit();
    speak('ar');
    await flow.submit();
    const [first, again] = api.requests.filter(({ path }) => path.endsWith('/sales'));
    expect(first?.body).toMatchObject({ programs: [{ programId: 'p2', eligibleSpendMinor: 450 }] });
    expect(again).toEqual(first);
    expect(creations(api)).toHaveLength(1);
    expect(flow.getState().kind).toBe('sale');
  });

  it('sign-out ends it at once: the late answer shows nothing, and the next person starts with nothing', async () => {
    const { api, flow, type } = checkout();
    flow.open('p1');
    type('2');
    const held = api.hold('create');
    const sending = flow.submit();
    await held.reached;
    flow.close();
    held.release();
    await sending;
    expect(flow.getState().kind).toBe('form');
    const next = checkout(api);
    expect(next.flow.getState()).toEqual({ kind: 'closed' });
    next.flow.open('p1');
    expect(next.form()).toMatchObject({ unconfirmed: false, fields: { programs: {} } });
    expect(api.keys('create')).toHaveLength(1);
  });
});

describe('an unanswered correction (MDA-056)', () => {
  const correcting = async () => {
    const setup = checkout();
    setup.flow.open('p1');
    setup.type('2');
    await setup.flow.submit();
    await setup.flow.edit();
    setup.type('4');
    return setup;
  };

  it.each(['before', 'after'] as const)(
    'lost %s it was recorded: held as sent, and Try again corrects the same sale once',
    async (when) => {
      const { api, flow, form, sale, everyWayOut } = await correcting();
      api.fail('qr', when);
      await flow.submit();
      const lost = form();
      expect(lost).toMatchObject({
        unconfirmed: true,
        editing: { id: 'sale-1' },
        fields: { programs: { p1: '4' } },
      });
      await everyWayOut();
      expect(form()).toEqual(lost);
      await flow.submit();
      expect(api.keys('qr')[0]).toBe(api.keys('qr')[1]);
      expect(api.effects.slice(0, 3)).toEqual(['create sale-1', 'edit sale-1', 'qr sale-1']);
      // A lost QR cannot be shown again: one more, deliberate, issue replaced it.
      expect(api.effects.slice(3)).toEqual(when === 'after' ? ['qr sale-1'] : []);
      expect(sale()).toMatchObject({ sale: { id: 'sale-1', status: 'issued' }, uncertain: null });
      expect(sale().qr).not.toBeNull();
    },
  );

  it('not sent yet: Back keeps it, its own button may leave it, and nothing is recorded', async () => {
    const { api, flow, form } = await correcting();
    flow.back();
    expect(form().editing).toMatchObject({ id: 'sale-1' });
    flow.leave();
    expect(flow.getState().kind).toBe('closed');
    expect(api.effects).toEqual(['create sale-1', 'edit sale-1']);
  });

  it('a lost Edit answer: the sale the server opened can be corrected without another request', async () => {
    const { api, flow, type, form, sale } = checkout();
    flow.open('p1');
    type('2');
    await flow.submit();
    api.fail('edit', 'after');
    await flow.edit();
    expect(sale()).toMatchObject({ sale: { status: 'editing' }, uncertain: null });
    await flow.edit();
    expect(form()).toMatchObject({
      kind: 'form',
      editing: { id: 'sale-1' },
      fields: { programs: { p1: '2' } },
    });
    expect(api.keys('edit')).toHaveLength(1);
    await flow.submit();
    expect(api.effects).toEqual(['create sale-1', 'edit sale-1', 'qr sale-1']);
  });
});

describe('an unanswered payment', () => {
  const approved = { status: 'approved', offerStatus: 'approved', version: 4 } as const;

  it('keeps its identity through shift close, another purchase, a language and a shop change', async () => {
    const api = new FakeSales();
    api.add(approved);
    const unresolved = new Map<string, SentCommand>();
    const first = checkout(api, { shopId: 's1', unresolved });
    await first.flow.openReconciliation();
    await first.flow.show('sale-1');
    api.fail('confirm-paid', 'before');
    await first.flow.confirmPaid('R-1', 'T-1');
    first.flow.done();
    await flush();
    await first.flow.show('sale-1');
    expect(first.sale().uncertain).toMatchObject({ command: 'confirm-paid', key: 's1-1' });
    first.flow.done();
    await flush();
    first.flow.leave();
    // Another purchase, answered and finished.
    first.flow.open('p1');
    first.type('2');
    await first.flow.submit();
    api.change('sale-2', { status: 'claimed' });
    first.flow.pause();
    first.flow.resumeVisible();
    await flush();
    first.flow.done();
    first.speak('ar');
    // Another shop of the same cashier, then back: each shop shown has its own flow.
    first.flow.close();
    const second = checkout(api, { shopId: 's2', unresolved });
    await second.flow.openReconciliation();
    second.flow.close();
    const back = checkout(api, { shopId: 's1b', unresolved });
    await back.flow.openReconciliation();
    await back.flow.show('sale-1');
    expect(back.sale().uncertain).toMatchObject({ command: 'confirm-paid', key: 's1-1' });
    await back.flow.confirmPaid('R-2', '');
    expect(api.keys('confirm-paid')).toEqual(['s1-1', 's1-1']);
    expect(api.effects.filter((effect) => effect.startsWith('confirm'))).toEqual(['confirm-paid sale-1']);
    expect(back.sale()).toMatchObject({ sale: { status: 'settled' }, uncertain: null });
    expect(unresolved.size).toBe(0);
  });

  it('is settled before anything else is done to its sale', async () => {
    const { api, flow, sale } = checkout();
    api.add(approved);
    await flow.show('sale-1');
    api.fail('confirm-paid', 'before');
    await flow.confirmPaid('R-1', '');
    await flow.voidSale('payment_failed');
    await flow.finishWithoutOffer();
    expect(api.writes).toBe(1);
    api.fail('confirm-paid', { code: 'rate_limited', status: 429 });
    await flow.retry();
    expect(sale()).toMatchObject({ uncertain: { command: 'confirm-paid' }, error: { code: 'rate_limited' } });
    await flow.retry();
    expect(new Set(api.keys('confirm-paid')).size).toBe(1);
    expect(api.effects).toEqual(['confirm-paid sale-1']);
  });

  it('is not inherited: without the panel’s map, as after a new sign-in, there is nothing pending', async () => {
    const api = new FakeSales();
    api.add(approved);
    const first = checkout(api);
    await first.flow.show('sale-1');
    api.fail('confirm-paid', 'before');
    await first.flow.confirmPaid('', '');
    first.flow.close();
    const next = checkout(api);
    await next.flow.show('sale-1');
    expect(next.sale().uncertain).toBeNull();
  });
});

function collection(api = new FakeCollections()) {
  let id = 0;
  let time = Date.parse(NOW);
  let timer: { run: () => void; ms: number } | null = null;
  const flow = createCollectionFlow({
    call: api.call,
    shopId: 's1',
    newId: () => `key-${(id += 1)}`,
    now: () => time,
    setTimer: (run, ms) => (timer = { run, ms }),
    clearTimer: () => (timer = null),
  });
  const verify = async (code = 'ABCDEF') => {
    flow.open('p1');
    flow.setCode(code);
    await flow.verify();
  };
  return {
    api,
    flow,
    verify,
    timer: () => timer,
    /** Lets the next read run, `ms` later. */
    async tick() {
      const next = timer as { run: () => void; ms: number } | null;
      timer = null;
      time += next?.ms ?? 0;
      next?.run();
      await flush();
    },
    everyWayOut() {
      flow.back();
      flow.close();
      flow.open('p2');
      flow.setCode('ZZZZZZ');
      flow.setForeground(false);
      flow.setForeground(true);
    },
  };
}

describe('an unanswered verification (MDA-057)', () => {
  it.each(['before', 'after'] as const)(
    'lost %s it was recorded: held as sent, and Try again makes one reservation',
    async (when) => {
      const { api, flow, verify, everyWayOut } = collection();
      api.fail('verify', when);
      await verify();
      const lost = flow.getState();
      expect(lost).toMatchObject({ kind: 'entry', code: 'ABCDEF', unconfirmed: true });
      everyWayOut();
      expect(flow.getState()).toEqual(lost);
      await flow.retry();
      expect(api.sent('verify').map(({ key, body }) => [key, body])).toEqual([
        ['key-1', { code: 'ABCDEF' }],
        ['key-1', { code: 'ABCDEF' }],
      ]);
      expect(api.effects).toEqual(['verify']);
      expect(flow.getState()).toMatchObject({ kind: 'attempt', attempt: { status: 'reserved' } });
    },
  );

  it('while it is sent, nothing leaves, changes or repeats it', async () => {
    const { api, flow, everyWayOut } = collection();
    const held = api.hold('verify');
    flow.open('p1');
    flow.setCode('ABCDEF');
    const sending = flow.verify();
    await held.reached;
    everyWayOut();
    await flow.verify();
    expect(flow.getState()).toMatchObject({ kind: 'entry', programId: 'p1', code: 'ABCDEF', busy: true });
    held.release();
    await sending;
    expect(api.keys('verify')).toEqual(['key-1']);
  });

  it.each([
    [{ code: 'rate_limited', status: 429 }, true],
    [{ code: 'unauthenticated', status: 401 }, true],
    [{ code: 'reward_code_invalid', status: 404 }, false],
  ] as const)('Try again answered %o: still unknown %s', async (failure, unknown) => {
    const { api, flow, verify } = collection();
    api.fail('verify', 'before');
    api.fail('verify', failure);
    await verify();
    await flow.verify();
    expect(flow.getState()).toMatchObject({ unconfirmed: unknown, error: { code: failure.code } });
    flow.close();
    expect(flow.getState().kind).toBe(unknown ? 'entry' : 'closed');
  });

  it('a request that is never answered is lost after its deadline, not on its way for ever', async () => {
    const flow = createCollectionFlow({
      call: () => new Promise(() => undefined),
      shopId: 's1',
      deadlineMs: 5,
    });
    flow.open('p1');
    flow.setCode('ABCDEF');
    await flow.verify();
    expect(flow.getState()).toMatchObject({ kind: 'entry', busy: false, unconfirmed: true });
    flow.dispose();
  });

  it('sign-out ends it at once, and its late answer shows nothing', async () => {
    const { api, flow } = collection();
    const held = api.hold('verify');
    flow.open('p1');
    flow.setCode('ABCDEF');
    const sending = flow.verify();
    await held.reached;
    flow.dispose();
    held.release();
    await sending;
    expect(flow.getState()).toMatchObject({ kind: 'entry', busy: true });
    expect(collection(api).flow.getState()).toEqual({ kind: 'closed' });
  });
});

describe('a reward being handed over', () => {
  it('reserved, or with its QR shown, it is left only by cancelling', async () => {
    const { api, flow, verify, everyWayOut } = collection();
    await verify();
    everyWayOut();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', attempt: { status: 'reserved' } });
    await flow.issueQr();
    everyWayOut();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', attempt: { status: 'qr_issued' } });
    await flow.cancel();
    expect(collectionCanClose(flow.getState())).toBe(true);
    flow.close();
    expect(flow.getState().kind).toBe('closed');
    // Nothing was cancelled or released except by the cashier's own Cancel.
    expect(api.effects).toEqual(['verify', 'qr', 'cancel']);
  });

  it('a reservation that ended is read again when its time is up, and may then be left', async () => {
    const { api, flow, verify, timer, tick } = collection();
    await verify();
    expect(timer()?.ms).toBe(600_000);
    api.change({ status: 'expired', endReason: 'reservation_expired', canReissue: true });
    await tick();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', attempt: { status: 'expired' } });
    flow.back();
    expect(flow.getState().kind).toBe('closed');
    expect(api.effects).toEqual(['verify']);
  });

  it.each(['qr', 'cancel', 'report'] as const)(
    'a lost %s answer holds the screen; no other command replaces it',
    async (lost) => {
      const { api, flow, verify, everyWayOut } = collection();
      await verify();
      if (lost === 'report') await flow.issueQr();
      const send = { qr: flow.issueQr, cancel: flow.cancel, report: flow.reportHandover };
      api.fail(lost, 'after');
      await send[lost]();
      const before = api.requests.length;
      everyWayOut();
      for (const name of ['qr', 'cancel', 'report'] as const) if (name !== lost) await send[name]();
      expect(api.requests).toHaveLength(before);
      expect(flow.getState()).toMatchObject({ kind: 'attempt', unconfirmed: lost });
      await flow.retry();
      expect(new Set(api.keys(lost)).size).toBe(1);
      expect(flow.getState()).toMatchObject({ unconfirmed: null, error: null });
      expect(api.effects.filter((effect) => effect === lost)).toHaveLength(1);
      if (lost !== 'qr') return;
      // The lost QR cannot be shown again: a fresh one is a new, deliberate request.
      expect(flow.getState()).toMatchObject({ qrLost: true, qr: null });
      await flow.issueQr();
      expect(new Set(api.keys('qr')).size).toBe(2);
      expect(flow.getState()).toMatchObject({ qr: { url: expect.any(String) } });
    },
  );

  it('a refused command shows what the attempt became, so that it never holds the screen', async () => {
    const { api, flow, verify } = collection();
    await verify();
    await flow.issueQr();
    api.change({ status: 'confirmed' });
    await flow.cancel();
    expect(flow.getState()).toMatchObject({
      attempt: { status: 'confirmed' },
      error: { code: 'collection_closed' },
    });
    flow.back();
    expect(flow.getState().kind).toBe('closed');
  });

  it('a customer’s confirmation read meanwhile settles an unanswered command', async () => {
    const { api, flow, verify, tick } = collection();
    await verify();
    await flow.issueQr();
    api.fail('cancel', 'before');
    await flow.cancel();
    api.change({ status: 'confirmed' });
    await tick();
    expect(flow.getState()).toMatchObject({
      attempt: { status: 'confirmed' },
      unconfirmed: null,
      error: null,
    });
    expect(collectionCanClose(flow.getState())).toBe(true);
  });

  it('after its QR lapsed: Back stays, the button leaves, and a written note counts as unsaved', async () => {
    const { api, flow, verify, tick } = collection();
    await verify();
    await flow.issueQr();
    api.change({ status: 'expired', endReason: 'qr_expired', canReissue: true });
    await tick();
    flow.back();
    expect(flow.getState().kind).toBe('attempt');
    expect(noteWritten(flow.getState())).toBe(false);
    flow.setNote('   ');
    expect(noteWritten(flow.getState())).toBe(false);
    flow.setNote('Left at 5');
    expect(noteWritten(flow.getState())).toBe(true);
    flow.close();
    expect(flow.getState().kind).toBe('closed');
  });
});

describe('what counts as unsaved input', () => {
  it('a purchase: any difference from the form as it opened, and none once it is undone', () => {
    const { flow, type, form } = checkout();
    flow.open('p1');
    expect(purchaseFormChanged(form())).toBe(false);
    for (const [change, undo] of [
      [() => type('2'), () => type(' ')],
      [
        () => flow.setField((fields) => ({ ...fields, transactionSpend: { USD: '5' } })),
        () => flow.setField((fields) => ({ ...fields, transactionSpend: { USD: '' } })),
      ],
      [
        () => flow.setField((fields) => ({ ...fields, offerId: 'o1' })),
        () => flow.setField((fields) => ({ ...fields, offerId: null })),
      ],
      [
        () => flow.setField((fields) => ({ ...fields, receiptReference: 'R-1' })),
        () => flow.setField((fields) => ({ ...fields, receiptReference: '' })),
      ],
    ] as const) {
      change();
      expect(purchaseFormChanged(form())).toBe(true);
      undo();
      expect(purchaseFormChanged(form())).toBe(false);
    }
  });

  it('a correction starts from the sale it corrects', async () => {
    const { flow, type, form } = checkout();
    flow.open('p1');
    type('2');
    await flow.submit();
    await flow.edit();
    expect(purchaseFormChanged(form())).toBe(false);
    type('3');
    expect(purchaseFormChanged(form())).toBe(true);
    type('2');
    expect(purchaseFormChanged(form())).toBe(false);
  });

  it('a report starts from its first shop and no words', async () => {
    const shops = [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ];
    const flow = createCustomerFlow({
      call: (async () => ({ id: 'r1', state: 'available', shops, cases: [] })) as never,
    });
    await flow.openReward('r1');
    flow.openComplaintForm();
    const changed = () => reportChanged(flow.getState());
    expect(changed()).toBe(false);
    flow.setForm({ shopId: 'b' });
    expect(changed()).toBe(true);
    flow.setForm({ shopId: 'a', description: '  ' });
    expect(changed()).toBe(false);
    flow.setForm({ description: 'Refused' });
    expect(changed()).toBe(true);
  });
});
