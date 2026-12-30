import type { AddableMethod } from '@tornaki/domain/identity';
import type { ProofMethod } from '@tornaki/domain/rewards';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMethodsFlow, type MethodsFlow } from '../src/profile/methods-flow';
import { flush } from './support/controls';
import { FakeApi } from './support/fake-api';
import { AT, idOf, LINK, ME, MethodsServer, removalOf } from './support/methods-server';

/**
 * Owner decision 78A: an answer that contradicts what is known of the account (C43.2-01), a removal that may no longer
 * be made (C43.2-02), and a change the server makes after the app gave it up (C43.2-03). Every order is staged with a
 * gate or a clock of the test, never by waiting. The way without trouble is in methods-flow.test.ts. Synthetic data only.
 */
const DEADLINE = 1000;
let api: FakeApi;
let server: MethodsServer;
let flow: MethodsFlow;
const session = { ended: vi.fn(), expect: vi.fn() };
const state = () => flow.getState();
const listed = () => {
  const access = flow.access.getState();
  return access.status === 'ready' ? access.value.methods.map(({ id, method }) => [id, method]) : access;
};
const expected = () => session.expect.mock.lastCall?.[0] as unknown;

async function start(...methods: ProofMethod[]) {
  api = new FakeApi();
  server = new MethodsServer(api, ...methods);
  server.recent = true;
  flow = createMethodsFlow({ call: server.call(), session, deadlineMs: DEADLINE });
  await flow.open();
}
const addApple = async (person = 'mine-apple') => {
  if (state().page === 'list') flow.link();
  await flush();
  flow.add('apple');
  await flush();
  await flow.confirmNew();
  const chosen = state().people.find(({ id }) => id === person);
  if (!chosen) throw new Error(`nobody called ${person}: ${JSON.stringify(state())}`);
  await flow.pick(chosen);
  await flush();
};
const ask = async (n: number) => {
  flow.askToRemove(idOf(n));
  await flush();
};
const remove = async (n: number) => {
  await ask(n);
  await flow.remove();
  await flush();
};
/** The app gives the request up while the server has not made the change yet; the answer lets it be made. */
async function delayed(key: string, act: () => Promise<void>) {
  const held = api.hold(key);
  const acting = act();
  await held.reached;
  await vi.advanceTimersByTimeAsync(DEADLINE);
  await acting;
  await flush();
  return () => {
    held.release();
    return flush();
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  session.ended.mockClear();
  session.expect.mockClear();
});
afterEach(() => void vi.useRealTimers());

/** An account with every kind of method Apple can be added to. */
const KNOWN = [
  [idOf(1), 'google'],
  [idOf(2), 'phone'],
];
const answerOf = (id: string, over: object = {}, alreadyLinked = false) => ({
  identity: { id, method: 'apple' as AddableMethod, linkedAt: AT, ...over },
  alreadyLinked,
});

describe('C43.2-01: a linking answer that contradicts the account', () => {
  beforeEach(() => start('google', 'phone'));

  it.each([
    ['the Google method', idOf(1), false],
    ['the Google method, as linked before', idOf(1), true],
    ['the WhatsApp method', idOf(2), false],
  ])('it carries the identifier of %s: that one stays, and nothing is claimed', async (_, id, already) => {
    api.answer(LINK, 201, answerOf(id, {}, already));
    // The first list was read when the page opened; the one after the answer fails.
    api.dropRequest(ME);
    await addApple();
    expect(listed()).toEqual(KNOWN);
    expect(state()).toMatchObject({ operation: 'unknown', outcome: null });
    expect(api.count(LINK)).toBe(1);
  });

  it('the account itself then decides: not linked', async () => {
    api.answer(LINK, 201, answerOf(idOf(1)));
    await addApple();
    expect(listed()).toEqual(KNOWN);
    expect(state()).toMatchObject({ operation: 'retry', outcome: null });
    expect(api.count(ME)).toBe(2);
  });

  it('or linked: seen, but not as what this request did', async () => {
    api.data.set(LINK, () => {
      server.has('apple');
      return answerOf(idOf(1));
    });
    await addApple();
    expect(listed()).toEqual([...KNOWN, [idOf(3), 'apple']]);
    expect(state().outcome).toEqual({ kind: 'present', method: 'apple' });
  });

  it('it names another Apple than the one a list has shown meanwhile', async () => {
    api.answer(LINK, 201, answerOf(idOf(8)));
    const held = api.hold(LINK);
    const adding = addApple();
    await held.reached;
    server.has('apple');
    await flow.refresh();
    api.dropRequest(ME);
    held.release();
    await adding;
    expect(listed()).toEqual([...KNOWN, [idOf(3), 'apple']]);
    expect(state()).toMatchObject({ operation: 'unknown', outcome: null });
  });

  it('it arrives after the page was left: still judged by what was known when it was sent', async () => {
    api.answer(LINK, 201, answerOf(idOf(1)));
    const held = api.hold(LINK, 'after');
    const adding = addApple();
    await held.reached;
    flow.leave();
    held.release();
    await adding;
    expect(state()).toMatchObject({ operation: 'unknown', outcome: null });
  });

  it.each([
    ['linked now', false, 'added'],
    ['linked before', true, 'already'],
  ])('a new identifier, %s, is taken; the one in use and the number stay', async (_, already, kind) => {
    api.answer(LINK, 201, answerOf(idOf(3), {}, already));
    api.dropRequest(ME);
    await addApple();
    expect(state()).toMatchObject({ operation: null, outcome: { kind, method: 'apple' } });
    const access = flow.access.getState();
    expect(access).toMatchObject({
      value: {
        methods: [{ current: true }, { current: false }, { id: idOf(3), method: 'apple', current: false }],
        phone: { signsIn: true },
      },
    });
  });

  it('a list that has shown it already agrees with the answer', async () => {
    const held = api.hold(LINK, 'after');
    const adding = addApple();
    await held.reached;
    await flow.refresh();
    held.release();
    await adding;
    expect(state().outcome).toEqual({ kind: 'added', method: 'apple' });
    expect(listed()).toEqual([...KNOWN, [idOf(3), 'apple']]);
  });

  it('two Google methods from before, and a number for contact only, stay as they are', async () => {
    await start('google');
    server.has('google', '2026-12-14T10:15:00.000Z', 'second-google');
    server.phone = { masked: '+120••••••01', verifiedAt: AT };
    await flow.refresh();
    api.answer(LINK, 201, answerOf(idOf(2)));
    api.dropRequest(ME);
    await addApple();
    expect(listed()).toEqual([
      [idOf(1), 'google'],
      [idOf(2), 'google'],
    ]);
    await flow.refresh();
    await flow.sendAgain();
    expect(state().outcome).toEqual({ kind: 'added', method: 'apple' });
    expect(flow.access.getState()).toMatchObject({ value: { phone: { signsIn: false } } });
  });
});

describe('C43.2-02: a removal in doubt is judged by the list read last', () => {
  it('A: it became the last method: explained, and not sent again', async () => {
    await start('phone', 'apple', 'google');
    server.usedBy.set(api.latest.id, idOf(2));
    server.remove(idOf(1));
    await flow.refresh();
    api.dropRequest(removalOf(2));
    const read = api.hold(ME);
    const removing = remove(2);
    await read.reached;
    server.remove(idOf(3));
    read.release();
    await removing;
    await flush();
    expect(state()).toMatchObject({
      page: 'list',
      operation: null,
      outcome: { kind: 'kept', method: 'apple' },
    });
    await flow.sendAgain();
    await flow.remove();
    await ask(2);
    expect(state().page).toBe('list');
    expect(api.count(removalOf(2))).toBe(1);
  });

  it('B: it can no longer be told from another one', async () => {
    await start('apple', 'google');
    server.has('google', AT, 'second-google');
    // The session was opened with one of the two Google methods, which tells them apart.
    server.usedBy.set(api.latest.id, idOf(2));
    await flow.refresh();
    api.dropRequest(removalOf(3));
    const read = api.hold(ME);
    const removing = remove(3);
    await read.reached;
    server.namesCurrent = false;
    read.release();
    await removing;
    await flush();
    expect(state()).toMatchObject({ page: 'list', outcome: { kind: 'kept', method: 'google' } });
    await flow.sendAgain();
    expect(api.count(removalOf(3))).toBe(1);
  });

  it('C: it was removed elsewhere', async () => {
    await start('google', 'apple');
    api.dropRequest(removalOf(2));
    const read = api.hold(ME);
    const removing = remove(2);
    await read.reached;
    server.remove(idOf(2));
    read.release();
    await removing;
    await flush();
    expect(state()).toMatchObject({ page: 'list', outcome: { kind: 'gone', method: 'apple' } });
    expect(api.count(removalOf(2))).toBe(1);
  });

  it('D: it may still be removed: a deliberate press sends it, once', async () => {
    await start('google', 'apple');
    api.dropRequest(removalOf(2));
    await remove(2);
    expect(state()).toMatchObject({ page: 'remove', operation: 'retry' });
    expect(api.count(removalOf(2))).toBe(1);
    await Promise.all([flow.sendAgain(), flow.sendAgain(), flow.remove()]);
    expect(api.count(removalOf(2))).toBe(2);
    expect(server.made).toEqual(['remove apple']);
    expect(state().outcome).toEqual({ kind: 'removed', method: 'apple' });
  });

  it('nothing is sent on a list that could not be read again', async () => {
    await start('google', 'apple');
    api.dropRequest(removalOf(2));
    await remove(2);
    api.dropRequest(ME);
    await flow.refresh();
    await flow.sendAgain();
    await flow.remove();
    expect(api.count(removalOf(2))).toBe(1);
  });

  it('a limit, and a list read while it was on its way that leaves no other method', async () => {
    await start('google', 'apple');
    server.refuse(removalOf(2), 429, 'rate_limited', { retryAfterSeconds: 300 });
    const held = api.hold(removalOf(2));
    const removing = remove(2);
    await held.reached;
    server.identities = server.identities.filter(({ id }) => id === idOf(2));
    await flow.refresh();
    held.release();
    await removing;
    expect(state()).toMatchObject({ page: 'list', operation: null, outcome: { kind: 'changed' } });
    await flow.sendAgain();
    expect(api.count(removalOf(2))).toBe(1);
  });

  it('the identifier now names another provider: that one is not removed', async () => {
    await start('google', 'apple');
    api.dropRequest(removalOf(2));
    const read = api.hold(ME);
    const removing = remove(2);
    await read.reached;
    server.identities = server.identities.map((entry) =>
      entry.id === idOf(2) ? { ...entry, method: 'facebook' } : entry,
    );
    read.release();
    await removing;
    await flush();
    expect(state()).toMatchObject({ page: 'list', outcome: { kind: 'changed' } });
    await flow.sendAgain();
    expect(api.count(removalOf(2))).toBe(1);
  });
});

describe('C43.2-03: the server makes the change after the app gave it up', () => {
  describe('adding', () => {
    beforeEach(() => start('google', 'phone'));

    it('made before the list was read: linked, without a claim that this request did it', async () => {
      api.loseResponse(LINK);
      await addApple();
      expect(state().outcome).toEqual({ kind: 'present', method: 'apple' });
    });

    it('made after it: never called failed; checking finds it, and nothing is sent twice', async () => {
      const make = await delayed(LINK, addApple);
      expect(state()).toMatchObject({
        operation: 'retry',
        outcome: null,
        doubt: { change: { method: 'apple' } },
      });
      await flow.refresh();
      await flow.refresh();
      expect(state()).toMatchObject({ page: 'control', operation: 'retry' });
      await make();
      await flow.refresh();
      expect(state()).toMatchObject({
        page: 'list',
        doubt: null,
        outcome: { kind: 'present', method: 'apple' },
      });
      expect(api.count(LINK)).toBe(1);
    });

    it('made after it, and the customer tries again: the same confirmation, linked once', async () => {
      const make = await delayed(LINK, addApple);
      await make();
      await flow.sendAgain();
      const [first, second] = server.bodies(LINK);
      expect(second).toEqual(first);
      expect(server.made).toEqual(['add apple']);
      expect(state()).toMatchObject({ doubt: null, outcome: { kind: 'added', method: 'apple' } });
    });

    it('cancelled meanwhile: not said to be unchanged, and found when the methods are read', async () => {
      const make = await delayed(LINK, addApple);
      flow.cancel();
      expect(state()).toMatchObject({ page: 'list', operation: null, outcome: { kind: 'unconfirmed' } });
      await make();
      await flow.refresh();
      expect(state()).toMatchObject({ doubt: null, outcome: { kind: 'present', method: 'apple' } });
    });

    it('left and opened again: said once more, then no longer', async () => {
      await delayed(LINK, addApple);
      flow.leave();
      await flow.open();
      expect(state()).toMatchObject({ page: 'list', operation: null, outcome: { kind: 'unconfirmed' } });
      flow.leave();
      await flow.open();
      expect(state()).toMatchObject({ page: 'list', outcome: null, doubt: null });
      expect(api.count(LINK)).toBe(1);
    });

    it('left, made, and opened again: found', async () => {
      const make = await delayed(LINK, addApple);
      flow.leave();
      await make();
      await flow.open();
      expect(state().outcome).toEqual({ kind: 'present', method: 'apple' });
    });

    it('begun anew with a new confirmation after it was made: not called unchanged', async () => {
      const make = await delayed(LINK, addApple);
      flow.cancel();
      const again = api.hold(LINK);
      const adding = addApple();
      await again.reached;
      await make();
      again.release();
      await adding;
      expect(server.made).toEqual(['add apple']);
      expect(state().outcome).toEqual({ kind: 'added', method: 'apple' });
    });

    it('another Apple was linked elsewhere, so the retry is refused: that is the word of the server', async () => {
      await delayed(LINK, addApple);
      server.has('apple', AT, 'second-apple');
      await flow.sendAgain();
      expect(state()).toMatchObject({ doubt: null, outcome: { kind: 'already', method: 'apple' } });
    });

    it('the same while confirming anew, where nothing was judged: not called unchanged', async () => {
      server.recent = false;
      flow.link();
      await flush();
      flow.add('apple');
      await flush();
      const confirmed = async () => {
        await flow.choose('google', 'en');
        const me = state().people.find(({ id }) => id === 'mine-google');
        if (me) await flow.pick(me);
        await flush();
      };
      await confirmed();
      api.dropRequest(LINK);
      await flow.confirmNew();
      const apple = state().people.find(({ id }) => id === 'mine-apple');
      if (apple) await flow.pick(apple);
      server.proof = null;
      await flow.readProof();
      server.refuse('POST /v1/me/identities/proof', 409, 'provider_already_linked');
      await confirmed();
      expect(state().outcome).toEqual({ kind: 'present', method: 'apple' });
    });

    it('a refusal of the retry is the word of the server: then nothing was changed', async () => {
      api.dropRequest(LINK);
      await addApple();
      server.refuse(LINK, 409, 'identity_linked_to_another_account');
      await flow.sendAgain();
      expect(state()).toMatchObject({ doubt: null, error: { code: 'identity_linked_to_another_account' } });
      flow.cancel();
      expect(state().outcome).toEqual({ kind: 'unchanged' });
    });

    it('a limit on the retry judged nothing: the doubt stays', async () => {
      api.dropRequest(LINK);
      await addApple();
      server.refuse(LINK, 429, 'rate_limited', { retryAfterSeconds: 300 });
      await flow.sendAgain();
      expect(state()).toMatchObject({ operation: 'retry', doubt: {}, error: { code: 'rate_limited' } });
      flow.cancel();
      expect(state().outcome).toEqual({ kind: 'unconfirmed' });
    });
  });

  describe('removing', () => {
    beforeEach(() => start('google', 'apple', 'facebook'));

    it('made after the list was read: never called failed; checking finds it', async () => {
      const make = await delayed(removalOf(2), () => remove(2));
      expect(state()).toMatchObject({ page: 'remove', operation: 'retry', outcome: null, doubt: {} });
      await make();
      await flow.refresh();
      expect(state()).toMatchObject({ page: 'list', outcome: { kind: 'gone', method: 'apple' } });
      expect(api.count(removalOf(2))).toBe(1);
    });

    it('made after it, and the customer tries again: the server says it is gone', async () => {
      const make = await delayed(removalOf(2), () => remove(2));
      await make();
      await flow.sendAgain();
      await flush();
      expect(state()).toMatchObject({ doubt: null, outcome: { kind: 'gone', method: 'apple' } });
      expect(server.made).toEqual(['remove apple']);
    });

    it('cancelled meanwhile: not said to be unchanged', async () => {
      const make = await delayed(removalOf(2), () => remove(2));
      flow.cancel();
      expect(state().outcome).toEqual({ kind: 'unconfirmed' });
      await make();
      await flow.refresh();
      expect(state().outcome).toEqual({ kind: 'gone', method: 'apple' });
    });

    it('another change is made meanwhile: only that one is reported', async () => {
      await delayed(removalOf(2), () => remove(2));
      flow.cancel();
      await remove(3);
      expect(state()).toMatchObject({ doubt: null, outcome: { kind: 'removed', method: 'facebook' } });
    });

    it('the method of this session: its late end is explained as not known, also after Cancel', async () => {
      const make = await delayed(removalOf(1), () => remove(1));
      expect(expected()).toBe('removalUnknown');
      flow.cancel();
      expect(expected()).toBe('removalUnknown');
      await flow.refresh();
      expect(expected()).toBe('removalUnknown');
      await make();
      await flow.refresh();
      expect(session.ended).not.toHaveBeenCalled();
      expect(expected()).toBe('removalUnknown');
      expect(flow.access.getState()).toMatchObject({ status: 'failed', error: { code: 'unauthenticated' } });
    });

    it('another customer: nothing of it reaches the next session', async () => {
      const make = await delayed(removalOf(1), () => remove(1));
      flow.leave();
      flow.dispose();
      session.expect.mockClear();
      const before = api.requests.length;
      await make();
      await flow.refresh();
      expect(session.expect).not.toHaveBeenCalled();
      expect(session.ended).not.toHaveBeenCalled();
      expect(createMethodsFlow({ call: server.call(), session }).getState()).toMatchObject({ doubt: null });
      expect(api.requests.slice(before).filter((key) => key !== ME)).toEqual([]);
    });
  });
});

describe('C43.2-R04: a new confirmation is wanted while a change is in doubt (decision 78B)', () => {
  /** The request is lost and the confirmation ends; the deliberate retry is told to confirm again. */
  const expireOnRetry = async () => {
    server.recent = false;
    await flow.sendAgain();
    await flush();
    expect(state()).toMatchObject({ operation: null, expired: true, doubt: {} });
  };
  const confirmByCode = async () => {
    await flow.choose('phone', 'en');
    expect(state().view).toBe('code');
    flow.setDigits('123456');
    await flow.checkCode();
    await flush();
  };
  const pickApple = async (person: string) => {
    await flow.confirmNew();
    const chosen = state().people.find(({ id }) => id === person);
    if (!chosen) throw new Error(`nobody called ${person}: ${JSON.stringify(state())}`);
    await flow.pick(chosen);
    await flush();
  };

  describe('adding', () => {
    beforeEach(async () => {
      await start('google', 'phone');
      api.dropRequest(LINK);
      await addApple();
      await expireOnRetry();
    });

    it('the doubt outlives the code; the answer to the new request ends it; nothing is sent by itself', async () => {
      await confirmByCode();
      expect(state()).toMatchObject({
        view: 'methods',
        expired: false,
        doubt: { change: { method: 'apple' } },
      });
      expect(api.count(LINK)).toBe(2);
      await pickApple('mine-apple');
      expect(state()).toMatchObject({ doubt: null, outcome: { kind: 'added', method: 'apple' } });
      expect(api.count(LINK)).toBe(3);
      expect(server.codes).toBe(1);
    });

    it('made late, and found while confirming again: linked, and the doubt is over', async () => {
      server.has('apple');
      await flow.refresh();
      expect(state()).toMatchObject({ page: 'list', doubt: null, outcome: { kind: 'present' } });
    });

    it('cancelled, or left and opened again: not called unchanged', async () => {
      await flow.choose('phone', 'en');
      flow.leave();
      await flow.open();
      expect(state()).toMatchObject({ page: 'list', doubt: {}, outcome: { kind: 'unconfirmed' } });
    });

    it('the refusal of another sign-in is no word about the first request', async () => {
      await confirmByCode();
      await pickApple('other-apple');
      expect(state()).toMatchObject({ doubt: {}, error: { code: 'identity_linked_to_another_account' } });
      flow.cancel();
      expect(state().outcome).toEqual({ kind: 'unconfirmed' });
    });

    it('the first request was made meanwhile, and another Apple is refused: linked, not unchanged', async () => {
      await confirmByCode();
      server.has('apple');
      server.refuse(LINK, 409, 'provider_already_linked');
      await pickApple('other-apple');
      expect(state()).toMatchObject({ doubt: null, outcome: { kind: 'present', method: 'apple' } });
    });
  });

  describe('removing', () => {
    beforeEach(async () => {
      await start('google', 'apple', 'phone', 'facebook');
      api.dropRequest(removalOf(2));
      await remove(2);
      await expireOnRetry();
    });

    it('the doubt outlives the code, and the answer to the next press ends it', async () => {
      flow.verify();
      await confirmByCode();
      expect(state()).toMatchObject({ page: 'remove', doubt: { change: { method: 'apple' } } });
      expect(api.count(removalOf(2))).toBe(2);
      await flow.remove();
      expect(state()).toMatchObject({ doubt: null, outcome: { kind: 'removed', method: 'apple' } });
    });

    it('Back from the check, then Cancel: not called unchanged', async () => {
      flow.verify();
      expect(flow.back()).toBe(true);
      expect(state()).toMatchObject({ page: 'remove', doubt: {} });
      flow.cancel();
      expect(state().outcome).toEqual({ kind: 'unconfirmed' });
    });
  });
});
