import { describe, expect, it } from 'vitest';
import {
  DELETION_PROOF_MS,
  isDeletionAnswer,
  isDeletionChallenge,
  isDeletionProof,
  isDeletionStatus,
  isProved,
  judgeProof,
  maskPhone,
  proofStands,
  type DeletionStatus,
} from '../src/index.js';

/** Owner decision 75, Stage C4.2: the answers about a deletion request, judged whole, and when a proof counts. */
const NOW = '2026-12-30T09:30:00.000Z';
const MASKED = maskPhone('+12025550101');
const request = {
  reference: 'D7K2PX9Q',
  status: 'received',
  channel: 'app',
  receivedAt: NOW,
  acknowledgedAt: NOW,
  pendingAtRequest: { pendingRewards: 1, openComplaints: 0, pendingOutageClaims: 0 },
};
const status = {
  request: null,
  pending: { pendingRewards: 1, openComplaints: 0, pendingOutageClaims: 0 },
  processing: 'awaiting_retention_rules',
  recentlyAuthenticated: false,
  verification: {
    methods: [{ method: 'phone', maskedPhone: MASKED }, { method: 'google' }],
    provedUntil: NOW as string | null,
  },
};
const UNREADABLE = [undefined, null, '', 'ok', 0, true, [], {}, '<html></html>', [status]];
const without = (value: object, field: string) =>
  Object.fromEntries(Object.entries(value).filter(([name]) => name !== field));

describe('the status of a deletion request (C4-F13)', () => {
  it('is accepted whole, with or without a request, and from an API that knows no proof', () => {
    expect(isDeletionStatus(status)).toBe(true);
    expect(isDeletionStatus({ ...status, request })).toBe(true);
    expect(isDeletionStatus(without(status, 'verification'))).toBe(true);
    expect(isDeletionStatus({ ...status, verification: { methods: [], provedUntil: null } })).toBe(true);
  });

  it.each(['request', 'pending', 'processing', 'recentlyAuthenticated'])(
    'without %s it says nothing, not even that there is no request',
    (field) => expect(isDeletionStatus(without(status, field))).toBe(false),
  );

  it('is refused with any part that is missing, of another kind or impossible', () => {
    for (const value of UNREADABLE) expect(isDeletionStatus(value)).toBe(false);
    for (const change of [
      { request: undefined },
      { request: false },
      { request: {} },
      { request: without(request, 'reference') },
      { request: { ...request, reference: '' } },
      // Not what the server gives out: eight of its characters, without I, O, 0 and 1 (C4.2-02).
      { request: { ...request, reference: 'x' } },
      { request: { ...request, reference: 'D7K2PX9' } },
      { request: { ...request, reference: 'D7K2PX9QA' } },
      { request: { ...request, reference: 'd7k2px9q' } },
      { request: { ...request, reference: 'D7K2PX91' } },
      { request: { ...request, reference: 'D7K2PX9Q\n' } },
      { request: { ...request, reference: 12345678 } },
      { request: { ...request, status: 'deleted' } },
      { request: { ...request, channel: 'fax' } },
      { request: { ...request, receivedAt: 'now' } },
      { request: { ...request, receivedAt: '2026-02-30T09:30:00.000Z' } },
      { pending: null },
      { pending: without(status.pending, 'pendingOutageClaims') },
      { pending: { ...status.pending, openComplaints: -1 } },
      { pending: { ...status.pending, pendingRewards: '2' } },
      { processing: 1 },
      { processing: null },
      { processing: 'deleted' },
      { recentlyAuthenticated: 'yes' },
    ])
      expect(isDeletionStatus({ ...status, ...change }), JSON.stringify(change)).toBe(false);
  });

  it('is refused when what it says about proving is unknown or contradicts itself', () => {
    for (const verification of [
      null,
      {},
      { methods: null, provedUntil: null },
      { methods: [], provedUntil: undefined },
      { methods: [{ method: 'passkey' }], provedUntil: null },
      { methods: ['google'], provedUntil: null },
      { methods: [{ method: 'google' }, { method: 'google' }], provedUntil: null },
      // WhatsApp without its number, with an unmasked one, or a number where none belongs.
      { methods: [{ method: 'phone' }], provedUntil: null },
      { methods: [{ method: 'phone', maskedPhone: '+12025550101' }], provedUntil: null },
      { methods: [{ method: 'google', maskedPhone: MASKED }], provedUntil: null },
      // The mask of no number: a method without its number is not offered (C4.2-02).
      { methods: [{ method: 'phone', maskedPhone: '***' }], provedUntil: null },
      { methods: [{ method: 'google' }], provedUntil: 'soon' },
      // Proved, with nothing it could have been proved with.
      { methods: [], provedUntil: NOW },
    ])
      expect(isDeletionStatus({ ...status, verification }), JSON.stringify(verification)).toBe(false);
  });

  it('the answer to a submission carries the request, from either channel', () => {
    expect(isDeletionAnswer({ ...status, request })).toBe(true);
    expect(isDeletionAnswer({ ...status, request: { ...request, channel: 'web' } })).toBe(true);
    expect(isDeletionAnswer(status)).toBe(false);
    for (const value of UNREADABLE) expect(isDeletionAnswer(value)).toBe(false);
  });

  it('a recent sign-in or a proof leads on; an earlier API knows only the first', () => {
    const known = status as DeletionStatus;
    expect(isProved(known)).toBe(true);
    const none = { ...known, verification: { methods: [], provedUntil: null } };
    expect(isProved(none)).toBe(false);
    expect(isProved({ ...none, recentlyAuthenticated: true })).toBe(true);
    expect(isProved(without(known, 'verification') as unknown as DeletionStatus)).toBe(false);
  });
});

describe('the answers while proving', () => {
  const challenge = {
    challengeId: '00000000-0000-4000-8000-000000000001',
    maskedPhone: MASKED,
    expiresAt: '2026-12-30T09:40:00.000Z',
    resendAvailableAt: '2026-12-30T09:31:00.000Z',
    delivery: 'sent',
  };
  it('a code sent', () => {
    expect(isDeletionChallenge(challenge)).toBe(true);
    for (const field of Object.keys(challenge))
      expect(isDeletionChallenge(without(challenge, field)), field).toBe(false);
    for (const change of [
      { challengeId: 'c-1' },
      { maskedPhone: '+12025550101' },
      { maskedPhone: '***' },
      { expiresAt: '2026-12-30' },
      { delivery: 'lost' },
      { resendAvailableAt: '2026-12-30T09:40:00.001Z' },
    ])
      expect(isDeletionChallenge({ ...challenge, ...change })).toBe(false);
    for (const value of UNREADABLE) expect(isDeletionChallenge(value)).toBe(false);
  });
  it('a proof given', () => {
    expect(isDeletionProof({ method: 'phone', provedUntil: NOW })).toBe(true);
    expect(isDeletionProof({ method: 'email', provedUntil: NOW })).toBe(false);
    expect(isDeletionProof({ method: 'phone', provedUntil: null })).toBe(false);
    for (const value of UNREADABLE) expect(isDeletionProof(value)).toBe(false);
  });
});

describe('when a proof counts (C4.2-R01)', () => {
  const now = new Date(NOW);
  const at = (ms: number) => new Date(now.getTime() + ms);
  const nothing = { provedAt: null, latest: null };

  it('for ten minutes from the authentication', () => {
    expect(proofStands(at(-DELETION_PROOF_MS), now)).toBe(true);
    expect(proofStands(at(-DELETION_PROOF_MS - 1), now)).toBe(false);
    expect(proofStands(null, now)).toBe(false);
    expect(judgeProof(nothing, at(-DELETION_PROOF_MS), now)).toEqual({
      provedAt: at(-DELETION_PROOF_MS),
      latest: at(-DELETION_PROOF_MS),
    });
    expect(judgeProof(nothing, at(-DELETION_PROOF_MS - 1), now)).toBe('refused');
  });

  it('never from the future: a clock a little ahead counts from now, a wrong one not at all', () => {
    expect(judgeProof(nothing, at(30_000), now)).toEqual({ provedAt: now, latest: at(30_000) });
    expect(judgeProof(nothing, at(30_001), now)).toBe('refused');
    expect(judgeProof(nothing, new Date(Number.NaN), now)).toBe('refused');
  });

  it('the same or an older authentication changes nothing while a proof stands, and brings none back', () => {
    const latest = at(-60_000);
    for (const late of [latest, at(-60_001)]) {
      expect(judgeProof({ provedAt: latest, latest }, late, now)).toBe('standing');
      expect(judgeProof({ provedAt: null, latest }, late, now)).toBe('refused');
    }
    expect(judgeProof({ provedAt: null, latest }, at(-59_999), now)).toMatchObject({ latest: at(-59_999) });
  });
});
