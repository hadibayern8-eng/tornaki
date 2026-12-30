import { maskPhone } from '@tornaki/domain/phone';
import { describe, expect, it } from 'vitest';
import type { CheckoutCall } from '../src/checkout-flow';
import {
  agreesWith,
  createAccountAccess,
  keptBecause,
  readAccountAccess,
  type AccessMethod,
} from '../src/profile/account-access';
import { flush, gate } from './support/controls';

/**
 * Owner decisions 73, C4.1-02, and 78: what *Account access* takes from `GET /v1/me`, and which answer counts. The same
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

/** Nothing the server writes for a number. Up to decision 73A most of these were shown. */
const MALFORMED: [string, unknown][] = [
  ['a whole number', '+96171123401'],
  ['a short whole number', '+12345'],
  ['one in Arabic digits', '+٩٦١٧١١٢٣٤٠١'],
  ['a mask with Arabic digits', '+٩٦١••••••٠١'],
  ['digits alone', '12345'],
  ['nothing', ''],
  ['a space', ' '],
  ['white space', ' \t\n'],
  ['an email address', 'customer@example.com'],
  ['words', 'not available'],
  ['a mark alone', '•••'],
  ['two stars', '**'],
  ['four stars', '****'],
  ['stars for dots', '+961******01'],
  ['another dot', '+961······01'],
  ['no plus', '961••••••01'],
  ['a country code that starts with 0', '+061••••••01'],
  ['too few dots', '+961••01'],
  ['too many dots', `+961${'•'.repeat(11)}01`],
  ['two digits before', '+96••••••01'],
  ['four digits before', '+9617•••••01'],
  ['one digit after', '+961••••••1'],
  ['three digits after', '+961••••••401'],
  ['a digit between', '+961•••4••01'],
  ['a space between', '+961 •••••• 01'],
  ['a space before', ' +961••••••01'],
  ['a line after', '+961••••••01\n'],
  ['a second line', '+961••••••01\n+96171123401'],
  ['a null character', '+961••••••01\u0000'],
  ['a mark of direction', '\u202a+961••••••01\u202c'],
  ['an invisible space', '+961•••\u200b•••01'],
  ['no text at all', null],
  ['a list', ['+961••••••01']],
];

describe('what is read of an answer', () => {
  it('each linked method, in the order of the server, and nothing of the person', () => {
    const view = readAccountAccess(
      me({
        identities: ['facebook', 'google', 'apple', 'phone'].map((method, n) => identity(method, n)),
        phone: PHONE,
      }),
    );
    expect(view?.methods).toEqual(
      ['facebook', 'google', 'apple', 'phone'].map((method, n) => ({
        ...identity(method, n),
        current: null,
      })),
    );
    expect(JSON.stringify(view)).not.toMatch(/60000000|Synthetic/);
  });

  it('a verified number signs in only when the phone is a linked method', () => {
    expect(readAccountAccess(me({ phone: PHONE }))?.phone).toEqual({ ...PHONE, signsIn: false });
    const both = me({ phone: PHONE, identities: [identity('google'), identity('phone', 2)] });
    expect(readAccountAccess(both)?.phone).toEqual({ ...PHONE, signsIn: true });
  });

  it('no number, and an account whose methods are empty, are whole answers', () => {
    expect(readAccountAccess(me())).toEqual({
      methods: [{ ...identity('google'), current: null }],
      phone: null,
    });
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
    ['a method without an identifier', me({ identities: [{ ...identity('google'), id: undefined }] })],
    ['an identifier that is none', me({ identities: [{ ...identity('google'), id: '../sessions' }] })],
    ['two with one identifier', me({ identities: [identity('google'), identity('apple')] })],
    ['a method in use that is no yes or no', me({ identities: [{ ...identity('google'), current: 'yes' }] })],
    [
      'two in use at once',
      me({
        identities: [identity('google'), identity('apple', 2)].map((one) => ({ ...one, current: true })),
      }),
    ],
    [
      'one that does not say whether it is in use',
      me({ identities: [{ ...identity('google'), current: true }, identity('apple', 2)] }),
    ],
    ['nothing said about the number', me({ phone: undefined })],
    ['a number without its date', me({ phone: { masked: PHONE.masked } })],
    ['a number that is text', me({ phone: PHONE.masked })],
    ['a number without its mask', me({ phone: { verifiedAt: AT } })],
    ['a mask that is a number', me({ phone: { ...PHONE, masked: 12345 } })],
  ])('%s cannot be used', (_, answer) => {
    expect(readAccountAccess(answer)).toBeNull();
  });
});

/** Decision 78: the server names the method in use, and which methods can be offered for removal follows from the list. */
describe('the method in use, and what has to stay', () => {
  const view = (...entries: object[]) => {
    const read = readAccountAccess(me({ identities: entries, phone: PHONE }));
    if (!read) throw new Error('not readable');
    return read;
  };
  const kept = (...entries: object[]) => {
    const read = view(...entries);
    return read.methods.map((entry) => keptBecause(read, entry));
  };

  it('is marked only when the server says so', () => {
    const marked = view(
      { ...identity('google'), current: false },
      { ...identity('apple', 2), current: true },
    );
    expect(marked.methods.map(({ current }) => current)).toEqual([false, true]);
    expect(view(identity('google')).methods[0]?.current).toBeNull();
  });

  it('the only method and WhatsApp stay; two that read alike stay, two that do not may go', () => {
    expect(kept(identity('google'))).toEqual(['only']);
    expect(kept(identity('google'), identity('phone', 2))).toEqual([null, 'whatsapp']);
    expect(kept(identity('apple'), identity('apple', 2))).toEqual(['alike', 'alike']);
    const later = { ...identity('apple', 2), linkedAt: '2026-12-14T09:31:00.000Z' };
    expect(kept(identity('apple'), later)).toEqual([null, null]);
    expect(
      kept({ ...identity('apple'), current: true }, { ...identity('apple', 2), current: false }),
    ).toEqual([null, null]);
  });
});

/** Decision 78A, C43.2-01: an answer about a new method is taken only when it can belong to the account. */
describe('a method said to be linked, beside the known ones', () => {
  const linked = (method: AccessMethod, n: number, linkedAt = AT) => ({
    ...identity(method, n),
    method,
    linkedAt,
  });
  const known = [
    { ...linked('google', 1), current: true },
    { ...linked('apple', 2), current: false },
    { ...linked('apple', 3), current: false },
  ];
  it.each<[string, ReturnType<typeof linked>, boolean]>([
    ['a new provider with a new identifier', linked('facebook', 4), true],
    ['one that is known already', linked('apple', 3), true],
    ['another provider with a known identifier', linked('facebook', 1), false],
    ['a known one with another date', linked('apple', 2, '2026-12-14T09:31:00.000Z'), false],
    ['a known provider with a new identifier', linked('google', 4), false],
  ])('%s', (_, answer, agrees) => {
    expect(agreesWith(known, answer)).toBe(agrees);
  });

  it('none is replaced, even when an answer that disagrees gets this far', async () => {
    const { access } = reader({ body: me({ identities: [identity('google')] }) });
    await access.read();
    access.linked(linked('apple', 1));
    expect(methods(access)).toEqual(['google']);
  });
});

/** Decision 73A, C4.1-01: what stands for a number is exactly what the server's `maskPhone` writes. */
describe('the masked number', () => {
  const withMask = (masked: unknown, methods = [identity('google')]) =>
    me({ phone: { masked, verifiedAt: AT }, identities: methods });

  it.each(Array.from({ length: 9 }, (_, n) => n + 7))('of a number with %i digits is shown', (digits) => {
    const masked = maskPhone(`+${'9617112340156789'.slice(0, digits)}`);
    expect(readAccountAccess(withMask(masked))?.phone).toEqual({ masked, verifiedAt: AT, signsIn: false });
  });

  it('is shown as *** when the server could not mask it better', () => {
    expect(maskPhone('unreadable')).toBe('***');
    expect(readAccountAccess(withMask('***'))?.phone?.masked).toBe('***');
  });

  it.each(MALFORMED)('%s is refused with the whole answer', (_, masked) => {
    expect(readAccountAccess(withMask(masked))).toBeNull();
    expect(readAccountAccess(withMask(masked, [identity('phone')]))).toBeNull();
  });
});

/**
 * Decision 73A: the server gives an account that signs in by phone its verified number in the same transaction, and
 * refuses to release or replace it while that method is linked. So the method without the number is no answer of it.
 */
describe('an answer that contradicts itself', () => {
  it.each<[string, object[]]>([
    ['the phone alone', [identity('phone')]],
    ['the phone beside others', [identity('google'), identity('phone', 2), identity('apple', 3)]],
  ])('%s signs in, but there is no number: refused as a whole', (_, identities) => {
    expect(readAccountAccess(me({ identities, phone: null }))).toBeNull();
    expect(readAccountAccess(me({ identities, phone: PHONE }))?.methods).toHaveLength(identities.length);
  });

  it('several methods of one kind contradict nothing', () => {
    const twice = me({ identities: [identity('apple'), identity('apple', 2)] });
    expect(readAccountAccess(twice)?.methods).toHaveLength(2);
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

  it.each<[string, unknown]>([
    ['a malformed number', me({ phone: { ...PHONE, masked: 'customer@example.com' } })],
    ['a method without its number', me({ identities: [identity('phone')] })],
  ])('%s when it opens is a failure that holds nothing of the answer', async (_, body) => {
    const { access } = reader({ body }, { body: APPLE });
    await access.read();
    expect(access.getState()).toEqual({ status: 'failed', error: { code: 'network' } });
    await access.read();
    expect(methods(access)).toEqual(['apple']);
  });

  it('a malformed number read later leaves what was good, marked as out of date', async () => {
    const good = me({ phone: PHONE });
    const { access } = reader({ body: good }, { body: me({ phone: { ...PHONE, masked: '12345' } }) });
    await access.read();
    await access.read();
    expect(access.getState()).toEqual({
      status: 'ready',
      value: readAccountAccess(good),
      stale: { code: 'network' },
    });
  });

  it('a refused answer that comes late changes nothing, before or after the page is left', async () => {
    const held = [gate(), gate()] as const;
    const bad = me({ phone: { ...PHONE, masked: '+96171123401' } });
    const { access } = reader({ body: bad, held: held[0] }, { body: APPLE }, { body: bad, held: held[1] });
    const first = access.read();
    await access.read();
    held[0].release();
    await first;
    expect(access.getState()).toEqual({ status: 'ready', value: readAccountAccess(APPLE) });
    const last = access.read();
    access.close();
    held[1].release();
    await last;
    expect(access.getState()).toEqual({ status: 'loading' });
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
