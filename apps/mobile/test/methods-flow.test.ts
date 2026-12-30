import type { ProofMethod } from '@tornaki/domain/rewards';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMethodsFlow, type MethodsFlow } from '../src/profile/methods-flow';
import { flush } from './support/controls';
import { FakeApi } from './support/fake-api';
import {
  ASK_CODE,
  CHECK_CODE,
  idOf,
  LINK,
  MASKED,
  ME,
  MethodsServer,
  PROVE,
  READ_PROOF,
  removalOf,
} from './support/methods-server';

/**
 * Adding and removing sign-in methods (owner decision 78, Stage C4.3.2), without React: which way it goes, what is sent
 * and how often, and what is said when an answer is refused, lost or late. Pages: component/methods.test.tsx; the real
 * API: methods-flow.int.test.ts. Synthetic data only.
 */
const START = Date.parse('2026-12-14T09:30:00.000Z');
let api: FakeApi;
let server: MethodsServer;
let flow: MethodsFlow;
let now: number;
const session = { ended: vi.fn(), expect: vi.fn() };
const state = () => flow.getState();
const shown = () => {
  const access = flow.access.getState();
  return access.status === 'ready' ? access.value.methods.map(({ method }) => method) : access.status;
};
/** What the session is told to say, should it turn out to have ended. */
const expected = () => session.expect.mock.lastCall?.[0] as unknown;

function start(...methods: ProofMethod[]) {
  api = new FakeApi();
  server = new MethodsServer(api, ...methods);
  flow = createMethodsFlow({
    call: server.call(),
    session,
    clocks: () => ({ steady: now - START, wall: now }),
  });
  return flow.open();
}
const pick = async (id: string) => {
  const person = state().people.find((one) => one.id === id);
  if (!person) throw new Error(`nobody called ${id}: ${JSON.stringify(state())}`);
  await flow.pick(person);
  await flush();
};
/** From the list to the control check for Apple. */
const toControl = async (method: 'apple' | 'facebook' = 'apple') => {
  flow.link();
  await flush();
  flow.add(method);
  await flush();
};
const proveWith = async (id = 'mine-google') => {
  await flow.choose('google', 'en');
  await pick(id);
};
const addApple = async (person = 'mine-apple') => {
  await flow.confirmNew();
  await pick(person);
};
/** The question about a method, confirmed. */
const toQuestion = async (n: number) => {
  flow.askToRemove(idOf(n));
  await flush();
  flow.verify();
  await proveWith();
};

beforeEach(async () => {
  now = START;
  session.ended.mockClear();
  session.expect.mockClear();
  await start('google', 'facebook');
});

describe('adding a method', () => {
  it('confirms the account, then the provider, and adds it once', async () => {
    await toControl();
    expect(state()).toMatchObject({ page: 'control', change: { operation: 'add', method: 'apple' } });
    await flow.confirmNew();
    expect(state().view).toBe('methods');
    await proveWith();
    expect(server.bodies(PROVE)).toEqual([
      {
        change: { operation: 'add', method: 'apple' },
        credential: expect.stringMatching(/^fake-mine-google\./),
      },
    ]);
    expect(state()).toMatchObject({ page: 'control', view: 'methods', error: null });
    expect(flow.allowed()).toBe(true);
    expect(api.count(LINK)).toBe(0);
    await addApple();
    expect(state()).toMatchObject({
      page: 'list',
      change: null,
      outcome: { kind: 'added', method: 'apple' },
    });
    expect(shown()).toEqual(['google', 'facebook', 'apple']);
    expect(server.made).toEqual(['add apple']);
    // Never a sign-in, which could open another account.
    expect(api.requests.filter((key) => key.includes('/auth/sessions'))).toEqual([]);
  });

  it('a recent sign-in goes on to the provider without another confirmation', async () => {
    server.recent = true;
    await toControl();
    await addApple();
    expect(server.made).toEqual(['add apple']);
    expect(api.count(PROVE)).toBe(0);
  });

  it.each(['google', 'apple', 'facebook'] as const)(
    '%s is added to an account without it',
    async (method) => {
      await start('phone');
      server.recent = true;
      flow.link();
      await flush();
      expect(flow.choices()).toEqual(['google', 'apple', 'facebook']);
      flow.add(method);
      await flush();
      await flow.confirmNew();
      expect(state().people.every((person) => person.method === method)).toBe(true);
      await pick(`mine-${method}`);
      expect(state().outcome).toEqual({ kind: 'added', method });
      expect(shown()).toEqual(['phone', method]);
      expect(server.made).toEqual([`add ${method}`]);
    },
  );

  it('with a WhatsApp code: the app names the change and the language, never a number', async () => {
    await start('google', 'phone');
    await toControl();
    await flow.choose('phone', 'ar');
    expect(server.bodies(ASK_CODE)).toEqual([
      { change: { operation: 'add', method: 'apple' }, locale: 'ar' },
    ]);
    expect(state()).toMatchObject({ view: 'code', code: { challenge: { maskedPhone: MASKED } } });
    flow.setDigits('123456');
    await flow.checkCode();
    expect(state()).toMatchObject({ page: 'control', view: 'methods', code: null });
    expect(flow.allowed()).toBe(true);
    expect(server.codes).toBe(1);
  });

  it('a code asked for one change is not offered for another', async () => {
    await start('google', 'phone');
    await toControl();
    await flow.choose('phone', 'en');
    flow.cancel();
    await toControl('facebook');
    expect(state().code).toBeNull();
    await flow.choose('phone', 'en');
    expect(server.bodies(ASK_CODE)).toHaveLength(2);
  });

  it('left and begun again, the open code of the same change still serves', async () => {
    await start('google', 'phone');
    await toControl();
    await flow.choose('phone', 'en');
    flow.cancel();
    await toControl();
    await flow.choose('phone', 'en');
    expect(state().view).toBe('code');
    expect(server.codes).toBe(1);
  });

  it('offers only what is not linked, and nothing where no provider can be asked', async () => {
    expect(flow.choices()).toEqual(['apple']);
    flow.link();
    flow.add('google');
    await flush();
    flow.add('google');
    expect(state().page).toBe('add');
    flow.cancel();
    api.answer('GET /v1/auth/config', 200, { authMode: 'disabled' });
    flow.link();
    await flush();
    expect(state().offer).toBe('unavailable');
    flow.add('apple');
    expect(state().page).toBe('add');
  });

  it('the offer that cannot be read is a failure, and read again', async () => {
    api.dropRequest('GET /v1/auth/config');
    flow.link();
    await flush();
    expect(state().offer).toMatchObject({ code: 'network' });
    await flow.readOffer();
    expect(state().offer).toBe('open');
  });

  it("somebody else's sign-in is refused, and nothing is joined or changed", async () => {
    server.recent = true;
    await toControl();
    await addApple('other-apple');
    expect(state()).toMatchObject({
      page: 'control',
      operation: null,
      error: { code: 'identity_linked_to_another_account' },
    });
    expect(server.made).toEqual([]);
    expect(shown()).toEqual(['google', 'facebook']);
  });

  it('the wrong account at the provider does not confirm this one', async () => {
    await toControl();
    server.identities = server.identities.map((entry) => ({ ...entry, person: 'nobody' }));
    await proveWith();
    expect(state()).toMatchObject({ page: 'control', error: { code: 'identity_not_linked' } });
    expect(flow.allowed()).toBe(false);
  });

  it('a confirmation that ended is asked for again, and nothing is sent by itself', async () => {
    await toControl();
    await proveWith();
    server.proof = null;
    await addApple();
    expect(state()).toMatchObject({ page: 'control', operation: null, expired: true });
    expect(flow.allowed()).toBe(false);
    expect(api.count(LINK)).toBe(1);
    await proveWith();
    expect(state().expired).toBe(false);
    await addApple();
    expect(server.made).toEqual(['add apple']);
  });

  it('added on another device meanwhile: the list says so', async () => {
    await toControl();
    server.has('apple');
    await flow.refresh();
    expect(state()).toMatchObject({ page: 'list', outcome: { kind: 'already', method: 'apple' } });
  });

  it('a refusal of the change while confirming leads back to the methods', async () => {
    await toControl();
    server.refuse(PROVE, 409, 'provider_already_linked');
    await proveWith();
    expect(state()).toMatchObject({ page: 'list', outcome: { kind: 'already', method: 'apple' } });
  });

  it.each([
    [
      'another provider',
      { identity: { id: idOf(9), method: 'google', linkedAt: '2026-12-14T09:30:00.000Z' } },
    ],
    ['no identity', { alreadyLinked: false }],
    ['nothing', null],
  ])('a success that names %s is not taken for one', async (_, body) => {
    server.recent = true;
    await toControl();
    api.answer(LINK, 201, body);
    await addApple();
    expect(state()).toMatchObject({ page: 'control', operation: 'retry', outcome: null });
  });
});

describe('an answer that never came, for an added method', () => {
  beforeEach(async () => {
    server.recent = true;
    await toControl();
  });

  it('made: the list shows it, and nothing is sent twice', async () => {
    api.loseResponse(LINK);
    await addApple();
    expect(state()).toMatchObject({ page: 'list', outcome: { kind: 'present', method: 'apple' } });
    expect(api.count(LINK)).toBe(1);
  });

  it('not on the list: said to be unconfirmed, and the next press presents the same confirmation', async () => {
    api.dropRequest(LINK);
    await addApple();
    expect(state()).toMatchObject({ page: 'control', operation: 'retry' });
    await flow.sendAgain();
    const [first, second] = server.bodies(LINK);
    expect(second).toEqual(first);
    expect(server.made).toEqual(['add apple']);
    expect(state().outcome).toEqual({ kind: 'added', method: 'apple' });
  });

  it('unknown while the list cannot be read either: neither is claimed, and nothing can be sent', async () => {
    api.loseResponse(LINK);
    api.dropRequest(ME);
    await addApple();
    expect(state()).toMatchObject({ operation: 'unknown', outcome: null });
    await flow.sendAgain();
    await flow.confirmNew();
    flow.cancel();
    flow.link();
    expect(state()).toMatchObject({ operation: 'unknown' });
    expect(api.count(LINK)).toBe(1);
    await flow.refresh();
    expect(state().outcome).toEqual({ kind: 'present', method: 'apple' });
  });

  it('the doubt outlives the page, and is settled when it is opened again', async () => {
    const held = api.hold(LINK, 'after');
    api.loseResponse(LINK);
    await flow.confirmNew();
    const sent = pick('mine-apple');
    await held.reached;
    flow.leave();
    held.release();
    await sent;
    expect(state().operation).toBe('unknown');
    expect(flow.access.getState()).toEqual({ status: 'loading' });
    await flow.open();
    expect(state()).toMatchObject({ operation: null, outcome: { kind: 'present', method: 'apple' } });
    expect(api.count(LINK)).toBe(1);
  });

  it('a list read before it was sent says nothing about it', async () => {
    const old = api.hold(ME, 'after');
    const reading = flow.refresh();
    await old.reached;
    await flush();
    api.loseResponse(LINK);
    api.dropRequest(ME);
    await addApple();
    old.release();
    await reading;
    expect(state().operation).toBe('unknown');
  });
});

describe('removing another method', () => {
  it('asks first, confirms for exactly that method, and removes it once', async () => {
    flow.askToRemove(idOf(2));
    await flush();
    expect(state()).toMatchObject({ page: 'remove', change: { operation: 'remove', identityId: idOf(2) } });
    await flow.remove();
    expect(api.count(removalOf(2))).toBe(0);
    flow.verify();
    await proveWith();
    expect(server.bodies(PROVE)[0]).toMatchObject({ change: { operation: 'remove', identityId: idOf(2) } });
    // The confirmation leads back to the question, and removes nothing.
    expect(state().page).toBe('remove');
    expect(server.made).toEqual([]);
    await Promise.all([flow.remove(), flow.remove()]);
    expect(api.count(removalOf(2))).toBe(1);
    expect(state()).toMatchObject({ page: 'list', outcome: { kind: 'removed', method: 'facebook' } });
    expect(shown()).toEqual(['google']);
    expect(session.ended).not.toHaveBeenCalled();
    expect(expected()).toBeNull();
  });

  it('a confirmation for one method does not serve another', async () => {
    await start('google', 'facebook', 'apple');
    await toQuestion(2);
    flow.cancel();
    expect(state().outcome).toEqual({ kind: 'unchanged' });
    flow.askToRemove(idOf(3));
    await flush();
    expect(flow.allowed()).toBe(false);
    await flow.remove();
    expect(server.made).toEqual([]);
  });

  it.each<[string, () => void]>([
    ['WhatsApp', () => flow.askToRemove(idOf(2))],
    ['an unknown one', () => flow.askToRemove(idOf(9))],
  ])('%s cannot be asked for', async (_, ask) => {
    await start('google', 'phone');
    ask();
    expect(state().page).toBe('list');
  });

  it('nor the only one, nor one on a list that may be out of date', async () => {
    await start('google');
    flow.askToRemove(idOf(1));
    expect(state().page).toBe('list');
    await start('google', 'facebook');
    api.dropRequest(ME);
    await flow.refresh();
    flow.askToRemove(idOf(2));
    flow.link();
    expect(state().page).toBe('list');
  });

  it('two of one provider: the one that was named, and only that', async () => {
    await start('google');
    server.has('google', '2026-12-14T10:15:00.000Z', 'second-google');
    await flow.refresh();
    server.recent = true;
    flow.askToRemove(idOf(2));
    await flush();
    await flow.remove();
    expect(server.identities.map(({ id }) => id)).toEqual([idOf(1)]);
  });

  it('removed on another device while the question is open: said, and nothing is sent', async () => {
    await toQuestion(2);
    server.remove(idOf(2));
    await flow.refresh();
    expect(state()).toMatchObject({ page: 'list', outcome: { kind: 'gone', method: 'facebook' } });
    expect(api.count(removalOf(2))).toBe(0);
  });

  it.each([
    [404, 'identity_not_found', { kind: 'gone', method: 'facebook' }],
    [409, 'last_identity', { kind: 'refused', error: { code: 'last_identity' } }],
    [
      409,
      'sign_in_method_not_removable',
      { kind: 'refused', error: { code: 'sign_in_method_not_removable' } },
    ],
  ])('the server refuses with %i %s: the list, and why', async (status, code, outcome) => {
    await toQuestion(2);
    server.refuse(removalOf(2), status, code);
    await flow.remove();
    await flush();
    expect(state()).toMatchObject({ page: 'list', operation: null, outcome });
    expect(expected()).toBeNull();
  });

  it('a limit keeps the question and the operation; the next press sends it', async () => {
    await toQuestion(2);
    server.refuse(removalOf(2), 429, 'rate_limited', { retryAfterSeconds: 300 });
    await flow.remove();
    expect(state()).toMatchObject({ page: 'remove', operation: 'retry', error: { code: 'rate_limited' } });
    await flow.sendAgain();
    expect(server.made).toEqual(['remove facebook']);
  });

  it('a lost answer: gone, still linked, or not known', async () => {
    await toQuestion(2);
    api.dropRequest(removalOf(2));
    await flow.remove();
    await flush();
    expect(state()).toMatchObject({ page: 'remove', operation: 'retry' });
    api.loseResponse(removalOf(2));
    api.dropRequest(ME);
    await flow.remove();
    await flush();
    expect(state().operation).toBe('unknown');
    await flow.remove();
    expect(api.count(removalOf(2))).toBe(2);
    await flow.refresh();
    expect(state().outcome).toEqual({ kind: 'gone', method: 'facebook' });
    expect(server.made).toEqual(['remove facebook']);
  });

  it('a success without the 204 is not taken for one', async () => {
    await toQuestion(2);
    api.answer(removalOf(2), 200, {});
    await flow.remove();
    await flush();
    expect(state()).toMatchObject({ page: 'remove', operation: 'retry', outcome: null });
  });
});

describe('removing the method of this session', () => {
  beforeEach(async () => {
    server.recent = true;
    flow.askToRemove(idOf(1));
    await flush();
  });

  it('confirmed: the session is told that it ended, and nothing more is asked', async () => {
    const before = api.requests.length;
    await flow.remove();
    expect(session.ended.mock.calls).toEqual([['methodRemoved']]);
    expect(api.requests.slice(before)).toEqual([removalOf(1)]);
  });

  it('its answer lost, and the session refused: only that nobody knows', async () => {
    api.loseResponse(removalOf(1));
    await flow.remove();
    await flush();
    expect(expected()).toBe('removalUnknown');
    expect(session.ended).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ operation: 'unknown', outcome: null });
  });

  it('never arrived, and the session lives: the question again, without a claim', async () => {
    api.dropRequest(removalOf(1));
    await flow.remove();
    await flush();
    expect(state()).toMatchObject({ page: 'remove', operation: 'retry' });
    expect(session.ended).not.toHaveBeenCalled();
  });
});

describe('a server that does not say which method is in use', () => {
  beforeEach(async () => {
    await start('google', 'facebook');
    server.namesCurrent = false;
    server.recent = true;
    await flow.refresh();
  });
  const remove = async (n: number) => {
    flow.askToRemove(idOf(n));
    await flush();
    await flow.remove();
    await flush();
  };

  it('another method: removed, and the session goes on', async () => {
    await remove(2);
    expect(state().outcome).toEqual({ kind: 'removed', method: 'facebook' });
    expect(expected()).toBeNull();
  });

  it('its own: the refusal that follows is explained by the confirmed removal', async () => {
    await remove(1);
    expect(expected()).toBe('methodRemoved');
    expect(session.ended).not.toHaveBeenCalled();
  });
});

describe('another session, or none', () => {
  it('late answers change nothing, end nothing and send nothing', async () => {
    server.recent = true;
    flow.askToRemove(idOf(1));
    await flush();
    const held = api.hold(removalOf(1), 'after');
    const sent = flow.remove();
    await held.reached;
    flow.leave();
    flow.dispose();
    const [before, requests] = [state(), api.requests.length];
    held.release();
    await sent;
    await flush();
    expect(session.ended).not.toHaveBeenCalled();
    expect(state()).toBe(before);
    expect(api.requests).toHaveLength(requests);
    expect(flow.access.getState()).toEqual({ status: 'loading' });
  });

  it('one flow never sees the change of another', async () => {
    const other = createMethodsFlow({ call: server.call(), session });
    server.recent = true;
    await toControl();
    expect(other.getState()).toMatchObject({ page: 'list', change: null, outcome: null });
  });
});

describe('Back', () => {
  it('goes one step at a time, and leaves from the first page', async () => {
    await start('google', 'phone');
    await toControl();
    await flow.choose('phone', 'en');
    for (const at of [
      { page: 'control', view: 'methods' },
      { page: 'add' },
      { page: 'list', outcome: null },
    ]) {
      expect(flow.back()).toBe(true);
      expect(state()).toMatchObject(at);
    }
    expect(flow.back()).toBe(false);
  });

  it('while a change is on its way it leaves, and cancels nothing', async () => {
    await toQuestion(2);
    const held = api.hold(removalOf(2));
    const sent = flow.remove();
    await held.reached;
    expect(flow.back()).toBe(false);
    expect(state().operation).toBe('sending');
    held.release();
    await sent;
    expect(state().outcome).toEqual({ kind: 'removed', method: 'facebook' });
  });

  it('from the check of a removal to its question', async () => {
    flow.askToRemove(idOf(2));
    await flush();
    flow.verify();
    expect(state().page).toBe('control');
    flow.back();
    expect(state().page).toBe('remove');
  });
});

it('nothing typed, confirmed or presented is left once the pages are gone', async () => {
  await start('google', 'phone');
  await toControl();
  await flow.choose('phone', 'en');
  flow.setDigits('123');
  flow.leave();
  expect(JSON.stringify(state())).not.toMatch(/"123"|fake-/);
  flow.dispose();
  expect(state().code).toBeNull();
  expect(api.count(CHECK_CODE)).toBe(0);
  expect(api.count(READ_PROOF)).toBe(1);
});
