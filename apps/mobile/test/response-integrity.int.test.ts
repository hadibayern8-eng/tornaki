import { describe, expect, it } from 'vitest';
import { DEMO_SHOP } from '../../api/src/demo/checkout-demo.js';
import { waitFor } from '../../../tests/support/integration.js';
import type { CheckoutState } from '../src/checkout-flow';
import {
  cashier,
  claim,
  count,
  hold,
  offerId,
  offersLeft,
  person,
  pool,
  recorded,
  spoil,
  spoilsLeft,
  useRecoveryApi,
  type Persona,
} from './support/recovery-api';
import { collectOnce } from './support/recovery-reward';
import { altered, alteredSale, UNREADABLE, type Spoil } from './support/wire';

/**
 * Owner decision 65B against the real API process and PostgreSQL: the server commits, and its successful
 * answer is spoiled on the way to the app (support/recovery-api.ts), never inside the API. While the
 * outcome is unknown every way out is tried; then the operation is recovered and finished legitimately.
 * What counts is read from the database.
 */
useRecoveryApi();

type Sale = Extract<CheckoutState, { kind: 'sale' }>;
const NOTHING = () => '';
const version = async (id: string) => count('select version as count from sales where id = $1', [id]);

describe('Case A: a purchase is created and its answer spoiled', () => {
  const CASES: [string, Spoil][] = [
    ...UNREADABLE,
    ['a null sale', altered((body) => ({ ...body, sale: null }))],
    ['a sale without its ID', alteredSale({ id: undefined })],
    ['an unknown status', alteredSale({ status: 'paid' })],
    ['no version', alteredSale({ version: null })],
    ['no QR', altered((body) => ({ ...body, qr: undefined }))],
    ['a QR without its token', altered((body) => ({ ...body, qr: { deadline: 'soon' } }))],
  ];

  it.each(CASES)('%s: one purchase, found again under its key', async (_, bad) => {
    const { flow, type, everyWayOut, requests } = await cashier();
    flow.open('');
    type('2');
    spoil('/sales', bad);
    await flow.submit();
    expect((await recorded()).sales).toEqual(['issued']);
    const lost = flow.getState();
    expect(lost).toMatchObject({ kind: 'form', unconfirmed: true });
    await everyWayOut();
    expect(flow.getState()).toEqual(lost);
    await flow.submit();
    const [first, second] = requests('/sales').all;
    expect(second).toEqual(first);
    expect(requests('/sales')).toMatchObject({ sent: 2, keys: 1 });
    expect(await recorded()).toEqual({ sales: ['issued'], credits: [], offerUses: [] });
    const sale = flow.getState() as Sale;
    expect(sale).toMatchObject({ kind: 'sale', sale: { status: 'issued' }, uncertain: null });
    expect(sale.qr).not.toBeNull();
    flow.close();
  });

  it('and is finished: one credit, one offer use', async () => {
    const { flow, type, everyWayOut, requests } = await cashier();
    const left = await offersLeft();
    flow.open('');
    type('2');
    flow.setField((fields) => ({ ...fields, offerId }));
    spoil('/sales', NOTHING, { times: 2 });
    await flow.submit();
    await everyWayOut();
    await flow.submit();
    await everyWayOut();
    await flow.submit();
    expect(requests('/sales')).toMatchObject({ sent: 3, keys: 1 });
    await claim(await person('synthetic-customer-1'), flow.getState());
    flow.pause();
    flow.resumeVisible();
    await waitFor(async () => ((flow.getState() as Sale).sale?.status === 'approved' ? true : undefined));

    // Case C: the payment commits, and neither its answer nor the read after it can be used.
    const { sale } = flow.getState() as Sale;
    spoil('/confirm-paid', () => '{}');
    spoil(`/${sale.id}`, (text) => text.slice(0, 40), { method: 'GET' });
    // The status poll that follows learns of the payment at once: its answer waits until the end.
    const poll = hold(`/${sale.id}/status`);
    await flow.confirmPaid('R-65B-1', '');
    expect(JSON.parse(await poll.waiting())).toMatchObject({ sale: { id: sale.id, status: 'settled' } });
    const pending = flow.getState() as Sale;
    expect(pending).toMatchObject({ sale: { status: 'approved' }, uncertain: { command: 'confirm-paid' } });
    expect(await recorded()).toEqual({ sales: ['settled'], credits: [2], offerUses: ['settled'] });
    await flow.voidSale('payment_failed');
    flow.back();
    flow.leave();
    expect(flow.getState()).toMatchObject({ kind: 'sale', uncertain: pending.uncertain });

    // A valid read settles it without another request.
    flow.pause();
    flow.resumeVisible();
    await waitFor(async () => ((flow.getState() as Sale).uncertain === null ? true : undefined));
    poll.release();
    expect(flow.getState()).toMatchObject({ sale: { status: 'settled' }, error: null });
    expect(requests('/confirm-paid')).toMatchObject({ sent: 1, keys: 1 });
    expect(requests('/void').sent).toBe(0);
    expect(await recorded()).toEqual({ sales: ['settled'], credits: [2], offerUses: ['settled'] });
    expect(await offersLeft()).toBe(left - 1);
    expect(await version(sale.id)).toBe(sale.version + 1);
    expect(spoilsLeft()).toBe(0);
    flow.done();
    expect(flow.getState().kind).toBe('closed');
    flow.close();
  });
});

describe('Case C: a payment recovered by Try again', () => {
  it('replays the same payment: settled once', async () => {
    const { flow, type, requests } = await cashier();
    flow.open('');
    type('3');
    flow.setField((fields) => ({ ...fields, offerId }));
    await flow.submit();
    await claim(await person('synthetic-customer-2'), flow.getState());
    flow.pause();
    flow.resumeVisible();
    await waitFor(async () => ((flow.getState() as Sale).sale?.status === 'approved' ? true : undefined));
    const { sale } = flow.getState() as Sale;
    spoil('/confirm-paid', alteredSale({ id: '00000000-0000-4000-8000-000000000009' }));
    spoil(`/${sale.id}`, NOTHING, { method: 'GET' });
    await flow.confirmPaid('R-65B-2', '');
    expect(flow.getState()).toMatchObject({ sale: { status: 'approved' }, uncertain: {} });
    await flow.retry();
    expect(flow.getState()).toMatchObject({ sale: { status: 'settled' }, uncertain: null });
    const [first, second] = requests('/confirm-paid').all;
    expect(second).toEqual(first);
    expect(await recorded()).toEqual({ sales: ['settled'], credits: [3], offerUses: ['settled'] });
    flow.close();
  });
});

describe('Case B: a correction is committed and its answer spoiled', () => {
  it.each([
    ['an empty body', NOTHING],
    ['the sale as it was before', alteredSale({ version: 2, status: 'editing' })],
    ['another sale', alteredSale({ id: '00000000-0000-4000-8000-000000000009' })],
  ] as [string, Spoil][])('%s: the same purchase, corrected once', async (_, bad) => {
    const { flow, type, everyWayOut, requests } = await cashier();
    flow.open('');
    type('2');
    await flow.submit();
    const { id } = (flow.getState() as Sale).sale;
    spoil('/edit', NOTHING);
    await flow.edit();
    // The read that followed found it open for correction.
    expect(flow.getState()).toMatchObject({ kind: 'sale', sale: { status: 'editing' }, uncertain: null });
    await flow.edit();
    type('4');
    spoil('/qr', bad);
    await flow.submit();
    const lost = flow.getState();
    expect(lost).toMatchObject({ kind: 'form', unconfirmed: true, editing: { id, version: 2 } });
    expect(await version(id)).toBe(3);
    await everyWayOut();
    expect(flow.getState()).toEqual(lost);
    await flow.submit();
    // The corrected QR was never shown: the replay says so, and one fresh QR replaces it.
    const [first, second, fresh] = requests('/qr').all;
    expect(second).toEqual(first);
    expect(fresh?.body).toEqual({ expectedVersion: 3 });
    expect(requests('/qr')).toMatchObject({ sent: 3, keys: 2 });
    expect(await version(id)).toBe(4);
    expect(
      await count(`select count(*) from qr_tokens where sale_id = $1 and invalidated_at is null`, [id]),
    ).toBe(1);
    await claim(await person('synthetic-customer-2'), flow.getState());
    expect(await recorded()).toEqual({ sales: ['claimed'], credits: [4], offerUses: [] });
    flow.close();
  });
});

describe('Case D: a reward’s status poll is spoiled', () => {
  it.each([
    ['an empty object', () => '{}', 'synthetic-customer-1'],
    [
      'another attempt, already confirmed',
      altered((body) => ({
        ...body,
        attemptId: '00000000-0000-4000-8000-000000000009',
        status: 'confirmed',
      })),
      'synthetic-customer-2',
    ],
  ] as [string, Spoil, Persona][])('%s: one reservation, one collection', async (_, bad, persona) => {
    await collectOnce({ persona, badQr: NOTHING, badPoll: bad });
  });
});

describe('the API’s own answers are accepted', () => {
  it('every sale command and list, unspoiled', async () => {
    await pool.query(`update shops set pos_parking = 'supported' where id = $1`, [DEMO_SHOP]);
    const { flow, type } = await cashier();
    const shown = () => flow.getState() as Sale;
    flow.open('');
    await waitFor(async () => {
      const state = flow.getState();
      return state.kind === 'form' && state.offers.length > 0 ? true : undefined;
    });
    type('1');
    flow.setField((fields) => ({ ...fields, offerId }));
    await flow.submit();
    await flow.regenerate();
    expect(shown()).toMatchObject({ sale: { status: 'issued', version: 2 }, uncertain: null, error: null });
    const customer = await person('synthetic-customer-1');
    await customer.call('POST', '/v1/claims/scan', {}, { qrToken: shown().qr?.token });
    flow.pause();
    flow.resumeVisible();
    await waitFor(async () => (shown().sale.status === 'scanned' ? true : undefined));
    await flow.park();
    expect(shown()).toMatchObject({ sale: { status: 'parked' }, uncertain: null, error: null });
    const { id } = shown().sale;
    flow.done();
    await flow.openParked();
    expect(flow.getState()).toMatchObject({ kind: 'list', error: null, sales: [{ id }] });
    await flow.show(id);
    await flow.resume();
    expect(shown()).toMatchObject({ sale: { status: 'scanned' }, uncertain: null, error: null });
    await flow.finishWithoutOffer();
    expect(shown()).toMatchObject({ sale: { offerStatus: 'closed_without_offer' }, error: null });
    await flow.voidSale('bill_cancelled');
    expect(shown()).toMatchObject({ sale: { status: 'voided' }, uncertain: null, error: null });
    flow.close();
  });
});

// Last, with a customer of its own: the offer has three uses, one for each verified number, and the test
// above gives its own back.
describe('Case C: a payment recovered by the status poll', () => {
  it('is held while uncertain, and settled by the poll’s answer alone', async () => {
    const { flow, type, requests } = await cashier();
    const left = await offersLeft();
    const newcomer = await person('synthetic-newcomer-1');
    await pool.query(
      `insert into verified_phones (user_id, e164, verified_via, verified_at)
       select id, '+12025550153', 'whatsapp_code', now() from users where display_name = 'Synthetic Newcomer 1'`,
    );
    flow.open('');
    type('2');
    flow.setField((fields) => ({ ...fields, offerId }));
    await flow.submit();
    await claim(newcomer, flow.getState());
    flow.pause();
    flow.resumeVisible();
    await waitFor(async () => ((flow.getState() as Sale).sale?.status === 'approved' ? true : undefined));
    const { sale } = flow.getState() as Sale;
    spoil('/confirm-paid', () => '{}');
    spoil(`/${sale.id}`, NOTHING, { method: 'GET' });
    const poll = hold(`/${sale.id}/status`);
    await flow.confirmPaid('R-67-1', '');
    expect(JSON.parse(await poll.waiting())).toMatchObject({ sale: { id: sale.id, status: 'settled' } });

    // The server has settled the sale and the app does not know: nothing leaves, changes or voids it.
    const pending = flow.getState() as Sale;
    expect(pending).toMatchObject({ sale: { status: 'approved' }, uncertain: { command: 'confirm-paid' } });
    expect(await recorded()).toEqual({ sales: ['settled'], credits: [2], offerUses: ['settled'] });
    flow.back();
    flow.leave();
    flow.done();
    flow.open(sale.id);
    await Promise.all([flow.openParked(), flow.edit(), flow.voidSale('payment_failed')]);
    expect(flow.getState()).toEqual(pending);

    poll.release();
    await waitFor(async () => ((flow.getState() as Sale).uncertain === null ? true : undefined));
    expect(flow.getState()).toMatchObject({ sale: { status: 'settled' }, error: null, connection: 'live' });
    expect(requests('/confirm-paid')).toMatchObject({ sent: 1, keys: 1 });
    expect(requests('/void').sent).toBe(0);
    expect(requests('/edit').sent).toBe(0);
    expect(await recorded()).toEqual({ sales: ['settled'], credits: [2], offerUses: ['settled'] });
    expect(await offersLeft()).toBe(left - 1);
    expect(await version(sale.id)).toBe(sale.version + 1);
    expect(spoilsLeft()).toBe(0);
    flow.back();
    expect(flow.getState().kind).toBe('closed');
    flow.close();
  });
});
