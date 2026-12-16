import { describe, expect, it } from 'vitest';
import {
  PENDING_KEY,
  clearPending,
  operationFor,
  qrTokenFromHash,
  readPending,
  rememberPending,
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
    const storage = memory();
    let counter = 0;
    const newKey = () => `web-${(counter += 1)}`;
    const claim = rememberPending(storage, null, PENDING, '2027-06-02T10:00:00Z');
    const first = operationFor(storage, claim, null, newKey);
    const again = operationFor(storage, readPending(storage, now) ?? claim, null, newKey);
    expect(again.key).toBe(first.key);
    const exclusive = operationFor(storage, again.claim, ['p2'], newKey);
    expect(exclusive.key).not.toBe(first.key);
    const other = rememberPending(storage, exclusive.claim, `tp_${'C'.repeat(43)}`, '2027-06-02T10:00:00Z');
    expect(other.operations).toEqual({});
    clearPending(storage);
    expect(readPending(storage, now)).toBeNull();
  });
});
