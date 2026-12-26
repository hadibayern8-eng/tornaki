import { describe, expect, it } from 'vitest';
import { DEMO_SHOP } from '../../api/src/demo/checkout-demo.js';
import { waitFor } from '../../../tests/support/integration.js';
import { createCollectionFlow } from '../src/collection-flow';
import {
  cashier,
  claim,
  coffee,
  count,
  earnedReward,
  newId,
  offerId,
  offersLeft,
  person,
  recorded,
  useRecoveryApi,
} from './support/recovery-api';

/**
 * Owner decision 65A against the real API process and PostgreSQL: the app's own flows and transport, with
 * one answer lost on the way, before the request arrives or after the server committed it. While it is
 * unanswered every action that could leave, edit or replace it is tried; then Try again, and the purchase
 * or collection is finished legitimately. What counts is read from the database. The customer's part is
 * done through the API, as their own app would.
 */
useRecoveryApi();

describe('a purchase whose answer is lost', () => {
  it.each([
    ['after', 'synthetic-customer-1'],
    ['before', 'synthetic-customer-2'],
  ] as const)('%s it was committed: one purchase, one offer use, one credit', async (when, persona) => {
    const { call: _, flow, type, everyWayOut, lose, requests } = await cashier();
    const left = await offersLeft();
    flow.open(coffee);
    type('2');
    flow.setField((fields) => ({ ...fields, offerId }));
    lose('/sales', when);
    await flow.submit();
    const lost = flow.getState();
    expect(lost).toMatchObject({ kind: 'form', unconfirmed: true });
    expect((await recorded()).sales).toEqual(when === 'after' ? ['issued'] : []);
    await everyWayOut();
    expect(flow.getState()).toEqual(lost);

    await flow.submit();
    const purchase = requests('/sales');
    expect(purchase).toMatchObject({ sent: 2, keys: 1 });
    expect(purchase.all[1]).toEqual(purchase.all[0]);
    expect((await recorded()).sales).toEqual(['issued']);

    // On to a legitimate end, with the payment's answer lost in the same way.
    await claim(await person(persona), flow.getState());
    flow.pause();
    flow.resumeVisible();
    await waitFor(async () => {
      const state = flow.getState();
      return state.kind === 'sale' && state.sale.status === 'approved' ? true : undefined;
    });
    lose('/confirm-paid', when);
    await flow.confirmPaid(`R-${when}`, '');
    if (when === 'before') {
      expect(flow.getState()).toMatchObject({ uncertain: { command: 'confirm-paid' } });
      await everyWayOut();
      await flow.retry();
      expect(requests('/confirm-paid')).toMatchObject({ sent: 2, keys: 1 });
    }
    expect(flow.getState()).toMatchObject({ sale: { status: 'settled' }, uncertain: null });
    expect(await recorded()).toEqual({ sales: ['settled'], credits: [2], offerUses: ['settled'] });
    expect(await offersLeft()).toBe(left - 1);
    flow.done();
    expect(flow.getState().kind).toBe('closed');
    flow.close();
  });
});

describe('a correction whose answer is lost', () => {
  it.each(['after', 'before'] as const)(
    '%s it was committed: the same purchase, corrected once',
    async (when) => {
      const { flow, type, everyWayOut, lose, requests } = await cashier();
      flow.open(coffee);
      type('2');
      await flow.submit();
      lose('/edit', when);
      await flow.edit();
      // The server may have opened it already: Edit then needs no second request.
      await flow.edit();
      expect(requests('/edit')).toMatchObject({ sent: when === 'after' ? 1 : 2, keys: 1 });
      type('4');
      lose('/qr', when);
      await flow.submit();
      const lost = flow.getState();
      expect(lost).toMatchObject({ kind: 'form', unconfirmed: true });
      await everyWayOut();
      expect(flow.getState()).toEqual(lost);
      await flow.submit();
      const [first, second] = requests('/qr').all;
      expect(second).toEqual(first);
      await claim(await person('synthetic-customer-2'), flow.getState());
      expect(await recorded()).toEqual({ sales: ['claimed'], credits: [4], offerUses: [] });
      flow.close();
    },
  );
});

describe('a reward verification whose answer is lost', () => {
  it.each([
    ['after', 'synthetic-customer-1'],
    ['before', 'synthetic-customer-2'],
  ] as const)('%s it was committed: one reservation and one collection', async (when, persona) => {
    const { call, requests, lose, flow: checkout, type } = await cashier();
    const customer = await person(persona);
    checkout.open(coffee);
    type('10');
    await checkout.submit();
    await claim(customer, checkout.getState());
    checkout.close();
    const { rewardId, code, attempts } = await earnedReward(persona, customer);

    let poll: (() => void) | null = null;
    const flow = createCollectionFlow({
      call,
      shopId: DEMO_SHOP,
      newId,
      setTimer: (run) => (poll = run),
      clearTimer: () => (poll = null),
    });
    const everyWayOut = () => {
      flow.back();
      flow.close();
      flow.open(coffee);
      flow.setCode('ZZZZZZ');
    };
    flow.open(coffee);
    flow.setCode(code);
    lose('/reward-collections', when);
    await flow.verify();
    const lost = flow.getState();
    expect(lost).toMatchObject({ kind: 'entry', unconfirmed: true });
    expect(await attempts()).toEqual(when === 'after' ? ['reserved'] : []);
    everyWayOut();
    expect(flow.getState()).toEqual(lost);
    await flow.retry();
    const verification = requests('/reward-collections');
    expect(verification).toMatchObject({ sent: 2, keys: 1 });
    expect(verification.all[1]).toEqual(verification.all[0]);
    const { attemptId } = (flow.getState() as { attempt: { attemptId: string } }).attempt;
    expect(await attempts()).toEqual(['reserved']);
    everyWayOut();
    expect(flow.getState()).toMatchObject({ kind: 'attempt', attempt: { attemptId, status: 'reserved' } });

    lose('/qr', when);
    await flow.issueQr();
    everyWayOut();
    await flow.cancel();
    expect(flow.getState()).toMatchObject({ unconfirmed: 'qr' });
    await flow.retry();
    // A QR whose answer was lost cannot be shown again: a fresh one replaces it.
    if (when === 'after') await flow.issueQr();
    const state = flow.getState();
    if (state.kind !== 'attempt' || !state.qr) throw new Error('no collection QR on screen');
    await customer.call(
      'POST',
      '/v1/collections/confirm',
      { 'idempotency-key': newId() },
      {
        token: state.qr.url.split('#t=')[1],
      },
    );
    (poll as (() => void) | null)?.();
    await waitFor(async () => {
      const now = flow.getState();
      return now.kind === 'attempt' && now.attempt.status === 'confirmed' ? true : undefined;
    });
    flow.back();
    expect(flow.getState().kind).toBe('closed');
    expect(await attempts()).toEqual(['confirmed']);
    expect(requests('/cancel').sent).toBe(0);
    expect(
      await count(`select count(*) from program_rewards where id = $1 and status = 'collected'`, [rewardId]),
    ).toBe(1);
    flow.dispose();
  });
});
