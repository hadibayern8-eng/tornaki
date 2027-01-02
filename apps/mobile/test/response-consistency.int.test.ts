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
  recorded,
  spoil,
  spoilsLeft,
  useRecoveryApi,
  type Persona,
} from './support/recovery-api';
import { collectOnce } from './support/recovery-reward';
import { altered, alteredSale, BAD_LINKS, contradictory, type Spoil } from './support/wire';

/**
 * Owner decision 65C against the real API process and PostgreSQL: answers that are whole, and about
 * another shop, at odds with themselves, or with a QR link no camera can open. The server commits and
 * answers correctly; the answer is changed on its way (support/recovery-api.ts), so nothing here shows a
 * fault of the API's authorization. The operation is then recovered and the database counted.
 */
useRecoveryApi();

type Sale = Extract<CheckoutState, { kind: 'sale' }>;
/** An ID of the right form that no shop here has. */
const ELSEWHERE = '00000000-0000-4000-8000-000000000008';
const foreignSale = alteredSale({ shopId: ELSEWHERE });
const version = async (id: string) => count('select version as count from sales where id = $1', [id]);

describe('a payment answered by another shop', () => {
  it('stays unconfirmed through every answer of that shop, and is settled once', async () => {
    const { flow, type, requests } = await cashier();
    const left = await offersLeft();
    flow.open('');
    type('2');
    flow.setField((fields) => ({ ...fields, offerId }));
    await flow.submit();
    await claim(await person('synthetic-customer-1'), flow.getState());
    flow.pause();
    flow.resumeVisible();
    await waitFor(async () => ((flow.getState() as Sale).sale?.status === 'approved' ? true : undefined));
    const { sale } = flow.getState() as Sale;
    // The first answer and the read after it, then the same for Try again.
    spoil('/confirm-paid', foreignSale, { times: 2 });
    spoil(`/${sale.id}`, foreignSale, { method: 'GET', times: 2 });
    // The status poll that follows learns of the payment at once: its answer waits until the end (Q67-02).
    const poll = hold(`/${sale.id}/status`);
    await flow.confirmPaid('R-65C-1', '');
    expect(JSON.parse(await poll.waiting())).toMatchObject({ sale: { id: sale.id, status: 'settled' } });
    const held = flow.getState() as Sale;
    expect(held).toMatchObject({
      sale: { shopId: DEMO_SHOP, status: 'approved', version: sale.version },
      uncertain: { command: 'confirm-paid' },
    });
    expect(await recorded()).toEqual({ sales: ['settled'], credits: [2], offerUses: ['settled'] });
    flow.back();
    flow.leave();
    flow.done();
    await flow.voidSale('payment_failed');
    await flow.retry();
    expect(flow.getState()).toMatchObject({
      sale: { shopId: DEMO_SHOP, status: 'approved' },
      uncertain: held.uncertain,
    });
    expect(spoilsLeft()).toBe(0);
    await flow.retry();
    expect(flow.getState()).toMatchObject({
      sale: { shopId: DEMO_SHOP, status: 'settled' },
      uncertain: null,
      error: null,
    });
    poll.release();
    const { all, sent, keys } = requests('/confirm-paid');
    expect({ sent, keys }).toEqual({ sent: 3, keys: 1 });
    expect(new Set(all.map((request) => JSON.stringify(request))).size).toBe(1);
    expect(requests('/void').sent).toBe(0);
    expect(await recorded()).toEqual({ sales: ['settled'], credits: [2], offerUses: ['settled'] });
    expect(await offersLeft()).toBe(left - 1);
    expect(await version(sale.id)).toBe(sale.version + 1);
    flow.close();
  });
});

describe('a contradictory release and an incomplete QR link', () => {
  it.each([
    ['a sale of another shop', foreignSale],
    ['an issued sale that releases the cashier', contradictory],
    ...BAD_LINKS,
  ])('%s: held, then claimed once', async (_, bad) => {
    const { flow, type, everyWayOut, requests } = await cashier();
    flow.open('');
    type('1');
    spoil('/sales', bad);
    await flow.submit();
    const lost = flow.getState();
    expect(lost).toMatchObject({ kind: 'form', unconfirmed: true });
    await everyWayOut();
    expect(flow.getState()).toEqual(lost);
    await flow.submit();
    const { sale } = flow.getState() as Sale;
    // The recovered sale is waiting for its scan: a read that says otherwise does not release it.
    spoil(`/${sale.id}`, contradictory, { method: 'GET' });
    flow.pause();
    flow.resumeVisible();
    await waitFor(async () => (spoilsLeft() === 0 ? true : undefined));
    flow.back();
    flow.leave();
    expect(flow.getState()).toMatchObject({ kind: 'sale', sale: { id: sale.id, releasesCashier: false } });
    await claim(await person('synthetic-customer-2'), flow.getState());
    flow.pause();
    flow.resumeVisible();
    // Once the scan is confirmed, the till is back at the programs by itself (decision 89, D88-F02).
    await waitFor(async () => (flow.getState().kind === 'closed' ? true : undefined));
    expect(flow.getState()).toMatchObject({
      last: { saleId: sale.id, outcome: expect.stringMatching(/scanned|claimed/) },
    });
    expect(requests('/sales')).toMatchObject({ sent: 2, keys: 1 });
    expect(await recorded()).toEqual({ sales: ['claimed'], credits: [1], offerUses: [] });
    flow.close();
  });
});

/** Whole and final, but at another shop. */
const confirmedElsewhere = altered((body) => ({
  ...body,
  shopId: ELSEWHERE,
  status: 'confirmed',
  endReason: 'customer_confirmed',
  qrExpiresAt: null,
}));

describe('a reward QR with an incomplete link, then polls of another shop', () => {
  it.each([
    [...(BAD_LINKS[0] as [string, Spoil]), 'synthetic-customer-1'],
    [...(BAD_LINKS[1] as [string, Spoil]), 'synthetic-customer-2'],
  ] as [string, Spoil, Persona][])('%s: one reservation, one collection', async (_, badQr, persona) => {
    await collectOnce({ persona, badQr, badPoll: confirmedElsewhere });
  });
});
