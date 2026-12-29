import { describe, expect, it } from 'vitest';
import type { CheckoutCall } from '../src/checkout-flow';
import { createAccountAccess, readAccountAccess } from '../src/profile/account-access';
import { flush, gate } from './support/controls';

/**
 * Owner decision 73, C4.1-02: what *Account access* takes from `GET /v1/me`, and which answer counts. The same
 * reader against the real API: account-access.int.test.ts. Synthetic data only.
 */
const AT = '2026-12-14T09:30:00.000Z';
const identity = (method: string, n = 1) => ({
  id: `50000000-0000-4000-8000-00000000000${n}`,
  method,
  linkedAt: AT,
});
const PHONE = { masked: '+961•••••••01', verifiedAt: AT };
const me = (over: object = {}) => ({
  user: { id: '60000000-0000-4000-8000-000000000001', displayName: 'Synthetic Customer 1' },
  identities: [identity('google')],
  phone: null,
  assignments: [],
  ...over,
});

describe('what is read of an answer', () => {
  it('each linked method, in the order of the server, and no identifier', () => {
    const view = readAccountAccess(
      me({ identities: ['facebook', 'google', 'apple', 'phone'].map((method, n) => identity(method, n)) }),
    );
    expect(view?.methods).toEqual(
      ['facebook', 'google', 'apple', 'phone'].map((method) => ({ method, linkedAt: AT })),
    );
    expect(JSON.stringify(view)).not.toMatch(/0000-4000|Synthetic/);
  });

  it('a verified number signs in only when the phone is a linked method', () => {
    expect(readAccountAccess(me({ phone: PHONE }))?.phone).toEqual({ ...PHONE, signsIn: false });
    const both = me({ phone: PHONE, identities: [identity('google'), identity('phone', 2)] });
    expect(readAccountAccess(both)?.phone).toEqual({ ...PHONE, signsIn: true });
  });

  it('no number, and an account whose methods are empty, are whole answers', () => {
    expect(readAccountAccess(me())).toEqual({ methods: [{ method: 'google', linkedAt: AT }], phone: null });
    expect(readAccountAccess(me({ identities: [] }))).toEqual({ methods: [], phone: null });
  });

  it.each<[string, unknown]>([
    ['nothing', null],
    ['text', 'ok'],
    ['an empty object', {}],
    ['no methods', me({ identities: undefined })],
    ['methods that are no list', me({ identities: {} })],
    ['an unknown method', me({ identities: [identity('email')] })],
    ['a method without its date', me({ identities: [{ ...identity('google'), linkedAt: 'soon' }] })],
    ['a null method', me({ identities: [null] })],
    ['nothing said about the number', me({ phone: undefined })],
    ['a number without its date', me({ phone: { masked: PHONE.masked } })],
    ['an empty number', me({ phone: { ...PHONE, masked: '' } })],
    ['a number that is not masked', me({ phone: { ...PHONE, masked: '+96171123401' } })],
    ['one in Arabic digits', me({ phone: { ...PHONE, masked: '+٩٦١٧١١٢٣٤٠١' } })],
  ])('%s cannot be used', (_, answer) => {
    expect(readAccountAccess(answer)).toBeNull();
  });
});

type Reply = { body?: unknown; fail?: unknown; held?: ReturnType<typeof gate> };
function reader(...replies: Reply[]) {
  const sent: string[] = [];
  const access = createAccountAccess((async (method: string, path: string) => {
    sent.push(`${method} ${path}`);
    const { body, fail, held } = replies.shift() ?? { fail: { code: 'network' } };
    await held?.opened;
    if (fail) throw fail;
    return body;
  }) as CheckoutCall);
  return { access, sent };
}
const methods = (access: ReturnType<typeof createAccountAccess>) => {
  const state = access.getState();
  return state.status === 'ready' ? state.value.methods.map(({ method }) => method) : state.status;
};
const APPLE = me({ identities: [identity('apple')] });

describe('which answer counts', () => {
  it('only reads, once for each time it is asked', async () => {
    const { access, sent } = reader({ body: me() });
    expect(sent).toEqual([]);
    await access.read();
    expect(sent).toEqual(['GET /v1/me']);
    expect(methods(access)).toEqual(['google']);
  });

  it.each<[string, Reply, object]>([
    ['no connection', { fail: { code: 'network' } }, { code: 'network' }],
    ['a refusal', { fail: { code: 'unauthenticated', status: 401 } }, { code: 'unauthenticated' }],
    ['a server error', { fail: { code: 'internal_error', status: 500 } }, { code: 'internal_error' }],
    ['an answer that cannot be used', { body: { identities: 'x' } }, { code: 'network' }],
  ])('%s is a failure, and Try again reads anew', async (_, reply, error) => {
    const { access } = reader(reply, { body: me() });
    await access.read();
    expect(access.getState()).toEqual({ status: 'failed', error });
    const again = access.read();
    expect(access.getState()).toEqual({ status: 'loading' });
    await again;
    expect(methods(access)).toEqual(['google']);
  });

  it('an older answer never replaces a newer one', async () => {
    const held = gate();
    const { access } = reader({ body: me(), held }, { body: APPLE });
    const old = access.read();
    await access.read();
    held.release();
    await old;
    expect(methods(access)).toEqual(['apple']);
  });

  it('nor does an older failure', async () => {
    const held = gate();
    const { access } = reader({ fail: { code: 'network' }, held }, { body: APPLE });
    const old = access.read();
    await access.read();
    held.release();
    await old;
    expect(access.getState()).not.toHaveProperty('stale');
    expect(methods(access)).toEqual(['apple']);
  });

  it('read again without a connection, the page keeps what it showed and says so', async () => {
    const { access } = reader({ body: me() }, { fail: { code: 'network' } }, { body: APPLE });
    await access.read();
    await access.read();
    expect(access.getState()).toMatchObject({ status: 'ready', stale: { code: 'network' } });
    expect(methods(access)).toEqual(['google']);
    await access.read();
    expect(access.getState()).not.toHaveProperty('stale');
    expect(methods(access)).toEqual(['apple']);
  });

  it('a session that is no longer good takes it away', async () => {
    const { access } = reader({ body: me() }, { fail: { code: 'unauthenticated', status: 401 } });
    await access.read();
    await access.read();
    expect(access.getState()).toEqual({ status: 'failed', error: { code: 'unauthenticated' } });
  });

  it('once left, it forgets what it showed and no answer comes back', async () => {
    const held = gate();
    const { access } = reader({ body: me() }, { body: APPLE, held });
    await access.read();
    const late = access.read();
    access.close();
    expect(access.getState()).toEqual({ status: 'loading' });
    held.release();
    await late;
    await flush();
    expect(access.getState()).toEqual({ status: 'loading' });
  });
});
