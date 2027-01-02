import { beforeEach, describe, expect, it } from 'vitest';
import { createCustomerFlow, type CustomerFlow } from '../src/customer-flow';
import { flush } from './support/controls';
import {
  DeletionServer,
  READ,
  RECEIVED_AT,
  REFERENCE,
  SUBMIT,
  UNUSABLE_ANSWERS,
} from './support/deletion-server';
import { FakeApi } from './support/fake-api';

/**
 * The deletion request in the customer's flow (owner decision 75): its status is read whole or not at all (C4-F13),
 * and a request whose outcome is unknown is looked up, never sent again by itself (C4-F11, C4.2-R02).
 */
let api: FakeApi;
let server: DeletionServer;
let flow: CustomerFlow;
const newFlow = (deadlineMs?: number) => {
  let next = 0;
  return createCustomerFlow({ call: server.call(), newId: () => `key-${(next += 1)}`, deadlineMs });
};
const open = async (which = flow) => {
  which.selectTab('deletion');
  await flush();
};
const status = (which = flow) => {
  const { deletion } = which.getState();
  return deletion.status === 'ready' ? deletion.value : null;
};
const outcome = (which = flow) => {
  const { busy, uncertain, error, held } = which.getState();
  return { busy, uncertain, error, held };
};
const RESOLVED = { busy: null, uncertain: null, error: null, held: [] };
const NOT_RECORDED = { ...RESOLVED, held: [{ name: 'deletion', sending: false, notRecorded: true }] };

beforeEach(() => {
  api = new FakeApi();
  server = new DeletionServer(api);
  server.recent = true;
  flow = newFlow();
});

describe('reading the status (C4-F13)', () => {
  it.each(UNUSABLE_ANSWERS)('%s is a failed read, and never "no request"', async (_, answer) => {
    server.answer(READ, answer);
    await open();
    expect(flow.getState().deletion).toMatchObject({ status: 'error' });
    await flow.requestDeletion();
    expect(api.count(SUBMIT)).toBe(0);
  });

  it.each(UNUSABLE_ANSWERS)(
    'after a valid one, %s leaves it on screen, marked, and allows nothing',
    async (_, answer) => {
      await open();
      server.answer(READ, answer);
      await flow.refresh();
      expect(flow.getState().deletion).toMatchObject({
        status: 'ready',
        stale: {},
        value: { request: null },
      });
      await flow.requestDeletion();
      expect(api.count(SUBMIT)).toBe(0);
      await flow.checkDeletion();
      expect(flow.getState().deletion).toEqual({ status: 'ready', value: server.status() });
    },
  );

  it('takes the answer of an API from before the proof', async () => {
    const { verification: _, ...before } = server.status();
    api.data.set(READ, () => before);
    await open();
    expect(status()).toEqual(before);
    await flow.requestDeletion();
    expect(api.count(SUBMIT)).toBe(1);
  });

  it('a refused session takes it away; a passing failure does not', async () => {
    await open();
    server.refuse(READ, 503, 'service_unavailable');
    await flow.checkDeletion();
    expect(status()).not.toBeNull();
    server.refuse(READ, 403, 'forbidden');
    await flow.checkDeletion();
    expect(flow.getState().deletion).toMatchObject({ status: 'error', error: { code: 'forbidden' } });
  });

  it('while it is read again nothing can be sent on it', async () => {
    await open();
    const held = api.hold(READ);
    const reading = flow.checkDeletion();
    expect(flow.getState().deletion).toMatchObject({ status: 'ready', reading: true });
    await flow.requestDeletion();
    expect(api.count(SUBMIT)).toBe(0);
    held.release();
    await reading;
    expect(flow.getState().deletion).toEqual({ status: 'ready', value: server.status() });
  });
});

describe('sending', () => {
  it('one confirmed request, from its own page only, and only when the server allows one', async () => {
    await flow.requestDeletion();
    server.recent = false;
    await open();
    await flow.requestDeletion();
    expect(api.count(SUBMIT)).toBe(0);
    server.proved = true;
    await flow.checkDeletion();
    await flow.requestDeletion();
    await flow.requestDeletion();
    expect(server.keys()).toEqual(['key-1']);
    expect(status()?.request?.reference).toBe(REFERENCE);
    expect(outcome()).toEqual(RESOLVED);
  });

  it('presses while it is on its way send nothing more', async () => {
    await open();
    const held = api.hold(SUBMIT, 'after');
    const first = flow.requestDeletion();
    await Promise.all([flow.requestDeletion(), flow.requestDeletion(), flow.requestDeletion()]);
    held.release();
    await first;
    expect(api.count(SUBMIT)).toBe(1);
    expect(server.records).toBe(1);
  });
});

/** Every way an answer can be lost after the request left (section 5). */
const LOSSES: [string, () => void][] = [
  ['the connection breaks', () => api.loseResponse(SUBMIT)],
  ['500', () => server.refuse(SUBMIT, 500, 'internal_error')],
  ['502 with a page of the gateway', () => server.refuse(SUBMIT, 502)],
  ['503', () => server.refuse(SUBMIT, 503, 'service_unavailable')],
  ['504', () => server.refuse(SUBMIT, 504)],
  ['an empty success', () => server.answer(SUBMIT, null)],
  ['a success cut off', () => server.answer(SUBMIT, { request: { reference: REFERENCE } })],
  [
    'a success with a receipt that is none',
    () =>
      server.answer(SUBMIT, {
        ...server.status(),
        request: { reference: 'x', status: 'received', channel: 'app', receivedAt: RECEIVED_AT },
      }),
  ],
  [
    'a success that says something else happened',
    () => server.answer(SUBMIT, { ...server.status(), processing: 'deleted' }),
  ],
  ['a success without a request', () => server.answer(SUBMIT, { ...server.status(), request: null })],
];

describe.each(LOSSES)('the answer is lost: %s (C4-F11)', (_, lose) => {
  it('A: recorded, the receipt is shown at once, without a proof or another request', async () => {
    await open();
    lose();
    // Whatever the answer said, the server had recorded it, and used the proof up.
    server.record();
    server.recent = false;
    await flow.requestDeletion();
    await flush();
    expect(status()?.request).toMatchObject({ reference: REFERENCE });
    expect(outcome()).toEqual(RESOLVED);
    expect(api.count(SUBMIT)).toBe(1);
    expect(server.records).toBe(1);
  });

  it('B: not recorded, the doubt ends, and only another press sends the same request', async () => {
    await open();
    const applies = api.data.get(SUBMIT);
    api.data.set(SUBMIT, () => null);
    lose();
    await flow.requestDeletion();
    await flush();
    expect(status()?.request).toBeNull();
    expect(outcome()).toEqual(NOT_RECORDED);
    expect(api.count(SUBMIT)).toBe(1);
    await flow.refresh();
    await flow.retry();
    await open();
    expect(api.count(SUBMIT)).toBe(1);
    if (applies) api.data.set(SUBMIT, applies);
    await flow.requestDeletion();
    expect(server.keys()).toEqual(['key-1', 'key-1']);
    expect(status()?.request?.reference).toBe(REFERENCE);
    expect(outcome()).toEqual(RESOLVED);
  });

  it('C: the status cannot be read, the doubt stays, and every way to check only reads', async () => {
    await open();
    lose();
    server.answer(READ, {});
    await flow.requestDeletion();
    await flush();
    expect(outcome()).toMatchObject({ busy: null, uncertain: 'deletion' });
    expect(flow.getState().deletion).toMatchObject({ status: 'ready', stale: {} });
    await flow.requestDeletion();
    server.refuse(READ, 503);
    await flow.checkDeletion();
    server.refuse(READ, 502);
    await flow.retry();
    server.answer(READ, null);
    await flow.refresh();
    server.answer(READ, 'gone');
    await open();
    expect(outcome()).toMatchObject({ uncertain: 'deletion' });
    expect(api.count(SUBMIT)).toBe(1);
    if (!server.request) server.record();
    await flow.checkDeletion();
    expect(status()?.request?.reference).toBe(REFERENCE);
    expect(outcome()).toEqual(RESOLVED);
    expect(api.count(SUBMIT)).toBe(1);
  });
});

describe('the recovery', () => {
  it('no answer within the deadline counts as lost', async () => {
    flow = newFlow(5);
    await open();
    const held = api.hold(SUBMIT, 'after');
    await flow.requestDeletion();
    await flush();
    await flush();
    expect(status()?.request?.reference).toBe(REFERENCE);
    expect(outcome()).toEqual(RESOLVED);
    held.release();
    await flush();
    expect(status()?.request?.reference).toBe(REFERENCE);
  });

  it('the baseline case: recorded, answer lost, and ten minutes later the sign-in is old', async () => {
    await open();
    api.loseResponse(SUBMIT);
    server.refuse(READ, 503);
    const sent = flow.requestDeletion();
    await sent;
    await flush();
    server.recent = false;
    await flow.checkDeletion();
    expect(status()?.request).toMatchObject({ reference: REFERENCE });
    expect(outcome()).toEqual(RESOLVED);
    expect(api.count(SUBMIT)).toBe(1);
  });

  it('refused because the proof ended: the status is read once, and says so', async () => {
    await open();
    server.recent = false;
    server.refuse(SUBMIT, 403, 'reauthentication_required');
    await flow.requestDeletion();
    await flush();
    expect(status()).toMatchObject({ request: null, recentlyAuthenticated: false });
    expect(outcome()).toEqual(RESOLVED);
    expect(api.count(READ)).toBe(2);
    // A new decision is a new request.
    server.proved = true;
    await flow.checkDeletion();
    await flow.requestDeletion();
    expect(server.keys()).toEqual(['key-1', 'key-2']);
  });

  it('the daily limit: an existing request is shown; without one the limit is told', async () => {
    await open();
    server.refuse(SUBMIT, 429, 'rate_limited', { retryAfterSeconds: 7200 });
    await flow.requestDeletion();
    await flush();
    expect(outcome()).toEqual({ ...RESOLVED, error: { code: 'rate_limited', seconds: 7200 } });
    server.refuse(SUBMIT, 429, 'rate_limited', { retryAfterSeconds: 7200 });
    server.record('web');
    await flow.requestDeletion();
    await flush();
    expect(status()?.request).toMatchObject({ reference: REFERENCE, channel: 'web' });
    expect(outcome()).toEqual(RESOLVED);
  });

  it('a read sent before the request does not end the doubt', async () => {
    await open();
    const early = api.hold(READ, 'after');
    const reading = flow.checkDeletion();
    await early.reached;
    // The earlier answer still allows the press; the read on its way saw no request.
    early.release();
    await reading;
    const late = api.hold(READ, 'after');
    api.loseResponse(SUBMIT);
    const sent = flow.requestDeletion();
    await sent;
    await late.reached;
    expect(outcome()).toMatchObject({ uncertain: 'deletion' });
    late.release();
    await flush();
    expect(outcome()).toEqual(RESOLVED);
    expect(status()?.request?.reference).toBe(REFERENCE);
  });

  it('answers out of order: an older status never replaces a newer one', async () => {
    await open();
    const old = api.hold(READ, 'after');
    const first = flow.checkDeletion();
    await old.reached;
    server.record('web');
    await flow.checkDeletion();
    expect(status()?.request?.reference).toBe(REFERENCE);
    old.release();
    await first;
    expect(status()?.request?.reference).toBe(REFERENCE);
  });

  it('left while it was on its way: opening the page again reads, and shows the receipt', async () => {
    await open();
    api.loseResponse(SUBMIT);
    const held = api.hold(SUBMIT, 'after');
    const sent = flow.requestDeletion();
    await held.reached;
    flow.selectTab('profile');
    held.release();
    await sent;
    expect(api.count(READ)).toBe(1);
    await open();
    expect(status()?.request?.reference).toBe(REFERENCE);
    expect(outcome()).toEqual(RESOLVED);
    expect(api.count(SUBMIT)).toBe(1);
  });

  it('after a restart, and on another device, the server alone tells', async () => {
    await open();
    api.loseResponse(SUBMIT);
    server.refuse(READ, 503);
    await flow.requestDeletion();
    await flush();
    flow.dispose();
    for (const other of [newFlow(), newFlow()]) {
      await open(other);
      expect(status(other)?.request?.reference).toBe(REFERENCE);
      expect(outcome(other)).toEqual(RESOLVED);
    }
    expect(server.records).toBe(1);
    expect(api.count(SUBMIT)).toBe(1);
  });

  it('after the session ended, nothing that arrives late is shown, read or sent', async () => {
    await open();
    const held = api.hold(SUBMIT, 'after');
    api.loseResponse(SUBMIT);
    const sent = flow.requestDeletion();
    await held.reached;
    flow.dispose();
    const before = flow.getState();
    held.release();
    await sent;
    await flush();
    expect(flow.getState()).toBe(before);
    expect(api.count(READ)).toBe(1);
    // The next customer starts with nothing of it.
    const next = newFlow();
    expect(next.getState()).toMatchObject({ deletion: { status: 'loading' }, held: [], uncertain: null });
  });
});
