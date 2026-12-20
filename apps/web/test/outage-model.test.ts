import { describe, expect, it } from 'vitest';
import { DecisionKeys } from '../components/dashboard/outage-model';

describe('one operation key per outage decision', () => {
  it('keeps the key for the same request after a lost answer; a changed or settled one gets a new key', () => {
    let count = 0;
    const keys = new DecisionKeys(() => `key-${(count += 1)}`);
    const body = { decision: 'approve', reason: 'Matched', programIds: ['a'] };
    expect(keys.keyFor(body)).toBe('key-1');
    expect(keys.keyFor({ ...body })).toBe('key-1');
    // The same key with another body would be refused as reused.
    expect(keys.keyFor({ ...body, programIds: ['b'] })).toBe('key-2');
    keys.settle();
    expect(keys.keyFor({ ...body, programIds: ['b'] })).toBe('key-3');
  });
});
