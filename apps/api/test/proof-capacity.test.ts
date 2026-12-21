import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProofCapacity, type Slot } from '../src/checkout/proof-capacity.js';

/** P04-10 (docs/decisions/0020): a place counts the external work itself, not the wait for it. */
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const free = (capacity: ProofCapacity) => {
  const slots = capacity.takeFree();
  for (const slot of slots) slot.close();
  return slots.length;
};
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: Error) => error.message,
  );

describe('proof capacity', () => {
  it('gives out every free place once and takes back unused ones', () => {
    const capacity = new ProofCapacity(5);
    const slots = capacity.takeFree();
    expect([slots.length, capacity.takeFree().length]).toEqual([5, 0]);
    slots[0]?.close();
    slots[1]?.close();
    expect(free(capacity)).toBe(2);
  });

  it('keeps the place of a call that was given up until the call itself ends', async () => {
    const capacity = new ProofCapacity(1);
    const [slot] = capacity.takeFree() as [Slot];
    let end: () => void = () => undefined;
    const call = outcome(slot.run(30_000, () => new Promise<void>((resolve) => (end = resolve))));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await call).toBe('Timed out');
    slot.close();
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(free(capacity)).toBe(0);
    end();
    await vi.advanceTimersByTimeAsync(0);
    expect(free(capacity)).toBe(1);
  });

  it('frees the place at the deadline when the call can be cancelled', async () => {
    const capacity = new ProofCapacity(1);
    const [slot] = capacity.takeFree() as [Slot];
    const call = outcome(
      slot.run(
        30_000,
        (signal) =>
          new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))),
      ),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    await call;
    slot.close();
    expect(free(capacity)).toBe(1);
  });

  it('holds the place while its owner still works, and through a second call', async () => {
    const capacity = new ProofCapacity(1);
    const [slot] = capacity.takeFree() as [Slot];
    expect(await outcome(slot.run(30_000, async () => 'infected'))).toBe('ok');
    expect(free(capacity)).toBe(0);
    expect(await outcome(slot.run(30_000, () => Promise.reject(new Error('refused'))))).toBe('refused');
    expect(
      await outcome(
        slot.run(30_000, () => {
          throw new Error('at once');
        }),
      ),
    ).toBe('at once');
    slot.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(free(capacity)).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
