import { describe, expect, it } from 'vitest';
import {
  PENDING_KEY,
  beginClaim,
  clearPending,
  heldByOther,
  isClaimReceipt,
  qrTokenFromHash,
  readPending,
  releaseClaim,
  rememberPending,
  type PendingClaim,
  type StorageLike,
} from '../lib/claim-model';

/** The mobile-web claim's private state (docs/decisions/0017): fragment token, stored pending claim, operation keys. */
function memory(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}
const TOKEN = `tq_${'A'.repeat(43)}`;
const PENDING = `tp_${'B'.repeat(43)}`;
const now = new Date('2027-06-01T10:00:00Z');

describe('claim link fragment', () => {
  it('accepts only a well-formed token in #t=…', () => {
    expect(qrTokenFromHash(`#t=${TOKEN}`)).toBe(TOKEN);
    expect(qrTokenFromHash(`#t=${TOKEN}&x=1`)).toBeNull();
    expect(qrTokenFromHash('#t=tq_short')).toBeNull();
    expect(qrTokenFromHash('')).toBeNull();
  });
});

describe('stored pending claim', () => {
  it('keeps one claim with its deadline, drops expired or malformed entries', () => {
    const storage = memory();
    const claim = rememberPending(storage, null, PENDING, '2027-06-02T10:00:00Z');
    expect(readPending(storage, now)).toEqual(claim);
    expect(readPending(storage, new Date('2027-06-02T10:00:00Z'))).toBeNull();
    expect(storage.data.has(PENDING_KEY)).toBe(false);
    storage.setItem(PENDING_KEY, '{"pendingToken":"nope"}');
    expect(readPending(storage, now)).toBeNull();
    storage.setItem(PENDING_KEY, 'not json');
    expect(readPending(storage, now)).toBeNull();
  });

  it('reuses the operation key of a choice across retries, and a new claim starts fresh', () => {
    const { storage, claim, begin } = started();
    const first = begin(claim, 'user-a', null);
    const refused = releaseClaim(storage, first.claim);
    expect(begin(refused, 'user-a', null).operation).toEqual(first.operation);
    const exclusive = begin(refused, 'user-a', ['p2']);
    expect(exclusive.operation.key).not.toBe(first.operation.key);
    const other = rememberPending(storage, exclusive.claim, `tp_${'C'.repeat(43)}`, '2027-06-02T10:00:00Z');
    expect(other).toEqual({
      pendingToken: `tp_${'C'.repeat(43)}`,
      expiresAt: '2027-06-02T10:00:00Z',
      operations: {},
    });
    clearPending(storage);
    expect(readPending(storage, now)).toBeNull();
  });
});

function started() {
  const storage = memory();
  let counter = 0;
  const newKey = () => `web-${(counter += 1)}`;
  const claim = rememberPending(storage, null, PENDING, '2027-06-02T10:00:00Z');
  const begin = (from: PendingClaim, account: string, choice: string[] | null) => {
    const begun = beginClaim(storage, from, account, choice, newKey);
    if (!begun) throw new Error('held by another account');
    return begun;
  };
  return { storage, claim, begin, newKey };
}

describe('a claim whose outcome is unknown (P04-14)', () => {
  it('is stored before it is sent, and is the only one that can be sent, even after a reload', () => {
    const { storage, claim, begin } = started();
    const sent = begin(claim, 'user-a', ['p2', 'p1']);
    const reloaded = readPending(storage, now) as PendingClaim;
    expect(reloaded.unresolved).toEqual({ key: 'web-1', programIds: ['p2', 'p1'] });
    expect(begin(reloaded, 'user-a', ['p3']).operation).toEqual(sent.operation);
    expect(begin(reloaded, 'user-a', null).operation).toEqual(sent.operation);
    // The same purchase reopened by its QR code keeps it.
    const reopened = rememberPending(storage, reloaded, PENDING, '2027-06-02T10:00:00Z');
    expect(reopened.unresolved).toEqual(sent.operation);
  });

  it('is never another account, which starts its own operation once the first is settled', () => {
    const { storage, claim, begin, newKey } = started();
    const sent = begin(claim, 'user-a', null);
    expect(heldByOther(sent.claim, 'user-b')).toBe(true);
    expect(heldByOther(sent.claim, null)).toBe(true);
    expect(heldByOther(sent.claim, 'user-a')).toBe(false);
    expect(beginClaim(storage, sent.claim, 'user-b', null, newKey)).toBeNull();
    expect(readPending(storage, now)?.unresolved).toEqual(sent.operation);
    const settled = releaseClaim(storage, sent.claim);
    expect(heldByOther(settled, 'user-b')).toBe(false);
    expect(begin(settled, 'user-b', null).operation.key).toBe('web-2');
    expect(readPending(storage, now)).toMatchObject({ account: 'user-b', operations: { '': 'web-2' } });
  });

  it('is dropped from storage when it has no account or is malformed', () => {
    const { storage, claim } = started();
    for (const extra of [
      { unresolved: { key: 'web-1', programIds: null } },
      { account: 'user-a', unresolved: { key: 'web-1' } },
      { account: 'user-a', unresolved: { key: 'web-1', programIds: [1] } },
      { account: 'user-a', unresolved: 'web-1' },
    ]) {
      storage.setItem(PENDING_KEY, JSON.stringify({ ...claim, ...extra }));
      expect(readPending(storage, now)?.unresolved).toBeUndefined();
    }
  });
});

describe('a claim receipt', () => {
  const receipt = {
    transactionId: 's-1',
    reference: 'TK-1',
    shop: { id: 'shop-1', name: 'Shop 1' },
    kind: 'ordinary',
    offer: null,
    credits: [{ programId: 'p1', name: 'Coffee', quantity: 1, status: 'credited' }],
  };
  it('is accepted only when complete', () => {
    expect(isClaimReceipt(receipt)).toBe(true);
    expect(isClaimReceipt({ ...receipt, credits: [] })).toBe(true);
    const offer = { title: 'Coffee', valueMinor: 100, currency: 'USD' };
    expect(isClaimReceipt({ ...receipt, kind: 'promotional', offer })).toBe(true);
    for (const broken of [
      undefined,
      null,
      {},
      'receipt',
      { ...receipt, transactionId: undefined },
      { ...receipt, reference: 7 },
      { ...receipt, shop: null },
      { ...receipt, kind: 'other' },
      { ...receipt, offer: undefined },
      { ...receipt, offer: { title: 'Coffee' } },
      { ...receipt, credits: undefined },
      { ...receipt, credits: [{ programId: 'p1' }] },
      { ...receipt, credits: [null] },
    ])
      expect(isClaimReceipt(broken)).toBe(false);
  });
});
