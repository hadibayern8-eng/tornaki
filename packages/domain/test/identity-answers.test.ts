import { describe, expect, it } from 'vitest';
import {
  allowsChange,
  isChangeProofStatus,
  isLinkAnswer,
  isProofForChange,
  type IdentityChange,
} from '../src/identity.js';
import type { EligibleMethod } from '../src/rewards/deletion.js';

/** The answers about changing sign-in methods, each judged whole (owner decision 78). Synthetic data only. */
const AT = '2026-12-14T09:30:00.000Z';
const ID = '50000000-0000-4000-8000-000000000001';
const OTHER = '50000000-0000-4000-8000-000000000002';
const add: IdentityChange = { operation: 'add', method: 'apple' };
const remove: IdentityChange = { operation: 'remove', identityId: ID };
const proof = (over: object = {}) => ({ method: 'google', change: add, provedUntil: AT, ...over });
const phone = { method: 'phone', maskedPhone: '+961•••••••01' } as const;
const status = (over: object = {}) => ({
  methods: [{ method: 'google' }, phone],
  recentlyAuthenticated: false,
  proof: null,
  ...over,
});

describe('the status of a confirmation', () => {
  it.each<[string, object]>([
    ['nothing confirmed', {}],
    ['a recent sign-in', { recentlyAuthenticated: true }],
    ['a proof to add', { proof: proof() }],
    ['a proof to remove, by code', { proof: proof({ method: 'phone', change: remove }) }],
    ['no method at all', { methods: [] }],
  ])('%s', (_, over) => expect(isChangeProofStatus(status(over))).toBe(true));

  it.each<[string, unknown]>([
    ['nothing', null],
    ['an empty body', {}],
    ['no word about a proof', status({ proof: undefined })],
    ['a sign-in that is no yes or no', status({ recentlyAuthenticated: 'yes' })],
    ['a method twice', status({ methods: [{ method: 'google' }, { method: 'google' }] })],
    ['an unknown method', status({ methods: [{ method: 'fax' }] })],
    ['a whole number', status({ methods: [{ method: 'phone', maskedPhone: '+96171123401' }] })],
    ['the mask of no number', status({ methods: [{ method: 'phone', maskedPhone: '***' }] })],
    ['a proof by a method that is not linked', status({ proof: proof({ method: 'facebook' }) })],
    ['a proof without its end', status({ proof: proof({ provedUntil: 'soon' }) })],
    ['a proof to add WhatsApp', status({ proof: proof({ change: { operation: 'add', method: 'phone' } }) })],
    ['a proof for two things', status({ proof: proof({ change: { ...add, identityId: ID } }) })],
    ['a proof for a deletion', status({ proof: { method: 'google', provedUntil: AT } })],
  ])('%s cannot be used', (_, value) => expect(isChangeProofStatus(value)).toBe(false));
});

describe('a proof', () => {
  const eligible: EligibleMethod[] = [{ method: 'google' }, phone];

  it('counts for the change and the confirmation asked for', () => {
    expect(isProofForChange(proof(), add, 'google', eligible)).toBe(true);
    expect(isProofForChange(proof({ method: 'phone' }), add, 'phone', eligible)).toBe(true);
    // The proof that already stood, by another method of the account.
    expect(isProofForChange(proof({ method: 'phone' }), add, 'google', eligible)).toBe(true);
  });

  it('and for nothing else', () => {
    expect(isProofForChange(proof(), { operation: 'add', method: 'facebook' }, 'google', eligible)).toBe(
      false,
    );
    expect(isProofForChange(proof({ change: remove }), add, 'google', eligible)).toBe(false);
    expect(
      isProofForChange(proof({ change: { ...remove, identityId: OTHER } }), remove, 'google', eligible),
    ).toBe(false);
    expect(isProofForChange(proof(), add, 'phone', eligible)).toBe(false);
    expect(isProofForChange(proof({ method: 'facebook' }), add, 'google', eligible)).toBe(false);
  });

  it('leads on for its own change only; a recent sign-in for any', () => {
    const read = status({ proof: proof() });
    if (!isChangeProofStatus(read)) throw new Error('not readable');
    expect([add, remove].map((change) => allowsChange(read, change))).toEqual([true, false]);
    expect(allowsChange({ ...read, proof: null, recentlyAuthenticated: true }, remove)).toBe(true);
  });
});

it('a linked method is of the provider that was asked for, and whole', () => {
  const identity = { id: ID, method: 'apple', linkedAt: AT };
  expect(isLinkAnswer({ identity, alreadyLinked: false }, 'apple')).toBe(true);
  for (const answer of [
    null,
    {},
    { identity },
    { identity, alreadyLinked: 'no' },
    { identity: { ...identity, method: 'google' }, alreadyLinked: false },
    { identity: { ...identity, id: 'x' }, alreadyLinked: false },
    { identity: { ...identity, linkedAt: '' }, alreadyLinked: false },
  ])
    expect(isLinkAnswer(answer, 'apple')).toBe(false);
});
