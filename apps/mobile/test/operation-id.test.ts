import { describe, expect, it, vi } from 'vitest';
import { newOperationId } from '../src/operation-id';

/** Operation identities (ST-04): always in the server's Idempotency-Key format, and distinct. */
const KEY_FORMAT = /^[A-Za-z0-9_-]{8,128}$/;

describe('operation identities', () => {
  it('uses randomUUID when the engine has it', () => {
    expect(newOperationId({ randomUUID: () => '0d1f7c1e-8c0e-4a55-9d36-3f5c9b8a1e22' })).toBe(
      'm-0d1f7c1e-8c0e-4a55-9d36-3f5c9b8a1e22',
    );
  });

  it('falls back to getRandomValues, then to time, a counter and Math.random', () => {
    const fromBytes = newOperationId({ getRandomValues: (array) => array.fill(171) });
    expect(fromBytes).toBe(`m-${'ab'.repeat(16)}`);
    const plain = Array.from({ length: 1000 }, () => newOperationId({}));
    for (const id of plain) expect(id).toMatch(KEY_FORMAT);
    expect(new Set(plain).size).toBe(1000);
  });

  it('fallback keys made in the same millisecond, even by a restarted app, still differ', async () => {
    // Keys are unique per user and command across sessions (ST-09), so a second app process
    // whose counter starts again must not repeat the first one's keys. A finite sample, not a proof.
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_765_000_000_000);
    try {
      const first = Array.from({ length: 500 }, () => newOperationId({}));
      vi.resetModules();
      const restarted = (await import('../src/operation-id')).newOperationId;
      const second = Array.from({ length: 500 }, () => restarted({}));
      for (const id of [...first, ...second]) expect(id).toMatch(KEY_FORMAT);
      expect(new Set([...first, ...second]).size).toBe(1000);
      // The restarted counter repeats; only the random part tells the keys apart.
      expect(second[0]?.split('-').slice(0, 3)).toEqual(['m', (1_765_000_000_000).toString(36), '1']);
    } finally {
      now.mockRestore();
    }
  });

  it("the test runtime's own crypto gives distinct keys in the server format", () => {
    const ids = Array.from({ length: 100 }, () => newOperationId());
    for (const id of ids) expect(id).toMatch(KEY_FORMAT);
    expect(new Set(ids).size).toBe(100);
  });
});
