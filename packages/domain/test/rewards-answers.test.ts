import { describe, expect, it } from 'vitest';
import {
  isAttemptAnswer,
  isCaseResolution,
  isCollectedAnswer,
  isComplaintAnswer,
  isDeletionAnswer,
  isHandoverAnswer,
  isPurchaseChangeAnswer,
  readIssuedCode,
  readQrAnswer,
} from '../src/rewards/answers.js';

/**
 * Owner decision 53, P05-16: a successful status is not enough; the answer must be the one the command
 * gives, for the record it was sent for. Every refusal here is what an empty, cut-off, malformed or
 * foreign body looks like once the transport has read it (an unreadable body reads as `{}`).
 */
const REWARD = '0b8f5490-0000-4000-8000-000000000001';
const OTHER = '0b8f5490-0000-4000-8000-000000000002';
const REVIEW = '0b8f5490-0000-4000-8000-000000000003';
const ATTEMPT = '0b8f5490-0000-4000-8000-000000000004';
const SHOP = '0b8f5490-0000-4000-8000-000000000005';
const COMPLAINT = '0b8f5490-0000-4000-8000-000000000006';
const NOW = '2027-06-20T10:00:00.000Z';
const LATER = '2027-06-20T10:10:00.000Z';
const facts = {
  programName: 'Cedar card',
  emblem: 'cup',
  kind: 'item',
  description: 'Free coffee',
  percent: null,
  amountMinor: null,
  currency: null,
};
/** What a transport hands over for an empty, invalid or cut-off body. */
const UNREADABLE = [undefined, null, {}, [], '', 'ok', 0, true];
const without = (value: Record<string, unknown>, key: string) =>
  Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

describe('short-code issuance: fresh, recovered or no answer', () => {
  const fresh = { code: 'ABC234', recovered: false, active: true, expiresAt: LATER, serverTime: NOW };
  const recovered = { code: null, recovered: true, active: true, expiresAt: LATER, serverTime: NOW };

  it('A: a fresh code is read with its expiry and the server time', () => {
    expect(readIssuedCode(fresh)).toEqual({
      kind: 'fresh',
      code: 'ABC234',
      expiresAt: LATER,
      serverTime: NOW,
    });
  });

  it('B: a recovered request whose code cannot be shown again, active or not, with or without expiry', () => {
    expect(readIssuedCode(recovered)).toEqual({
      kind: 'recovered',
      active: true,
      expiresAt: LATER,
      serverTime: NOW,
    });
    expect(readIssuedCode({ ...recovered, active: false, expiresAt: null })).toMatchObject({
      kind: 'recovered',
      active: false,
      expiresAt: null,
    });
  });

  it('C: empty, unreadable and incomplete answers are no answer', () => {
    for (const value of UNREADABLE) expect(readIssuedCode(value)).toBeNull();
    for (const key of Object.keys(fresh)) expect(readIssuedCode(without(fresh, key)), key).toBeNull();
    for (const key of ['recovered', 'active', 'serverTime', 'code'])
      expect(readIssuedCode(without(recovered, key)), key).toBeNull();
  });

  it('C: a wrong code format, state, flag or time is no answer', () => {
    for (const code of ['abc234', 'ABC23', 'ABC2345', 'ABCI01', '', null, 123456])
      expect(readIssuedCode({ ...fresh, code }), String(code)).toBeNull();
    // A fresh code must be live, after the server's time; a recovered one shows no code.
    expect(readIssuedCode({ ...fresh, active: false })).toBeNull();
    expect(readIssuedCode({ ...fresh, expiresAt: NOW })).toBeNull();
    expect(readIssuedCode({ ...fresh, expiresAt: '2027-06-20T09:00:00.000Z' })).toBeNull();
    expect(readIssuedCode({ ...fresh, expiresAt: null })).toBeNull();
    expect(readIssuedCode({ ...recovered, code: 'ABC234' })).toBeNull();
    expect(readIssuedCode({ ...fresh, recovered: 'false' })).toBeNull();
    expect(readIssuedCode({ ...fresh, recovered: undefined })).toBeNull();
    for (const time of [
      '2027-06-20',
      // No zone: not an instant.
      '2027-06-20T10:00:00',
      'not a date',
      '2027-13-40T10:00:00.000Z',
      1_780_000_000,
    ])
      expect(readIssuedCode({ ...fresh, serverTime: time }), String(time)).toBeNull();
  });
});

describe('collection attempts, QR answers and confirmations', () => {
  const attempt = {
    attemptId: ATTEMPT,
    status: 'reserved',
    endReason: null,
    shopId: SHOP,
    reward: facts,
    collectionDeadline: LATER,
    canReissue: false,
    activeUntil: LATER,
    qrExpiresAt: null,
    confirmedAt: null,
    serverTime: NOW,
  };
  const link = `https://tornaki.test/r/#t=tc_${'a'.repeat(43)}`;

  it('accepts the attempt it was sent for, in a state that command leaves', () => {
    expect(isAttemptAnswer(attempt)).toBe(true);
    expect(isAttemptAnswer(attempt, { attemptId: ATTEMPT, statuses: ['reserved'] })).toBe(true);
    expect(isAttemptAnswer(attempt, { attemptId: OTHER })).toBe(false);
    expect(isAttemptAnswer({ ...attempt, status: 'handover_review' }, { statuses: ['reserved'] })).toBe(
      false,
    );
    expect(isAttemptAnswer({ ...attempt, status: 'collected' })).toBe(false);
    for (const value of UNREADABLE) expect(isAttemptAnswer(value)).toBe(false);
    for (const key of [
      'attemptId',
      'status',
      'reward',
      'collectionDeadline',
      'activeUntil',
      'serverTime',
      'canReissue',
    ])
      expect(isAttemptAnswer(without(attempt, key)), key).toBe(false);
    expect(isAttemptAnswer({ ...attempt, activeUntil: 'soon' })).toBe(false);
    expect(isAttemptAnswer({ ...attempt, reward: { ...facts, kind: 'cash' } })).toBe(false);
  });

  it('a QR answer: a live QR, or one already issued that cannot be shown again', () => {
    const live = { ...attempt, status: 'qr_issued', qrExpiresAt: LATER, qr: { url: link, expiresAt: LATER } };
    expect(readQrAnswer(live, ATTEMPT)).toEqual({ qr: { url: link, expiresAt: LATER }, lost: false });
    expect(readQrAnswer({ ...live, qr: null }, ATTEMPT)).toEqual({ qr: null, lost: true });
    expect(readQrAnswer(live, OTHER)).toBeNull();
    expect(
      readQrAnswer({ ...live, qr: { url: 'https://tornaki.test/r/', expiresAt: LATER } }, ATTEMPT),
    ).toBeNull();
    expect(readQrAnswer({ ...live, qr: { url: link } }, ATTEMPT)).toBeNull();
    expect(readQrAnswer({ ...live, status: 'expired' }, ATTEMPT)).toBeNull();
    for (const value of UNREADABLE) expect(readQrAnswer(value, ATTEMPT)).toBeNull();
  });

  it('a confirmation names the reward it collected', () => {
    const collected = {
      state: 'confirmed',
      rewardId: REWARD,
      reward: facts,
      collectedAt: NOW,
      shop: { name: 'Cedar Cup' },
      replayed: false,
    };
    expect(isCollectedAnswer(collected)).toBe(true);
    expect(isCollectedAnswer(collected, REWARD)).toBe(true);
    expect(isCollectedAnswer(collected, OTHER)).toBe(false);
    expect(isCollectedAnswer({ ...collected, state: 'released' })).toBe(false);
    expect(isCollectedAnswer({ ...collected, collectedAt: null })).toBe(false);
    for (const value of UNREADABLE) expect(isCollectedAnswer(value)).toBe(false);
  });

  it('a handover answer is bound to its reward, its review and its answer', () => {
    const received = {
      state: 'confirmed',
      rewardId: REWARD,
      reviewId: REVIEW,
      reward: facts,
      collectedAt: NOW,
      shop: { name: 'Cedar Cup' },
      replayed: false,
    };
    const released = { state: 'released', rewardId: REWARD, reviewId: REVIEW, reward: facts, replayed: true };
    const sent = { rewardId: REWARD, reviewId: REVIEW };
    expect(isHandoverAnswer(received, { ...sent, answer: 'received' })).toBe(true);
    expect(isHandoverAnswer(released, { ...sent, answer: 'not_received' })).toBe(true);
    // Another review (review B answered for A), another reward, or the other answer: not this one's.
    expect(isHandoverAnswer({ ...received, reviewId: OTHER }, { ...sent, answer: 'received' })).toBe(false);
    expect(isHandoverAnswer({ ...released, rewardId: OTHER }, { ...sent, answer: 'not_received' })).toBe(
      false,
    );
    expect(isHandoverAnswer(released, { ...sent, answer: 'received' })).toBe(false);
    expect(isHandoverAnswer(received, { ...sent, answer: 'not_received' })).toBe(false);
    for (const value of UNREADABLE)
      expect(isHandoverAnswer(value, { ...sent, answer: 'received' })).toBe(false);
  });
});

describe('complaints, cases, deletion and returns', () => {
  const complaint = {
    id: COMPLAINT,
    reference: 'KQ7MZP2A',
    status: 'open',
    outcome: null,
    handledBy: 'retailer',
    shop: { id: SHOP, name: 'Cedar Cup' },
    reward: { id: REWARD, ...facts, state: 'available', deadline: LATER, timeZone: 'Asia/Beirut' },
    filedAt: NOW,
    firstResponseDueAt: LATER,
    firstRespondedAt: null,
    decidedAt: null,
    serverTime: NOW,
  };

  it('a complaint answer names the complaint, reward and shop it was sent for, in any server status', () => {
    expect(isComplaintAnswer(complaint, { rewardId: REWARD, shopId: SHOP })).toBe(true);
    expect(isComplaintAnswer(complaint, { complaintId: COMPLAINT })).toBe(true);
    // A replay answers with the complaint as it is now: a later decision is still this complaint.
    expect(
      isComplaintAnswer({ ...complaint, status: 'rejected', decidedAt: NOW }, { complaintId: COMPLAINT }),
    ).toBe(true);
    expect(isComplaintAnswer(complaint, { rewardId: REWARD, shopId: OTHER })).toBe(false);
    expect(isComplaintAnswer(complaint, { rewardId: OTHER })).toBe(false);
    expect(isComplaintAnswer(complaint, { complaintId: OTHER })).toBe(false);
    expect(isComplaintAnswer({ ...complaint, status: 'pending' }, {})).toBe(false);
    expect(isComplaintAnswer({ ...complaint, filedAt: 'yesterday' }, {})).toBe(false);
    for (const key of ['id', 'reference', 'status', 'shop', 'reward', 'filedAt', 'serverTime'])
      expect(isComplaintAnswer(without(complaint, key), {}), key).toBe(false);
    for (const value of UNREADABLE) expect(isComplaintAnswer(value, {})).toBe(false);
  });

  it('a case resolution is that case, resolved', () => {
    const resolved = {
      id: REVIEW,
      kind: 'unconfirmed_handover',
      status: 'resolved',
      outcome: 'manager_released',
      resolutionReason: 'Checked the till',
      resolvedAt: NOW,
      reward: facts,
    };
    expect(isCaseResolution(resolved, REVIEW)).toBe(true);
    expect(isCaseResolution(resolved, OTHER)).toBe(false);
    expect(isCaseResolution({ ...resolved, status: 'open' }, REVIEW)).toBe(false);
    expect(isCaseResolution({ ...resolved, outcome: null }, REVIEW)).toBe(false);
    for (const value of UNREADABLE) expect(isCaseResolution(value, REVIEW)).toBe(false);
  });

  it('a deletion answer holds the received request and the pending counts', () => {
    const answer = {
      request: { reference: 'D7K2PX9Q', status: 'received', channel: 'app', receivedAt: NOW },
      pending: { pendingRewards: 1, openComplaints: 0, pendingOutageClaims: 0 },
      processing: 'awaiting_retention_rules',
      recentlyAuthenticated: true,
    };
    expect(isDeletionAnswer(answer)).toBe(true);
    expect(isDeletionAnswer({ ...answer, request: null })).toBe(false);
    expect(isDeletionAnswer({ ...answer, pending: { ...answer.pending, openComplaints: -1 } })).toBe(false);
    expect(isDeletionAnswer({ ...answer, request: { ...answer.request, receivedAt: 'now' } })).toBe(false);
    for (const value of UNREADABLE) expect(isDeletionAnswer(value)).toBe(false);
  });

  it('a recorded change names the purchase it was made on', () => {
    const recorded = {
      changeId: COMPLAINT,
      replayed: false,
      purchase: {
        purchase: { kind: 'sale', id: REWARD, shopBusinessDate: '2027-06-20' },
        programs: [],
        changes: [],
      },
    };
    expect(isPurchaseChangeAnswer(recorded, { kind: 'sale', id: REWARD })).toBe(true);
    expect(isPurchaseChangeAnswer(recorded, { kind: 'sale', id: OTHER })).toBe(false);
    expect(isPurchaseChangeAnswer(recorded, { kind: 'outage_claim', id: REWARD })).toBe(false);
    expect(isPurchaseChangeAnswer({ ...recorded, changeId: 'x' }, { kind: 'sale', id: REWARD })).toBe(false);
    for (const value of UNREADABLE)
      expect(isPurchaseChangeAnswer(value, { kind: 'sale', id: REWARD })).toBe(false);
  });
});
