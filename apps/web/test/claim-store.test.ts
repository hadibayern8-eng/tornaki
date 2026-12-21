import { describe, expect, it } from 'vitest';
import { PENDING_KEY, mustWarn, type PendingClaim } from '../lib/claim-model';
import { CLAIM_LOCK, ClaimStore } from '../lib/claim-store';
import type { LockManagerLike } from '../lib/session-client';

/**
 * Late answers and the one stored purchase (owner decision 46, P04-19; docs/decisions/0020, section 6).
 * Two tabs of one browser share the storage and the lock; the order of their answers is controlled.
 */
const ENDS = '2027-06-02T10:00:00Z';
const now = new Date('2027-06-01T10:00:00Z');
const token = (letter: string) => `tp_${letter.repeat(43)}`;
const scan = (letter: string, scannedAt: number) => ({
  pendingToken: token(letter),
  expiresAt: ENDS,
  scannedAt,
});

/** One queue, as the Web Locks API gives for one name. */
function lockManager() {
  const names: string[] = [];
  let last: Promise<unknown> = Promise.resolve();
  const locks: LockManagerLike = {
    request: (name, _options, work) => {
      names.push(name);
      const run = last.then(work, work);
      last = run.catch(() => undefined);
      return run;
    },
  };
  return { locks, names };
}
function browser({ locked = true } = {}) {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const { locks, names } = lockManager();
  let time = now;
  const tab = () => new ClaimStore(storage, locked ? locks : null, () => time);
  let counter = 0;
  return {
    one: tab(),
    two: tab(),
    names,
    newKey: () => `web-${(counter += 1)}`,
    stored: () => JSON.parse(data.get(PENDING_KEY) ?? 'null') as PendingClaim | null,
    put: (value: unknown) => void data.set(PENDING_KEY, JSON.stringify(value)),
    at: (next: Date) => (time = next),
  };
}

for (const locked of [true, false])
  describe(`an answer about an earlier purchase (Web Locks: ${locked})`, () => {
    async function replaced() {
      const b = browser({ locked });
      const first = await b.one.remember(null, scan('A', 1));
      const sent = (await b.one.begin(first, 'user-a', ['p1'], b.newKey)).claim;
      await b.two.remember(await b.two.open(), scan('B', 2));
      return { ...b, sent, second: b.stored() };
    }

    it('never clears or changes the newer one', async () => {
      const { one, sent, second, stored } = await replaced();
      expect(second?.pendingToken).toBe(token('B'));
      await one.clear(sent);
      expect(stored()).toEqual(second);
      expect(await one.release(sent)).toEqual({ ...sent, unresolved: undefined });
      expect(stored()).toEqual(second);
      // Its own page goes on in memory, with the same operation.
      expect((await one.begin(sent, 'user-a', null, () => 'web-new')).operation).toEqual(sent.unresolved);
      expect(stored()).toEqual(second);
    });

    it('does not bring it back when its scan or reopening answers late', async () => {
      const { one, sent, second, stored } = await replaced();
      expect((await one.remember(sent, scan('A', 3))).unresolved).toEqual(sent.unresolved);
      expect(stored()).toEqual(second);
    });

    it('keeps the purchase scanned last, whichever answer arrives first', async () => {
      const b = browser({ locked });
      await b.two.remember(null, scan('B', 2));
      expect((await b.one.remember(null, scan('A', 1))).pendingToken).toBe(token('A'));
      expect(b.stored()?.pendingToken).toBe(token('B'));
      const c = browser({ locked });
      await c.one.remember(null, scan('A', 1));
      await c.two.remember(null, scan('B', 2));
      expect(c.stored()?.pendingToken).toBe(token('B'));
    });
  });

describe('one purchase in two tabs', () => {
  it('sends one operation when both claim at once, and shows it in the other tab', async () => {
    const { one, two, newKey, stored, names } = browser();
    const claim = await one.remember(null, scan('A', 1));
    const [first, second] = await Promise.all([
      one.begin(claim, 'user-a', ['p1'], newKey),
      two.begin(claim, 'user-a', ['p2'], newKey),
    ]);
    expect(first.operation).toEqual({ key: 'web-1', programIds: ['p1'] });
    expect(second).toEqual({ claim: first.claim, operation: null });
    expect(stored()).toEqual(first.claim);
    // Shown there now: the retry is the same operation.
    expect((await two.begin(second.claim, 'user-a', ['p2'], newKey)).operation).toEqual(first.operation);
    expect(new Set(names)).toEqual(new Set([CLAIM_LOCK]));
  });

  it('reopening it does not lose an operation the other tab started meanwhile', async () => {
    const { one, two, newKey, stored } = browser();
    const seen = await one.remember(null, scan('A', 1));
    const sent = (await two.begin(seen, 'user-a', ['p1'], newKey)).claim;
    expect(await one.remember(seen, scan('A', 5))).toEqual(sent);
    expect(stored()).toEqual(sent);
  });

  it('a late refusal or answer for one operation leaves a later one', async () => {
    const { one, two, newKey, stored } = browser();
    const claim = await one.remember(null, scan('A', 1));
    const first = (await one.begin(claim, 'user-a', ['p1'], newKey)).claim;
    const freed = await two.release(first);
    const later = (await two.begin(freed, 'user-a', ['p2'], newKey)).claim;
    expect(await one.release(first)).toEqual(later);
    await one.clear(first);
    expect(stored()).toEqual(later);
    expect(stored()?.operations).toEqual({ p1: 'web-1', p2: 'web-2' });
  });

  it('released elsewhere: a tab that still shows it unresolved repeats exactly that operation', async () => {
    const { one, two, newKey } = browser();
    const claim = await one.remember(null, scan('A', 1));
    const sent = (await one.begin(claim, 'user-a', ['p1'], newKey)).claim;
    await two.release(sent);
    expect((await one.begin(sent, 'user-a', null, newKey)).operation).toEqual(sent.unresolved);
  });

  it('finished elsewhere: neither a release nor a reopening brings it back', async () => {
    const { one, two, newKey, stored } = browser();
    const claim = await one.remember(null, scan('A', 1));
    const sent = (await one.begin(claim, 'user-a', null, newKey)).claim;
    await two.clear(sent);
    await one.release(sent);
    await one.remember(claim, scan('A', 9));
    expect(stored()).toBeNull();
  });
});

describe('replacing an unfinished purchase (owner decision 47, P04-21)', () => {
  async function unfinished() {
    const b = browser();
    const claim = await b.one.remember(null, scan('A', 1));
    const sent = (await b.one.begin(claim, 'user-a', ['p1'], b.newKey)).claim;
    return { ...b, claim, sent };
  }

  it('is warned about while its outcome is unknown, for exactly that claim', async () => {
    const { one, two, claim, sent, newKey } = await unfinished();
    expect(mustWarn(null, null)).toBe(false);
    expect(mustWarn(claim, null)).toBe(false);
    expect(mustWarn(sent, null)).toBe(true);
    expect(mustWarn(sent, claim)).toBe(true);
    expect(mustWarn(sent, sent)).toBe(false);
    // Agreed to replace the first claim; another one was sent since, then a newer purchase.
    const freed = await two.release(sent);
    expect(mustWarn(freed, sent)).toBe(false);
    const later = (await two.begin(freed, 'user-a', ['p2'], newKey)).claim;
    expect(mustWarn(later, sent)).toBe(true);
    await one.clear(later);
    const newer = await two.remember(null, scan('C', 5));
    expect(mustWarn((await two.begin(newer, 'user-a', null, newKey)).claim, sent)).toBe(true);
  });

  it('happens for the claim the shopper was warned about, and for no later one', async () => {
    const agreed = await unfinished();
    await agreed.one.remember(agreed.sent, scan('B', 2));
    expect(agreed.stored()?.pendingToken).toBe(token('B'));

    const changed = await unfinished();
    const freed = await changed.two.release(changed.sent);
    const later = (await changed.two.begin(freed, 'user-a', ['p2'], changed.newKey)).claim;
    // The new purchase goes on in its own tab.
    expect((await changed.one.remember(changed.sent, scan('B', 9))).pendingToken).toBe(token('B'));
    expect(changed.stored()).toEqual(later);
  });

  it('does not happen when the claim was sent after the new code was used without a warning', async () => {
    const { one, claim, sent, stored } = await unfinished();
    await one.remember(claim, scan('B', 9));
    expect(stored()).toEqual(sent);
  });
});

describe('accounts, deadlines and earlier records', () => {
  it('another account neither sends nor frees the operation', async () => {
    const { one, two, newKey, stored } = browser();
    const claim = await one.remember(null, scan('A', 1));
    const sent = (await one.begin(claim, 'user-a', ['p1'], newKey)).claim;
    for (const shown of [claim, sent])
      expect((await two.begin(shown, 'user-b', ['p2'], newKey)).operation).toBeNull();
    await two.clear(claim);
    await two.release(claim);
    expect(stored()).toEqual(sent);
  });

  it('an expired record is removed, and a late answer about it leaves the next purchase', async () => {
    const { one, two, newKey, stored, at } = browser();
    const claim = await one.remember(null, scan('A', 1));
    const sent = (await one.begin(claim, 'user-a', null, newKey)).claim;
    at(new Date(ENDS));
    expect(await two.open()).toBeNull();
    expect(stored()).toBeNull();
    const next = { ...scan('B', 2), expiresAt: '2027-06-03T10:00:00Z' };
    const second = await two.remember(null, next);
    await one.clear(sent);
    await one.release(sent);
    expect(stored()).toEqual(second);
  });

  it('a record written before this version is read, retried and replaced as before', async () => {
    const { one, newKey, stored, put } = browser();
    const unresolved = { key: 'web-old', programIds: ['p1'] };
    const earlier = {
      pendingToken: token('A'),
      expiresAt: ENDS,
      operations: { p1: 'web-old' },
      account: 'user-a',
      unresolved,
    };
    put(earlier);
    const read = (await one.open()) as PendingClaim;
    expect(read).toEqual(earlier);
    expect((await one.begin(read, 'user-a', null, newKey)).operation).toEqual(unresolved);
    await one.remember(read, scan('B', 1));
    expect(stored()?.pendingToken).toBe(token('B'));
  });
});
