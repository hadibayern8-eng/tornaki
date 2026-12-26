import { expect } from 'vitest';
import { DEMO_SHOP } from '../../../api/src/demo/checkout-demo.js';
import { waitFor } from '../../../../tests/support/integration.js';
import { createCollectionFlow } from '../../src/collection-flow';
import {
  cashier,
  claim,
  count,
  earnedReward,
  newId,
  person,
  spoil,
  spoilsLeft,
  type Persona,
} from './recovery-api';
import type { Spoil } from './wire';

/**
 * A reward earned, reserved and collected against the real API and PostgreSQL (owner decisions 65B and
 * 65C): the answer that carries its QR is spoiled, then two status polls, with every way out tried. The
 * collection is then recovered and finished; the database must hold one reservation and one collection.
 */
export async function collectOnce({
  persona,
  badQr,
  badPoll,
}: {
  persona: Persona;
  badQr: Spoil;
  badPoll: Spoil;
}) {
  const { call, requests, flow: checkout, type } = await cashier();
  const customer = await person(persona);
  checkout.open('');
  type('10');
  await checkout.submit();
  await claim(customer, checkout.getState());
  checkout.close();
  const { rewardId, code, attempts } = await earnedReward(persona, customer);

  let poll: (() => void) | null = null;
  let polled = 0;
  const flow = createCollectionFlow({
    call: async (method, path, ...rest) => {
      try {
        return await call(method, path, ...rest);
      } finally {
        if (method === 'GET') polled += 1;
      }
    },
    shopId: DEMO_SHOP,
    newId,
    setTimer: (run) => (poll = run),
    clearTimer: () => (poll = null),
  });
  const nextPoll = async () => {
    const before = polled;
    (poll as (() => void) | null)?.();
    await waitFor(async () => (polled > before && poll !== null ? true : undefined));
  };
  const everyWayOut = () => {
    flow.back();
    flow.close();
    flow.open('other');
    flow.setCode('ZZZZZZ');
  };
  flow.open('');
  flow.setCode(code);
  await flow.verify();
  // The QR is issued, and its answer cannot be used either.
  spoil('/qr', badQr);
  await flow.issueQr();
  const lost = flow.getState();
  expect(lost).toMatchObject({ attempt: { status: 'reserved' }, unconfirmed: 'qr' });
  expect(await attempts()).toEqual(['qr_issued']);
  const { attemptId } = (lost as { attempt: { attemptId: string } }).attempt;
  spoil(`/${attemptId}`, badPoll, { method: 'GET', times: 2 });
  for (let round = 0; round < 2; round += 1) {
    await nextPoll();
    everyWayOut();
    await flow.cancel();
    expect(flow.getState()).toEqual(lost);
  }
  expect(spoilsLeft()).toBe(0);

  await nextPoll();
  expect(flow.getState()).toMatchObject({
    attempt: { attemptId, status: 'qr_issued' },
    unconfirmed: 'qr',
  });
  await flow.retry();
  expect(flow.getState()).toMatchObject({ unconfirmed: null, qrLost: true });
  const [first, second] = requests('/qr').all;
  expect(second).toEqual(first);
  await flow.issueQr();
  const state = flow.getState();
  if (state.kind !== 'attempt' || !state.qr) throw new Error('no collection QR on screen');
  await customer.call(
    'POST',
    '/v1/collections/confirm',
    { 'idempotency-key': newId() },
    { token: state.qr.url.split('#t=')[1] },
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
  const collected = `select count(*) from program_rewards where id = $1 and status = 'collected'`;
  expect(await count(collected, [rewardId])).toBe(1);
  flow.dispose();
}
