import { describe, expect, it } from 'vitest';
import { NetworkError, type SessionClient } from '../lib/session-client';
import { browser, elapse, outcome, Storage, useFakeTime } from './support/session-browser';

/**
 * Owner decision 62A, P06-R07: a late notice of a refresh another tab gave up must not cancel a Try again
 * that began after that give-up (CI run 51546205690), while a give-up that really came after it still stops
 * it (P04-21). Every order is made by hand: notices are held and heard when the test says so.
 */
useFakeTime();

const gate = () => {
  let open: () => void = () => undefined;
  const until = new Promise<void>((resolve) => (open = resolve));
  return { until, open };
};
const isGiveUp = (message: unknown) => (message as { type?: string }).type === 'refresh-unanswered';

/** Tabs of one signed-in account whose access has expired. */
function expired(tabs: Parameters<typeof browser>[0], ...rest: [Storage?, { channels?: boolean }?]) {
  const b = browser(tabs, rest[0], rest[1]);
  const signedIn = b.server.signIn('user-a');
  for (const tab of b.tabs) tab.adopt(signedIn);
  for (const messages of b.held) messages.length = 0;
  b.server.expired = true;
  const tab = (index: number) => b.tabs[index] as SessionClient;
  /** The give-up notices held for a tab, oldest first. */
  const notices = (index: number) => (b.held[index] ?? []).filter(isGiveUp);
  /** Tab `index` refreshes, is never answered, and gives up. */
  const giveUp = async (index: number) => {
    b.server.fates.push('silent');
    const refresh = outcome(tab(index).refresh());
    await elapse(10_000);
    expect(refresh.error).toBeInstanceOf(NetworkError);
  };
  /** Tab `index` presses Try again; `during` happens while its session question is on its way. */
  const tryAgain = async (index: number, during: () => void | Promise<void> = () => undefined) => {
    const question = gate();
    b.server.probe = question.until;
    const again = outcome(tab(index).confirm());
    await elapse(0);
    await during();
    question.open();
    await elapse(20_000);
    expect(again.done).toBe(true);
    return again.value;
  };
  return { ...b, tab, notices, giveUp, tryAgain };
}

describe('a late notice of a give-up that came before Try again (P06-R07)', () => {
  it('heard during Try again, the order of CI run 51546205690: the refresh is sent, once', async () => {
    const b = expired([0, 'held']);
    await b.giveUp(0);
    expect(b.notices(1)).toHaveLength(1);
    expect(await b.tryAgain(1, () => b.hear(1, b.notices(1)[0]))).toBe('same');
    expect(b.server.presented).toEqual(['r1', 'r1']); // the given-up one, never received, and this one
    expect(b.server.rotations).toBe(1);
    expect(b.server.revoked).toEqual([]);
  });

  it('heard before Try again, after it, or never: the same', async () => {
    for (const when of ['before', 'after', 'never']) {
      const b = expired([0, 'held']);
      await b.giveUp(0);
      if (when === 'before') b.hear(1, b.notices(1)[0]);
      expect(await b.tryAgain(1)).toBe('same');
      if (when === 'after') b.hear(1, b.notices(1)[0]);
      expect(b.server.presented).toEqual(['r1', 'r1']);
      expect(b.server.revoked).toEqual([]);
    }
  });

  it('heard again and again: a repeated notice is the same give-up, with or without shared storage', async () => {
    for (const broken of [false, true]) {
      const storage = new Storage();
      storage.broken = broken;
      const b = expired([0, 'held'], storage);
      await b.giveUp(0);
      const [notice] = b.notices(1);
      b.hear(1, notice);
      b.hear(1, notice);
      expect(await b.tryAgain(1, () => b.hear(1, notice))).toBe('same');
      expect(b.server.revoked).toEqual([]);
    }
  });

  it('two give-ups heard in either order, by a tab that saw only the second marker', async () => {
    for (const order of [
      [0, 1],
      [1, 0],
    ]) {
      const b = expired([0, 0, 'held']);
      await b.giveUp(0);
      await b.giveUp(1);
      const notices = b.notices(2);
      expect(notices).toHaveLength(2);
      const heard = () => order.forEach((index) => b.hear(2, notices[index]));
      expect(await b.tryAgain(2, heard)).toBe('same');
      expect(b.server.presented).toEqual(['r1', 'r1', 'r1']);
      expect(b.server.rotations).toBe(1);
      expect(b.server.revoked).toEqual([]);
    }
  });

  it('a notice from before a sign-in in this tab does not stop the new session', async () => {
    const b = expired([0, 'held']);
    await b.giveUp(0);
    b.tab(1).adopt(b.server.signIn('user-b'));
    b.server.expired = true;
    expect(await b.tryAgain(1, () => b.hear(1, b.notices(1)[0]))).toBe('same');
    expect(b.tab(1).state?.user.id).toBe('user-b');
    expect(b.server.revoked).toEqual([]);
  });

  it('several tabs press Try again at once: no used token is sent, nobody is signed out', async () => {
    for (const delays of [
      [0, 0, 0, 0],
      [0, 1_500, 1_500, null],
      [0, null, null, null],
    ]) {
      const b = expired(delays);
      await b.giveUp(0);
      const all = b.tabs.map((tab) => outcome(tab.confirm()));
      await elapse(20_000);
      expect(all.map((one) => one.value)).toEqual(['same', 'same', 'same', 'same']);
      const [, ...recovery] = b.server.presented;
      expect(new Set(recovery).size).toBe(recovery.length);
      expect(b.server.revoked).toEqual([]);
    }
  });
});

describe('what still stops a refresh (P04-21 kept)', () => {
  /** Tab 1's Try again waits for the lock while tab 0's own refresh gives up again. */
  async function newerGiveUp(b: ReturnType<typeof expired>) {
    await b.giveUp(0);
    if (b.notices(1)[0]) b.hear(1, b.notices(1)[0]);
    b.server.fates.push('silent');
    const second = outcome(b.tab(0).refresh());
    await elapse(5_000);
    const waiting = outcome(b.tab(1).confirm());
    return { second, waiting };
  }

  it('a newer give-up during the recovery, known from the marker alone', async () => {
    const b = expired([0, null]);
    const { second, waiting } = await newerGiveUp(b);
    await elapse(20_000);
    expect(second.error).toBeInstanceOf(NetworkError);
    expect(waiting.value).toBe('unknown');
    expect(b.server.presented).toEqual(['r1', 'r1']); // both tab 0's; tab 1 sent nothing
    expect(b.server.revoked).toEqual([]);
  });

  it('a newer give-up during the recovery, known from the notice alone (no shared storage)', async () => {
    const storage = new Storage();
    storage.broken = true;
    const b = expired([0, 'held'], storage);
    const { waiting } = await newerGiveUp(b);
    await elapse(3_500); // tab 0 has given up and keeps the lock a moment longer
    expect(b.notices(1)).toHaveLength(2);
    b.hear(1, b.notices(1)[1]);
    await elapse(20_000);
    expect(waiting.value).toBe('unknown');
    expect(b.server.presented).toEqual(['r1', 'r1']);
  });

  it('a give-up that cannot be placed stops one attempt only: no storage, or a tab of an earlier release', async () => {
    for (const legacy of [false, true]) {
      const storage = new Storage();
      storage.broken = !legacy;
      const b = expired([0, 'held'], storage);
      await b.giveUp(0);
      const notice = legacy ? { type: 'refresh-unanswered' } : b.notices(1)[0];
      expect(await b.tryAgain(1, () => b.hear(1, notice))).toBe('unknown');
      expect(b.server.presented).toEqual(['r1']);
      expect(await b.tryAgain(1)).toBe('same');
      expect(b.server.revoked).toEqual([]);
    }
  });

  it('without BroadcastChannel: a waiting tab is stopped by the marker, and Try again recovers', async () => {
    const b = expired([0, 0], new Storage(), { channels: false });
    b.server.fates.push('silent');
    const first = outcome(b.tab(0).refresh());
    await elapse(5_000);
    const waiting = outcome(b.tab(1).confirm());
    await elapse(20_000);
    expect(first.error).toBeInstanceOf(NetworkError);
    expect(waiting.value).toBe('unknown');
    expect(b.server.presented).toEqual(['r1']);
    expect(await b.tryAgain(1)).toBe('same');
    expect(b.server.revoked).toEqual([]);
  });

  it('the notice names give-ups only: random IDs, nothing of the session', async () => {
    const b = expired([0, 0, 'held']);
    await b.giveUp(0);
    await b.giveUp(1);
    const [first, second] = b.notices(2) as { id: string; replaced: string | null }[];
    expect(Object.keys(first as object).sort()).toEqual(['id', 'replaced', 'type']);
    expect(first?.replaced).toBeNull();
    expect(second?.replaced).toBe(first?.id);
    expect(JSON.stringify([first, second])).not.toMatch(/"(r1|a1|c1|user-a)"/);
  });
});

describe('the session decides, not the notices', () => {
  it('signed out elsewhere during Try again: nothing comes back', async () => {
    const b = expired([0, 'held', 0]);
    await b.giveUp(0);
    const value = await b.tryAgain(1, () => {
      b.server.jar = null;
      b.hear(1, b.notices(1)[0]);
      b.channels[2]?.postMessage({ type: 'signed-out' });
      b.hear(1, { type: 'signed-out' });
    });
    expect(value).toBe('changed');
    expect(b.tabs.map((tab) => tab.state)).toEqual([null, null, null]);
    // What this tab still asked carried no cookie: no token was presented again.
    expect(b.server.presented).toEqual(['r1', '']);
    expect(b.server.rotations).toBe(0);
  });

  it('another account signs in during Try again: this tab shows that account, and its session survives', async () => {
    const b = expired([0, 'held', 0]);
    await b.giveUp(0);
    const value = await b.tryAgain(1, () => {
      b.server.expired = false;
      b.tab(2).adopt(b.server.signIn('user-b'));
      for (const message of [...(b.held[1] ?? [])]) b.hear(1, message);
    });
    // The sign-in removed the marker, so this attempt ends unconfirmed (fail-safe, as before), without a request.
    expect(value).toBe('unknown');
    expect(b.tab(1).state?.user.id).toBe('user-b');
    expect(b.server.presented).toEqual(['r1']);
    expect(await b.tryAgain(1)).toBe('same');
    expect(b.tab(1).state?.user.id).toBe('user-b');
    expect(b.server.revoked).toEqual([]);
  });

  it('an ended refresh token: the page signs out instead of trying again and again', async () => {
    const b = expired([0, 'held']);
    await b.giveUp(0);
    b.server.current.set('user-a', ''); // ended on the server
    expect(await b.tryAgain(1, () => b.hear(1, b.notices(1)[0]))).toBe('changed');
    expect(b.tab(1).state).toBeNull();
    expect(b.server.presented).toEqual(['r1', 'r1']);
  });

  it('the given-up request took effect after all: its session ends on purpose, with no rotation before', async () => {
    const b = expired([0, 'held']);
    b.server.fates.push('late');
    const first = outcome(b.tab(0).refresh());
    await elapse(10_000);
    expect(first.error).toBeInstanceOf(NetworkError);
    b.server.late[0]?.(); // rotated; the browser never got the new cookies
    b.server.expired = false;
    expect(await b.tryAgain(1, () => b.hear(1, b.notices(1)[0]))).toBe('changed');
    expect(b.tab(1).state).toBeNull();
    expect(b.server.presented).toEqual(['r1', 'r1']);
    expect(b.server.rotations).toBe(1);
    expect(b.server.revoked).toEqual(['user-a']);
  });
});
