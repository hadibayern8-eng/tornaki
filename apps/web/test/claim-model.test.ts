import { describe, expect, it } from 'vitest';
import {
  PENDING_KEY,
  heldByOther,
  isClaimReceipt,
  isScanAnswer,
  qrTokenFromHash,
  readPending,
  type PendingClaim,
  type StorageLike,
} from '../lib/claim-model';
import { ClaimStore } from '../lib/claim-store';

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

const ENDS = '2027-06-02T10:00:00Z';
const scan = (pendingToken = PENDING, scannedAt = 1) => ({ pendingToken, expiresAt: ENDS, scannedAt });

describe('stored pending claim', () => {
  it('keeps one claim with its deadline, drops expired or malformed entries', async () => {
    const storage = memory();
    const claim = await new ClaimStore(storage, null, () => now).remember(null, scan());
    expect(readPending(storage, now)).toEqual(claim);
    expect(readPending(storage, new Date(ENDS))).toBeNull();
    expect(storage.data.has(PENDING_KEY)).toBe(false);
    storage.setItem(PENDING_KEY, '{"pendingToken":"nope"}');
    expect(readPending(storage, now)).toBeNull();
    storage.setItem(PENDING_KEY, 'not json');
    expect(readPending(storage, now)).toBeNull();
  });

  it('reuses the operation key of a choice across retries, and a new claim starts fresh', async () => {
    const { storage, store, claim, begin } = await started();
    const first = await begin(claim, 'user-a', null);
    const refused = await store.release(first.claim);
    expect((await begin(refused, 'user-a', null)).operation).toEqual(first.operation);
    await store.release(first.claim);
    const exclusive = await begin(refused, 'user-a', ['p2']);
    expect(exclusive.operation.key).not.toBe(first.operation.key);
    const other = await store.remember(exclusive.claim, scan(`tp_${'C'.repeat(43)}`, 2));
    expect(other).toEqual({ ...scan(`tp_${'C'.repeat(43)}`, 2), operations: {} });
    expect(readPending(storage, now)).toEqual(other);
    await store.clear(other);
    expect(readPending(storage, now)).toBeNull();
  });
});

async function started() {
  const storage = memory();
  const store = new ClaimStore(storage, null, () => now);
  let counter = 0;
  const newKey = () => `web-${(counter += 1)}`;
  const claim = await store.remember(null, scan());
  const begin = async (from: PendingClaim, account: string, choice: string[] | null) => {
    const { claim: sent, operation } = await store.begin(from, account, choice, newKey);
    if (!operation) throw new Error('nothing to send');
    return { claim: sent, operation };
  };
  return { storage, store, claim, begin, newKey };
}

describe('a claim whose outcome is unknown (P04-14)', () => {
  it('is stored before it is sent, and is the only one that can be sent, even after a reload', async () => {
    const { storage, store, claim, begin } = await started();
    const sent = await begin(claim, 'user-a', ['p2', 'p1']);
    const reloaded = readPending(storage, now) as PendingClaim;
    expect(reloaded.unresolved).toEqual({ key: 'web-1', programIds: ['p2', 'p1'] });
    expect((await begin(reloaded, 'user-a', ['p3'])).operation).toEqual(sent.operation);
    expect((await begin(reloaded, 'user-a', null)).operation).toEqual(sent.operation);
    // The same purchase reopened by its QR code keeps it.
    const reopened = await store.remember(reloaded, scan());
    expect(reopened.unresolved).toEqual(sent.operation);
  });

  it('is never another account, which starts its own operation once the first is settled', async () => {
    const { storage, store, claim, begin, newKey } = await started();
    const sent = await begin(claim, 'user-a', null);
    expect(heldByOther(sent.claim, 'user-b')).toBe(true);
    expect(heldByOther(sent.claim, null)).toBe(true);
    expect(heldByOther(sent.claim, 'user-a')).toBe(false);
    expect((await store.begin(sent.claim, 'user-b', null, newKey)).operation).toBeNull();
    expect(readPending(storage, now)?.unresolved).toEqual(sent.operation);
    const settled = await store.release(sent.claim);
    expect(heldByOther(settled, 'user-b')).toBe(false);
    expect((await begin(settled, 'user-b', null)).operation.key).toBe('web-2');
    expect(readPending(storage, now)).toMatchObject({ account: 'user-b', operations: { '': 'web-2' } });
  });

  it('is dropped from storage when it has no account or is malformed', async () => {
    const { storage, claim } = await started();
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

describe('a scan’s answer', () => {
  it('is kept only when complete', () => {
    const answer = { pendingToken: PENDING, claim: { expiresAt: ENDS } };
    expect(isScanAnswer(answer)).toBe(true);
    for (const broken of [
      undefined,
      {},
      { ...answer, pendingToken: 'tp_short' },
      { ...answer, claim: undefined },
      { ...answer, claim: { expiresAt: 'soon' } },
    ])
      expect(isScanAnswer(broken)).toBe(false);
  });
});
