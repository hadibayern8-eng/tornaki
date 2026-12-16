import { describe, expect, it } from 'vitest';
import { ShiftStarts } from '../lib/shift-start';

/**
 * ST-08 (owner decision 38): the web staff page's shift starts. One at a time, synchronously
 * guarded; one key per logical operation, kept for its retries; results change only their own
 * operation's state. The page's controls follow `busy` (apps/web/components/dashboard/staff.tsx).
 */

/** A request the test answers when it wants, recording the key each send carried. */
function server() {
  const sent: { key: string; settle: (outcome: { value?: unknown; error?: unknown }) => void }[] = [];
  const send = (key: string) =>
    new Promise<{ operationalStatus: string }>((resolve, reject) => {
      sent.push({
        key,
        settle: ({ value, error }) =>
          error === undefined ? resolve(value as { operationalStatus: string }) : reject(error),
      });
    });
  return { sent, send };
}

function keys() {
  let n = 0;
  return () => `web-key-${++n}`;
}

const SHOP_1 = 'shop-1';
const SHOP_2 = 'shop-2';
const ok = { value: { operationalStatus: 'active' } };
const lost = { error: { code: 'network' } };

describe('one shift start at a time', () => {
  it('a rapid double click on one shop sends one request', async () => {
    const api = server();
    const starts = new ShiftStarts(keys());
    const first = starts.start(SHOP_1, api.send);
    // Same tick: no await between the clicks.
    const second = starts.start(SHOP_1, api.send);
    expect(await second).toEqual({ kind: 'busy' });
    expect(api.sent).toHaveLength(1);
    api.sent[0]?.settle(ok);
    expect(await first).toEqual({ kind: 'started', shopId: SHOP_1, value: ok.value });
    expect(api.sent).toHaveLength(1);
  });

  it('a click on another shop while one is pending is refused and keeps the pending key', async () => {
    const api = server();
    const starts = new ShiftStarts(keys());
    const first = starts.start(SHOP_1, api.send);
    expect(await starts.start(SHOP_2, api.send)).toEqual({ kind: 'busy' });
    expect(api.sent.map((request) => request.key)).toEqual(['web-key-1']);
    expect(starts.pendingKey(SHOP_1)).toBe('web-key-1');
    expect(starts.pendingKey(SHOP_2)).toBeNull();
    expect(starts.sendingShopId).toBe(SHOP_1);
    api.sent[0]?.settle(ok);
    await first;
  });

  it('busy, which disables every start control, holds exactly while a request is out', async () => {
    const api = server();
    const changes: boolean[] = [];
    const starts: ShiftStarts = new ShiftStarts(keys(), () => changes.push(starts.busy));
    expect(starts.busy).toBe(false);
    const success = starts.start(SHOP_1, api.send);
    expect(starts.busy).toBe(true);
    api.sent[0]?.settle(ok);
    await success;
    expect(starts.busy).toBe(false);
    const failure = starts.start(SHOP_2, api.send);
    expect(starts.busy).toBe(true);
    api.sent[1]?.settle({ error: { code: 'forbidden' } });
    expect(await failure).toMatchObject({ kind: 'failed', shopId: SHOP_2, error: { code: 'forbidden' } });
    // A failure releases the page: the next start is sent.
    expect(starts.busy).toBe(false);
    expect(changes).toEqual([true, false, true, false]);
    void starts.start(SHOP_1, api.send);
    expect(api.sent).toHaveLength(3);
  });

  it('a send that throws before any await still releases busy', async () => {
    const starts = new ShiftStarts(keys());
    const result = await starts.start(SHOP_1, () => {
      throw { code: 'network' };
    });
    expect(result).toMatchObject({ kind: 'failed' });
    expect(starts.busy).toBe(false);
  });
});

describe('operation keys', () => {
  it('a lost answer keeps the key; retrying the same shop resends it; success ends the operation', async () => {
    const api = server();
    const starts = new ShiftStarts(keys());
    const first = starts.start(SHOP_1, api.send);
    api.sent[0]?.settle(lost);
    expect(await first).toMatchObject({ kind: 'failed', shopId: SHOP_1 });
    expect(starts.pendingKey(SHOP_1)).toBe('web-key-1');
    const retry = starts.start(SHOP_1, api.send);
    expect(api.sent[1]?.key).toBe('web-key-1');
    api.sent[1]?.settle(lost);
    await retry;
    const again = starts.start(SHOP_1, api.send);
    expect(api.sent[2]?.key).toBe('web-key-1');
    api.sent[2]?.settle(ok);
    expect(await again).toMatchObject({ kind: 'started' });
    expect(starts.pendingKey(SHOP_1)).toBeNull();
    // The next press, after a success, is a new deliberate selection.
    void starts.start(SHOP_1, api.send);
    expect(api.sent[3]?.key).toBe('web-key-2');
  });

  it('a new selection of another shop gets a new key and replaces the uncertain one', async () => {
    const api = server();
    const starts = new ShiftStarts(keys());
    const first = starts.start(SHOP_1, api.send);
    api.sent[0]?.settle(lost);
    await first;
    const other = starts.start(SHOP_2, api.send);
    expect(api.sent[1]?.key).toBe('web-key-2');
    expect(starts.pendingKey(SHOP_1)).toBeNull();
    api.sent[1]?.settle(ok);
    await other;
    // Returning to the first shop is a new operation, not the old key.
    void starts.start(SHOP_1, api.send);
    expect(api.sent[2]?.key).toBe('web-key-3');
  });

  for (const code of ['shift_superseded', 'idempotency_key_reused']) {
    it(`after ${code} the next press is a new operation`, async () => {
      const api = server();
      const starts = new ShiftStarts(keys());
      const first = starts.start(SHOP_1, api.send);
      api.sent[0]?.settle({ error: { code } });
      expect(await first).toMatchObject({ kind: 'failed', error: { code } });
      expect(starts.pendingKey(SHOP_1)).toBeNull();
      void starts.start(SHOP_1, api.send);
      expect(api.sent[1]?.key).toBe('web-key-2');
    });
  }

  it('a server error other than a refused replay keeps the key for the retry', async () => {
    const api = server();
    const starts = new ShiftStarts(keys());
    const first = starts.start(SHOP_1, api.send);
    api.sent[0]?.settle({ error: { code: 'internal' } });
    await first;
    expect(starts.pendingKey(SHOP_1)).toBe('web-key-1');
  });
});

describe('obsolete results', () => {
  it('after reset a result is stale, changes nothing, and the page stays busy until it settles', async () => {
    const api = server();
    const starts = new ShiftStarts(keys());
    const old = starts.start(SHOP_1, api.send);
    starts.reset();
    expect(starts.pendingKey(SHOP_1)).toBeNull();
    // Still busy: no overlapping request even across the reset.
    expect(await starts.start(SHOP_2, api.send)).toEqual({ kind: 'busy' });
    api.sent[0]?.settle(ok);
    expect(await old).toEqual({ kind: 'stale' });
    expect(starts.busy).toBe(false);
    const fresh = starts.start(SHOP_2, api.send);
    expect(api.sent[1]?.key).toBe('web-key-2');
    api.sent[1]?.settle(ok);
    expect(await fresh).toMatchObject({ kind: 'started', shopId: SHOP_2 });
  });

  it('a stale failure neither restores nor clears a newer pending operation', async () => {
    const api = server();
    const starts = new ShiftStarts(keys());
    const old = starts.start(SHOP_1, api.send);
    starts.reset();
    api.sent[0]?.settle({ error: { code: 'shift_superseded' } });
    expect(await old).toEqual({ kind: 'stale' });
    // A newer uncertain operation keeps its key even when an earlier refusal arrives late.
    const newer = starts.start(SHOP_2, api.send);
    api.sent[1]?.settle(lost);
    await newer;
    expect(starts.pendingKey(SHOP_2)).toBe('web-key-2');
    expect(starts.pendingKey(SHOP_1)).toBeNull();
  });

  it('each result names the shop of the start that completed', async () => {
    const api = server();
    const starts = new ShiftStarts(keys());
    const first = starts.start(SHOP_1, api.send);
    api.sent[0]?.settle(ok);
    expect(await first).toMatchObject({ kind: 'started', shopId: SHOP_1 });
    const second = starts.start(SHOP_2, api.send);
    api.sent[1]?.settle(ok);
    expect(await second).toMatchObject({ kind: 'started', shopId: SHOP_2 });
  });
});
