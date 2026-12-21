import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountPresence } from '../lib/account-presence';
import type { Continuity } from '../lib/session-client';

/** When a page may show its account's data again (owner decision 46, P04-18). Each question is answered by the test. */
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function page() {
  const questions: { answer: (value: Continuity) => void; fail: () => void }[] = [];
  const shown: string[] = [];
  const presence = new AccountPresence(
    () =>
      new Promise((resolve, reject) => questions.push({ answer: resolve, fail: () => reject(new Error()) })),
    (state) => void shown.push(state),
    10_000,
  );
  const settle = () => vi.advanceTimersByTimeAsync(0);
  return { questions, shown, presence, settle };
}

describe('a page that was hidden', () => {
  it('shows nothing before the answer, and asks once per return', async () => {
    const { questions, shown, presence, settle } = page();
    presence.hide();
    expect(shown).toEqual(['checking']);
    expect(questions).toHaveLength(0);
    // A restored page reports both events.
    void presence.resume();
    void presence.resume();
    await settle();
    expect(shown.at(-1)).toBe('checking');
    expect(questions).toHaveLength(1);
    questions[0]?.answer('same');
    await settle();
    expect(shown.filter((state) => state !== 'checking')).toEqual(['confirmed']);
  });

  it('hidden and shown twenty times asks twice, and trusts only the second answer', async () => {
    const { questions, shown, presence, settle } = page();
    for (let index = 0; index < 20; index += 1) {
      presence.hide();
      void presence.resume();
    }
    await settle();
    expect(questions).toHaveLength(1);
    questions[0]?.answer('same');
    await settle();
    expect(shown.at(-1)).toBe('checking');
    expect(questions).toHaveLength(2);
    questions[1]?.answer('changed');
    await settle();
    expect(shown.at(-1)).toBe('confirmed');
    expect(questions).toHaveLength(2);
  });

  it('hidden again before the answer: it stays hidden, and nothing more is asked', async () => {
    const { questions, shown, presence, settle } = page();
    presence.hide();
    void presence.resume();
    presence.hide();
    questions[0]?.answer('same');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(shown.at(-1)).toBe('checking');
    expect(questions).toHaveLength(1);
    void presence.resume();
    await settle();
    expect(questions).toHaveLength(2);
  });

  it('without an answer in time, or with a failure, stays hidden until a retry is answered', async () => {
    const { questions, shown, presence, settle } = page();
    presence.hide();
    void presence.resume();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(shown.at(-1)).toBe('checking');
    await vi.advanceTimersByTimeAsync(1);
    expect(shown.at(-1)).toBe('unconfirmed');
    // The late answer changes nothing by itself.
    questions[0]?.answer('same');
    await settle();
    expect(shown.at(-1)).toBe('unconfirmed');
    void presence.resume();
    questions[1]?.fail();
    await settle();
    expect(shown.at(-1)).toBe('unconfirmed');
    void presence.resume();
    questions[2]?.answer('same');
    await settle();
    expect(shown.at(-1)).toBe('confirmed');
  });
});
