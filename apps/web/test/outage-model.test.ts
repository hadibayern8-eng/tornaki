import { describe, expect, it } from 'vitest';
import { decidedStatus } from '../components/dashboard/outage-model';

describe('a recorded outage decision (P04-14)', () => {
  it('is proved only by an answer with this claim in a decided state', () => {
    for (const status of ['approved', 'rejected', 'needs_support'])
      expect(decidedStatus({ claim: { id: 'c-1', status }, replayed: true }, 'c-1')).toBe(status);
    for (const answer of [
      {},
      null,
      '',
      { claim: null },
      { claim: { id: 'c-1' } },
      { claim: { id: 'c-1', status: 'pending' } },
      { claim: { id: 'c-2', status: 'approved' } },
    ])
      expect(decidedStatus(answer, 'c-1')).toBeNull();
  });
});
