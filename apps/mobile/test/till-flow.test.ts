import { describe, expect, it } from 'vitest';
import { checkoutBack, createCheckoutFlow, type CheckoutState, type TillProgram } from '../src/checkout-flow';
import { gate } from './support/controls';
import { FakeSales, NOW, OFFER, previewOf, saleId } from './support/fake-sales';

/**
 * Owner decision 89, Stage D1: the review before the QR, the customer who will not scan, and the way back to the
 * programs after a scan. What may never happen twice or be lost: transaction-recovery.test.ts.
 */
const PROGRAMS: TillProgram[] = [
  { programId: 'p1', input: { kind: 'item_quantity', qualifyingItem: 'Cup', reuseKey: 'cup' } },
  { programId: 'p2', input: { kind: 'eligible_spend', currency: 'USD' } },
  { programId: 'p3', input: { kind: 'item_quantity', qualifyingItem: 'Cup', reuseKey: 'cup' } },
  { programId: 'visits', input: { kind: 'transaction_spend', currency: 'USD' } },
];
const flush = async () => {
  for (let n = 0; n < 20; n += 1) await Promise.resolve();
};

function till({ programs = PROGRAMS, locale = 'en' as 'en' | 'ar' } = {}) {
  const sales = new FakeSales();
  const spoken = { locale };
  const outdated = { times: 0 };
  let id = 0;
  const flow = createCheckoutFlow({
    call: sales.call,
    shopId: 's1',
    programs: () => programs,
    onOutdated: () => void (outdated.times += 1),
    locale: () => spoken.locale,
    newId: () => `key-${(id += 1)}`,
    sleep: () => new Promise(() => undefined),
    now: () => Date.parse(NOW),
  });
  const form = () => flow.getState() as Extract<CheckoutState, { kind: 'form' }>;
  const type = (values: Record<string, string>) =>
    flow.setField((fields) => ({ ...fields, programs: { ...fields.programs, ...values } }));
  /** One ordinary purchase with its QR on screen. */
  async function issued() {
    flow.open('p1');
    type({ p1: '2' });
    await flow.review();
    await flow.submit();
    expect(flow.getState()).toMatchObject({ kind: 'sale', sale: { status: 'issued' } });
  }
  /** The server moves the sale, and the app reads it as it does when it returns to the foreground. */
  async function happens(patch: Parameters<FakeSales['change']>[1]) {
    flow.pause();
    sales.change(saleId(1), patch);
    flow.resumeVisible();
    await flush();
  }
  return { sales, flow, form, type, issued, happens, outdated, spoken };
}

describe('the review', () => {
  it('asks about exactly the entered details, creates nothing, and sends them unchanged', async () => {
    const { sales, flow, form, type, spoken } = till();
    flow.open('p2');
    type({ p2: '4.50' });
    await flow.review();
    expect(form()).toMatchObject({
      step: 'review',
      preview: {
        status: 'ready',
        value: { options: [{ programs: [{ programId: 'p2', quantity: 4 }] }] },
      },
    });
    expect(sales.previews).toEqual([
      { currency: 'USD', programs: [{ programId: 'p2', eligibleSpendMinor: 450 }] },
    ]);
    expect(sales.writes).toBe(0);
    // 4.50 is not an amount in Arabic: what was reviewed is sent, not read again.
    spoken.locale = 'ar';
    await flow.submit();
    expect(sales.requests.find(({ method }) => method === 'POST')?.body).toEqual(sales.previews[0]);
  });

  it('refuses a wrong detail where it was typed', async () => {
    const { sales, flow, form, type } = till();
    flow.open('p1');
    type({ p1: '1e3' });
    await flow.review();
    expect(form()).toMatchObject({ step: 'entry', problems: { 'program:p1': 'malformed' } });
    expect(sales.previews).toEqual([]);
  });

  it('a late answer never describes edited details, nor replaces a newer one', async () => {
    const { sales, flow, form, type } = till();
    const slow = gate();
    sales.preview = async (inputs) => {
      await slow.opened;
      return previewOf(inputs);
    };
    flow.open('p1');
    type({ p1: '2' });
    const first = flow.review();
    flow.change();
    expect(form()).toMatchObject({ step: 'entry', preview: null });
    type({ p1: '5' });
    sales.preview = null;
    await flow.review();
    slow.release();
    await first;
    expect(form().preview).toMatchObject({
      status: 'ready',
      value: { options: [{ programs: [{ quantity: 5 }] }] },
    });
    type({ p1: '6' });
    expect(form()).toMatchObject({ step: 'entry', preview: null, reviewed: null });
  });

  it.each<[string, () => unknown]>([
    ['malformed', () => ({ options: 'none' })],
    ['about other details', () => previewOf({ programs: [{ programId: 'p1', itemCount: 9 }] })],
    [
      'lost',
      () => {
        throw { code: 'network' };
      },
    ],
  ])('an answer that is %s is not shown, and the QR can still be generated', async (_, preview) => {
    const { sales, flow, form, type } = till();
    sales.preview = preview;
    flow.open('p1');
    type({ p1: '2' });
    await flow.review();
    expect(form().preview).toMatchObject({ status: 'unavailable', error: { code: 'network' } });
    sales.preview = null;
    await flow.retryPreview();
    expect(form().preview).toMatchObject({ status: 'ready' });
    await flow.submit();
    expect(sales.effects).toEqual([`create ${saleId(1)}`]);
  });

  it('a program the server no longer offers marks the tiles as out of date', async () => {
    const refused = till();
    refused.sales.preview = () => {
      throw { code: 'selection_inputs_invalid', status: 422 };
    };
    refused.flow.open('p1');
    refused.type({ p1: '2' });
    await refused.flow.review();
    expect(refused.form().preview).toMatchObject({ error: { code: 'selection_inputs_invalid' } });
    expect(refused.outdated.times).toBe(1);

    const ended = till();
    ended.sales.preview = () => ({
      automatic: false,
      options: [],
      excluded: [{ programId: 'p1', name: 'Cups', template: 'item_stamp_card', reason: 'expired' }],
      evaluatedAt: NOW,
    });
    ended.flow.open('p1');
    ended.type({ p1: '2' });
    await ended.flow.review();
    expect(ended.form().preview).toMatchObject({ status: 'ready' });
    expect(ended.outdated.times).toBe(1);
  });

  it('Back leads from the review to the details, and then to the programs', async () => {
    const { flow, type } = till();
    flow.open('p1');
    type({ p1: '2' });
    await flow.review();
    expect(checkoutBack(flow.getState())).toBe('entry');
    flow.back();
    expect(flow.getState()).toMatchObject({ step: 'entry', fields: { programs: { p1: '2' } } });
    flow.back();
    expect(flow.getState()).toEqual({ kind: 'closed' });
  });
});

describe('the programs of a purchase', () => {
  it('a program added for the same item starts with its value; one removed takes its value along', () => {
    const { flow, form, type } = till();
    flow.open('p1');
    type({ p1: '2' });
    flow.addProgram('p3');
    flow.addProgram('p3');
    flow.addProgram('unknown');
    expect(form()).toMatchObject({ shown: ['p1', 'p3'], fields: { programs: { p1: '2', p3: '2' } } });
    flow.removeProgram('p1');
    expect(form()).toMatchObject({ shown: ['p3'], fields: { programs: { p3: '2' } } });
    flow.addProgram('visits');
    flow.setField((fields) => ({ ...fields, transactionSpend: { USD: '9' } }));
    flow.removeProgram('visits');
    expect(form().fields.transactionSpend.USD).toBe('');
  });

  it('a correction keeps the value of a program that is no longer on the tiles', async () => {
    const programs: TillProgram[] = [PROGRAMS[0] as TillProgram];
    const { sales, flow, form } = till({ programs });
    sales.add({
      inputs: {
        currency: 'USD',
        programs: [
          { programId: 'p1', itemCount: 2 },
          { programId: 'ended', eligibleSpendMinor: 450 },
        ],
      },
    });
    await flow.show(saleId(1));
    await flow.edit();
    expect(form()).toMatchObject({ shown: ['p1', 'ended'], fields: { programs: { ended: '4.50' } } });
    await flow.submit();
    const sent = sales.requests.find(({ path }) => path.endsWith('/qr'))?.body;
    expect(sent).toMatchObject({
      inputs: { programs: [{ programId: 'p1' }, { programId: 'ended', eligibleSpendMinor: 450 }] },
    });
  });
});

describe('the customer will not scan (D88-F06)', () => {
  it('the server ends the QR first; the sale is neither voided nor paid', async () => {
    const { sales, flow, issued } = till();
    await issued();
    const held = sales.hold('edit');
    const leaving = flow.decline();
    await held.reached;
    await flow.decline();
    flow.leave();
    flow.back();
    expect(flow.getState()).toMatchObject({ kind: 'sale', leaving: true, busy: 'edit' });
    held.release();
    await leaving;
    expect(flow.getState()).toMatchObject({
      kind: 'closed',
      last: { saleId: saleId(1), reference: 'ABCD2345', outcome: 'unscanned' },
    });
    expect(sales.effects).toEqual([`create ${saleId(1)}`, `edit ${saleId(1)}`]);
  });

  it('an unanswered request keeps the cashier, and only the same one is sent again', async () => {
    const { sales, flow, issued } = till();
    await issued();
    sales.fail('edit', 'before');
    await flow.decline();
    flow.leave();
    await flow.decline();
    expect(flow.getState()).toMatchObject({ kind: 'sale', leaving: true, uncertain: { command: 'edit' } });
    expect(sales.keys('edit')).toHaveLength(1);
    await flow.retry();
    expect(flow.getState()).toMatchObject({ kind: 'closed', last: { outcome: 'unscanned' } });
    expect(new Set(sales.keys('edit')).size).toBe(1);
  });

  it('a request the server applied, its answer lost, is found by reading the sale', async () => {
    const { sales, flow, issued } = till();
    await issued();
    sales.fail('edit', 'after');
    await flow.decline();
    expect(flow.getState()).toMatchObject({ kind: 'closed', last: { outcome: 'unscanned' } });
    expect(sales.keys('edit')).toHaveLength(1);
  });

  it('a scan that came first wins: scanned is what is said', async () => {
    const { sales, flow, issued } = till();
    await issued();
    sales.change(saleId(1), { status: 'scanned' });
    await flow.decline();
    expect(flow.getState()).toMatchObject({ kind: 'closed', last: { outcome: 'scanned' } });
    expect(sales.effects).toEqual([`create ${saleId(1)}`]);
  });

  it('a scan that came first with an offer keeps the sale open for it', async () => {
    const { sales, flow, type } = till();
    flow.open('p1');
    type({ p1: '2' });
    flow.setField((fields) => ({ ...fields, offerId: OFFER.id }));
    await flow.submit();
    sales.change(saleId(1), { status: 'scanned' });
    await flow.decline();
    expect(flow.getState()).toMatchObject({
      kind: 'sale',
      leaving: false,
      sale: { status: 'scanned', offerStatus: 'open' },
    });
  });

  it('a QR the server already ended needs no request; the phone’s own clock is not enough', async () => {
    const { sales, flow, issued, happens } = till();
    await issued();
    await happens({ status: 'qr_expired' });
    await flow.decline();
    expect(flow.getState()).toMatchObject({ kind: 'closed', last: { outcome: 'unscanned' } });
    expect(sales.keys('edit')).toEqual([]);
  });

  it('the sale can be opened again, for a fresh QR or a void; a failure says so over the programs', async () => {
    const { sales, flow, issued } = till();
    await issued();
    await flow.decline();
    await flow.show(saleId(9));
    expect(flow.getState()).toMatchObject({ kind: 'closed', last: { busy: false, error: {} } });
    await flow.show(saleId(1));
    expect(flow.getState()).toMatchObject({ kind: 'sale', sale: { status: 'editing' } });
    await flow.voidSale('bill_cancelled');
    expect(sales.effects.at(-1)).toBe(`void ${saleId(1)}`);
    flow.leave();
    expect(flow.getState()).toEqual({ kind: 'closed' });
  });
});

describe('back to the programs after the scan (D88-F02)', () => {
  it.each(['scanned', 'claimed'] as const)('an ordinary purchase that was %s', async (status) => {
    const { flow, issued, happens } = till();
    await issued();
    await happens({ status });
    expect(flow.getState()).toEqual({
      kind: 'closed',
      last: { saleId: saleId(1), reference: 'ABCD2345', outcome: status, busy: false, error: null },
    });
  });

  it('never while an offer waits, or its payment', async () => {
    const { flow, type, happens } = till();
    flow.open('p1');
    type({ p1: '2' });
    flow.setField((fields) => ({ ...fields, offerId: OFFER.id }));
    await flow.submit();
    expect(flow.getState()).toMatchObject({ sale: { status: 'issued', offerStatus: 'open' } });
    await happens({ status: 'scanned' });
    expect(flow.getState()).toMatchObject({ kind: 'sale', sale: { status: 'scanned' } });
    await happens({ status: 'approved' });
    expect(flow.getState()).toMatchObject({ kind: 'sale', sale: { status: 'approved' } });
  });

  it('never from a sale opened on purpose, nor from shift close', async () => {
    const { sales, flow, happens } = till();
    sales.add();
    await flow.show(saleId(1));
    await happens({ status: 'scanned' });
    expect(flow.getState()).toMatchObject({ kind: 'sale', sale: { status: 'scanned' } });
    flow.leave();
    await flow.openReconciliation();
    await flow.show(saleId(1));
    await happens({ status: 'claimed' });
    expect(flow.getState()).toMatchObject({ kind: 'sale', openedFrom: 'reconciliation' });
  });

  it('never while a request is unanswered', async () => {
    const { sales, flow, issued } = till();
    await issued();
    sales.fail('edit', 'before');
    await flow.edit();
    expect(flow.getState()).toMatchObject({ kind: 'sale', uncertain: { command: 'edit' } });
  });
});
