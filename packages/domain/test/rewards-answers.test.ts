import { describe, expect, it } from 'vitest';
import {
  ATTEMPT_AFTER,
  isAttemptAnswer,
  isCaseResolution,
  isCollectedAnswer,
  isCollectionPreview,
  isComplaintAnswer,
  isComplaintView,
  isDeletionAnswer,
  isHandoverAnswer,
  isPurchaseChangeAnswer,
  isPurchaseDetail,
  readIssuedCode,
  readQrAnswer,
  type ComplaintAudience,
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

  const AT = { shopId: SHOP };
  const EXPECT = { shopId: SHOP, attemptId: ATTEMPT };

  it('accepts the attempt it was sent for, in a state that command leaves', () => {
    expect(isAttemptAnswer(attempt, AT)).toBe(true);
    expect(isAttemptAnswer(attempt, { ...EXPECT, statuses: ['reserved'] })).toBe(true);
    expect(
      isAttemptAnswer({ ...attempt, status: 'handover_review' }, { ...AT, statuses: ['reserved'] }),
    ).toBe(false);
    expect(isAttemptAnswer({ ...attempt, status: 'collected' }, AT)).toBe(false);
    for (const value of UNREADABLE) expect(isAttemptAnswer(value, AT)).toBe(false);
    for (const key of [
      'attemptId',
      'shopId',
      'status',
      'reward',
      'collectionDeadline',
      'activeUntil',
      'serverTime',
      'canReissue',
    ])
      expect(isAttemptAnswer(without(attempt, key), AT), key).toBe(false);
    expect(isAttemptAnswer({ ...attempt, activeUntil: 'soon' }, AT)).toBe(false);
    expect(isAttemptAnswer({ ...attempt, reward: { ...facts, kind: 'cash' } }, AT)).toBe(false);
  });

  it.each([
    ['this attempt, this shop', {}, true],
    ['this attempt, another shop', { shopId: OTHER }, false],
    ['another attempt, this shop', { attemptId: OTHER }, false],
    ['another shop, already confirmed', { shopId: OTHER, status: 'confirmed' }, false],
  ])('identity (MDA-061): %s', (_, patch, accepted) => {
    expect(isAttemptAnswer({ ...attempt, ...patch }, EXPECT)).toBe(accepted);
  });

  // Owner decision 65B, MDA-060: the same check now stands before every read and poll.
  it('a reward of nothing is refused', () => {
    const reward = (patch: object) => isAttemptAnswer({ ...attempt, reward: { ...facts, ...patch } }, AT);
    expect(reward({ kind: 'discount', percent: 10 })).toBe(true);
    expect(reward({ kind: 'discount', amountMinor: 500, currency: 'USD' })).toBe(true);
    expect(reward({ kind: 'discount' })).toBe(false);
    expect(reward({ kind: 'discount', amountMinor: 500 })).toBe(false);
    expect(reward({ kind: 'discount', percent: 10, amountMinor: 500, currency: 'USD' })).toBe(false);
    expect(reward({ percent: 10 })).toBe(false);
  });

  // The reasons the API and the worker record with each status (owner decision 65C, D2).
  it.each([
    ['reserved', [null]],
    ['qr_issued', [null]],
    ['handover_review', [null]],
    ['confirmed', ['customer_confirmed']],
    ['expired', ['qr_expired', 'reservation_expired']],
    ['cancelled', ['cancelled', 'reward_paused', 'reward_expired', 'superseded']],
    ['review_closed', ['customer_denied', 'manager_released', 'reward_paused', 'reward_expired']],
  ])('%s ends only for its own reasons', (status, reasons) => {
    const read = (endReason: unknown, canReissue = false) =>
      isAttemptAnswer({ ...attempt, status, endReason, canReissue }, AT);
    for (const reason of reasons) expect(read(reason), String(reason)).toBe(true);
    expect(read(reasons[0] === null ? 'cancelled' : null)).toBe(false);
    expect(read('customer_confirmed')).toBe(status === 'confirmed');
    expect(read(undefined)).toBe(false);
    // Only an expired attempt may offer a fresh QR.
    expect(read(reasons[0], true)).toBe(status === 'expired');
  });

  it('a cancelled or reported attempt is not open, and an issued QR is not merely reserved', () => {
    const REASONS: Record<string, string> = {
      confirmed: 'customer_confirmed',
      expired: 'qr_expired',
      cancelled: 'cancelled',
      review_closed: 'customer_denied',
    };
    const after = (command: keyof typeof ATTEMPT_AFTER, status: string) =>
      isAttemptAnswer(
        { ...attempt, status, endReason: REASONS[status] ?? null },
        { ...AT, statuses: ATTEMPT_AFTER[command] },
      );
    for (const command of ['qr', 'cancel', 'report'] as const) {
      expect(after(command, 'reserved'), command).toBe(false);
      expect(after(command, 'qr_issued'), command).toBe(command === 'qr');
      for (const status of ['confirmed', 'expired', 'cancelled', 'handover_review', 'review_closed'])
        expect(after(command, status), command).toBe(true);
    }
  });

  it('a QR answer: a live QR, or one already issued that cannot be shown again', () => {
    const live = { ...attempt, status: 'qr_issued', qrExpiresAt: LATER, qr: { url: link, expiresAt: LATER } };
    const lapsed = { ...live, status: 'expired', endReason: 'qr_expired', qrExpiresAt: null };
    expect(readQrAnswer(live, EXPECT)).toEqual({ qr: { url: link, expiresAt: LATER }, lost: false });
    expect(readQrAnswer({ ...live, qr: null }, EXPECT)).toEqual({ qr: null, lost: true });
    expect(readQrAnswer({ ...lapsed, qr: null }, EXPECT)).toEqual({ qr: null, lost: false });
    expect(readQrAnswer({ ...live, qr: undefined }, EXPECT)).toBeNull();
    expect(readQrAnswer({ ...live, status: 'reserved', qr: null }, EXPECT)).toBeNull();
    expect(readQrAnswer(live, { ...EXPECT, attemptId: OTHER })).toBeNull();
    expect(readQrAnswer(live, { ...EXPECT, shopId: OTHER })).toBeNull();
    for (const url of ['https://tornaki.test/r/', link.slice(link.indexOf('#')), link.replace('/r/', '/c/')])
      expect(readQrAnswer({ ...live, qr: { url, expiresAt: LATER } }, EXPECT), url).toBeNull();
    expect(readQrAnswer({ ...live, qr: { url: link } }, EXPECT)).toBeNull();
    // One expiry, said twice.
    expect(readQrAnswer({ ...live, qrExpiresAt: NOW }, EXPECT)).toBeNull();
    expect(readQrAnswer(lapsed, EXPECT)).toBeNull();
    for (const value of UNREADABLE) expect(readQrAnswer(value, EXPECT)).toBeNull();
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
    expect(isCollectedAnswer(collected, REWARD)).toBe(true);
    expect(isCollectedAnswer({ ...collected, replayed: true }, REWARD)).toBe(true);
    // Decision 54, P05-20 C: always the reward presented for confirmation, never another one.
    expect(isCollectedAnswer(collected, OTHER)).toBe(false);
    expect(isCollectedAnswer(collected, '')).toBe(false);
    expect(isCollectedAnswer({ ...collected, rewardId: undefined }, REWARD)).toBe(false);
    expect(isCollectedAnswer({ ...collected, state: 'released' }, REWARD)).toBe(false);
    expect(isCollectedAnswer({ ...collected, collectedAt: null }, REWARD)).toBe(false);
    expect(isCollectedAnswer({ ...collected, reward: { ...facts, kind: undefined } }, REWARD)).toBe(false);
    expect(isCollectedAnswer({ ...collected, shop: null }, REWARD)).toBe(false);
    for (const value of UNREADABLE) expect(isCollectedAnswer(value, REWARD)).toBe(false);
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

describe('complaints (decision 54, P05-20 A): the whole view each audience reads', () => {
  const base = {
    id: COMPLAINT,
    reference: 'KQ7MZP2A',
    status: 'open',
    outcome: null,
    handledBy: 'retailer',
    escalation: null,
    shop: { id: SHOP, name: 'Cedar Cup' },
    reward: { id: REWARD, ...facts, state: 'available', deadline: LATER, timeZone: 'Asia/Beirut' },
    filedAt: NOW,
    firstResponseDueAt: LATER,
    firstRespondedAt: null,
    decidedAt: null,
    decisionReason: null,
    appealEnded: false,
    serverTime: NOW,
    description: 'Refused at the till',
    actions: [{ kind: 'filed', by: 'customer', message: 'Refused at the till', at: NOW }],
  };
  const customer = { ...base, canEscalate: true, escalationAllowedUntil: null };
  const manager = base;
  const support = {
    ...base,
    handledBy: 'support',
    escalation: { cause: 'customer', dueAt: LATER, recorded: true },
    retailer: { name: 'Cedar Cup SARL' },
    customer: { maskedPhone: '+961 •• ••• 123' },
    actions: [
      ...base.actions,
      { kind: 'customer_escalated', by: 'customer', message: null, at: NOW },
      { kind: 'note', by: 'support', message: 'Called the shop', at: NOW },
    ],
  };
  const views: [ComplaintAudience, Record<string, unknown>][] = [
    ['customer', customer],
    ['manager', manager],
    ['support', support],
  ];
  const decided = {
    status: 'rejected',
    outcome: 'rejected',
    decidedAt: NOW,
    decisionReason: 'The reward was already collected',
  };

  it('13: complete answers for each role are accepted, with their own fields only', () => {
    for (const [audience, view] of views) expect(isComplaintView(view, audience), audience).toBe(true);
    // Support-only fields are never required of the customer or the manager.
    expect(isComplaintView(without(customer, 'retailer'), 'customer')).toBe(true);
    expect(isComplaintView(manager, 'manager')).toBe(true);
    // The customer's next step is the customer's only; support's view needs its retailer and phone.
    expect(isComplaintView(manager, 'customer')).toBe(false);
    expect(isComplaintView(customer, 'support')).toBe(false);
    expect(isComplaintView({ ...support, customer: { maskedPhone: null } }, 'support')).toBe(true);
  });

  it('1 to 3: missing, null and invalid actions are no answer', () => {
    for (const [audience, view] of views) {
      expect(isComplaintView(without(view, 'actions'), audience), audience).toBe(false);
      expect(isComplaintView({ ...view, actions: null }, audience), audience).toBe(false);
      expect(isComplaintView({ ...view, actions: {} }, audience), audience).toBe(false);
      for (const action of [
        {},
        null,
        'filed',
        { kind: 'filed', by: 'customer', message: 'x' },
        { kind: 'filed', by: 'customer', at: NOW },
        { kind: 'filed', by: 'customer', message: '', at: NOW },
        { kind: 'filed', by: 'customer', message: 7, at: NOW },
        { kind: 'filed', by: 'robot', message: null, at: NOW },
        { kind: 'appealed', by: 'customer', message: null, at: NOW },
        { kind: 'filed', by: 'customer', message: null, at: 'today' },
      ])
        expect(
          isComplaintView({ ...view, actions: [...(view.actions as unknown[]), action] }, audience),
          `${audience} ${JSON.stringify(action)}`,
        ).toBe(false);
    }
    // An empty history is a history; nullable messages stay valid.
    expect(isComplaintView({ ...customer, actions: [] }, 'customer')).toBe(true);
  });

  it('3: internal notes are support’s only (their approved visibility)', () => {
    const note = { kind: 'note', by: 'support', message: 'Internal', at: NOW };
    const pickup = { kind: 'pickup_note', by: 'support', message: 'Ready Friday', at: NOW };
    expect(isComplaintView({ ...customer, actions: [note] }, 'customer')).toBe(false);
    expect(isComplaintView({ ...manager, actions: [note] }, 'manager')).toBe(false);
    expect(isComplaintView({ ...customer, actions: [pickup] }, 'customer')).toBe(true);
    expect(isComplaintView({ ...manager, actions: [pickup] }, 'manager')).toBe(true);
  });

  it('4: missing nested reward or shop presentation data is no answer', () => {
    for (const [audience, view] of views) {
      for (const key of ['shop', 'reward']) expect(isComplaintView(without(view, key), audience)).toBe(false);
      expect(isComplaintView({ ...view, shop: { id: SHOP } }, audience)).toBe(false);
      for (const key of ['id', 'programName', 'description', 'kind', 'state', 'deadline', 'timeZone'])
        expect(
          isComplaintView(
            { ...view, reward: without(view.reward as Record<string, unknown>, key) },
            audience,
          ),
          `${audience} reward.${key}`,
        ).toBe(false);
    }
  });

  it('9: the complaint, reward and shop it was sent for', () => {
    const answer = (expect_: Record<string, string>) =>
      isComplaintAnswer(customer, { audience: 'customer', ...expect_ });
    expect(answer({ rewardId: REWARD, shopId: SHOP })).toBe(true);
    expect(answer({ complaintId: COMPLAINT })).toBe(true);
    expect(answer({ complaintId: OTHER })).toBe(false);
    expect(answer({ rewardId: OTHER, shopId: SHOP })).toBe(false);
    expect(answer({ rewardId: REWARD, shopId: OTHER })).toBe(false);
    expect(isComplaintAnswer(manager, { audience: 'manager', complaintId: COMPLAINT, shopId: SHOP })).toBe(
      true,
    );
    expect(isComplaintAnswer(support, { audience: 'support', complaintId: OTHER })).toBe(false);
  });

  it('10: an invalid status, outcome, owner, decision or timestamp is no answer', () => {
    for (const [field, value] of [
      ['status', 'pending'],
      ['status', 'escalated'],
      ['outcome', 'upheld'],
      ['handledBy', 'manager'],
      ['filedAt', 'yesterday'],
      ['firstResponseDueAt', null],
      ['firstRespondedAt', 'soon'],
      ['serverTime', undefined],
      ['decidedAt', NOW],
      ['decisionReason', 'A reason without a decision'],
      ['appealEnded', 'no'],
      ['canEscalate', 'yes'],
      ['escalationAllowedUntil', LATER],
      ['escalation', { cause: 'customer', dueAt: LATER, recorded: true }],
      ['id', 'complaint-1'],
      ['reference', ''],
      ['description', null],
    ] as const)
      expect(isComplaintView({ ...customer, [field]: value }, 'customer'), `${field}`).toBe(false);
    // Support handles it: its escalation must be described, with a known cause.
    expect(isComplaintView({ ...support, escalation: null }, 'support')).toBe(false);
    expect(
      isComplaintView(
        { ...support, escalation: { cause: 'boredom', dueAt: LATER, recorded: true } },
        'support',
      ),
    ).toBe(false);
    expect(isComplaintView({ ...customer, reward: { ...customer.reward, state: 'used' } }, 'customer')).toBe(
      false,
    );
  });

  it('every status the complaint can reach, with its outcome and decision (replays answer the present)', () => {
    const rejected = { ...customer, ...decided, canEscalate: true, escalationAllowedUntil: LATER };
    expect(isComplaintView(rejected, 'customer')).toBe(true);
    expect(isComplaintView({ ...rejected, escalationAllowedUntil: null }, 'customer')).toBe(true);
    expect(
      isComplaintView({ ...customer, ...decided, status: 'upheld', outcome: 'upheld' }, 'customer'),
    ).toBe(true);
    for (const outcome of ['collected', 'rejected_final'])
      expect(
        isComplaintView(
          { ...customer, ...decided, status: 'closed', outcome, canEscalate: false },
          'customer',
        ),
        outcome,
      ).toBe(true);
    // A decision without its reason, or an open complaint's escalation window, is not the server's.
    expect(isComplaintView({ ...rejected, decisionReason: null }, 'customer')).toBe(false);
    expect(isComplaintView({ ...rejected, decidedAt: null }, 'customer')).toBe(false);
    expect(
      isComplaintView({ ...customer, ...decided, status: 'closed', outcome: 'rejected' }, 'customer'),
    ).toBe(false);
  });

  it('11: empty and truncated answers are no answer for any audience', () => {
    for (const [audience] of views)
      for (const value of UNREADABLE) expect(isComplaintView(value, audience)).toBe(false);
    for (const key of Object.keys(customer))
      expect(isComplaintView(without(customer, key), 'customer'), key).toBe(key === 'retailer');
  });
});

describe('cases and deletion', () => {
  it('a case resolution is that case, resolved with an outcome its kind can have', () => {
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
    // A replay answers with the case as it is now: a system outcome is still this case's answer.
    expect(isCaseResolution({ ...resolved, outcome: 'reward_ended' }, REVIEW)).toBe(true);
    expect(isCaseResolution({ ...resolved, kind: 'post_collection_return', outcome: 'other' }, REVIEW)).toBe(
      true,
    );
    expect(isCaseResolution(resolved, OTHER)).toBe(false);
    expect(isCaseResolution({ ...resolved, status: 'open' }, REVIEW)).toBe(false);
    expect(isCaseResolution({ ...resolved, outcome: null }, REVIEW)).toBe(false);
    expect(isCaseResolution({ ...resolved, outcome: 'whatever' }, REVIEW)).toBe(false);
    expect(isCaseResolution({ ...resolved, kind: 'post_collection_return' }, REVIEW)).toBe(false);
    expect(isCaseResolution(without(resolved, 'kind'), REVIEW)).toBe(false);
    for (const value of UNREADABLE) expect(isCaseResolution(value, REVIEW)).toBe(false);
  });

  it('a deletion answer is the status the screens show, with the received request', () => {
    const answer = {
      request: {
        reference: 'D7K2PX9Q',
        status: 'received',
        channel: 'app',
        receivedAt: NOW,
        acknowledgedAt: NOW,
        pendingAtRequest: { pendingRewards: 1, openComplaints: 0, pendingOutageClaims: 0 },
      },
      pending: { pendingRewards: 1, openComplaints: 0, pendingOutageClaims: 0 },
      processing: 'awaiting_retention_rules',
      recentlyAuthenticated: true,
    };
    expect(isDeletionAnswer(answer)).toBe(true);
    // The request already open from the other channel is the answer too.
    expect(isDeletionAnswer({ ...answer, request: { ...answer.request, channel: 'web' } })).toBe(true);
    expect(isDeletionAnswer({ ...answer, request: null })).toBe(false);
    expect(isDeletionAnswer({ ...answer, request: { ...answer.request, status: 'deleted' } })).toBe(false);
    expect(isDeletionAnswer({ ...answer, request: { ...answer.request, channel: 'fax' } })).toBe(false);
    expect(isDeletionAnswer({ ...answer, pending: { ...answer.pending, openComplaints: -1 } })).toBe(false);
    expect(isDeletionAnswer({ ...answer, request: { ...answer.request, receivedAt: 'now' } })).toBe(false);
    expect(isDeletionAnswer(without(answer, 'processing'))).toBe(false);
    expect(isDeletionAnswer(without(answer, 'recentlyAuthenticated'))).toBe(false);
    for (const value of UNREADABLE) expect(isDeletionAnswer(value)).toBe(false);
  });
});

describe('returns and corrections (decision 54, P05-20 B): the whole purchase the screen renders', () => {
  const PROGRAM = '0b8f5490-0000-4000-8000-000000000010';
  const SPEND = '0b8f5490-0000-4000-8000-000000000011';
  const RETURN = '0b8f5490-0000-4000-8000-000000000020';
  const CHANGE = '0b8f5490-0000-4000-8000-000000000021';
  const PURCHASE = '0b8f5490-0000-4000-8000-000000000030';
  const stamps = {
    programId: PROGRAM,
    name: 'Cedar card',
    mechanic: 'stamps',
    currency: null,
    version: 1,
    open: true,
    endsAt: LATER,
    returnPolicy: 'pause',
    field: 'itemCount',
    original: 5,
    corrected: 5,
    returned: 1,
    remaining: 4,
    originalQuantity: 5,
    creditedQuantity: 4,
    inputsComplete: true,
  };
  const points = {
    ...stamps,
    programId: SPEND,
    name: 'Cedar points',
    mechanic: 'points',
    currency: 'LBP',
    field: 'spendMinor',
    original: 450_000,
    corrected: 450_000,
    returned: 0,
    remaining: 450_000,
  };
  const line = {
    programId: PROGRAM,
    name: 'Cedar card',
    inputsDelta: { itemCount: 1 },
    quantityBefore: 5,
    quantityAfter: 4,
    outcome: 'recalculated',
    rewardEffect: 'none',
  };
  const returned = {
    id: RETURN,
    kind: 'return',
    fullReturn: false,
    correctsChangeId: null,
    reason: 'Customer returned one item',
    posReference: null,
    posTillId: null,
    posBusinessDate: null,
    posDateBasis: null,
    recordedAt: NOW,
    redemptionLinked: false,
    lines: [line],
    cases: [],
  };
  const detail = (changes: unknown[] = [returned], programs: unknown[] = [stamps, points]) => ({
    purchase: {
      kind: 'sale',
      id: PURCHASE,
      reference: 'TK-7F3Q',
      receiptReference: null as string | null,
      tillId: null,
      businessDate: '2027-06-19',
      purchasedAt: NOW,
      posReferenceRequired: false,
      promotional: false,
      shopBusinessDate: '2027-06-20',
      shopTimeZone: 'Asia/Beirut',
    },
    programs,
    changes,
  });
  const recorded = (purchase = detail(), changeId = RETURN) => ({ changeId, replayed: false, purchase });
  const sent = { kind: 'sale' as const, id: PURCHASE, command: 'return' as const };

  it('13 and 14: a complete answer, fresh or replayed, with historical and nullable values', () => {
    expect(isPurchaseChangeAnswer(recorded(), sent)).toBe(true);
    expect(isPurchaseChangeAnswer({ ...recorded(), replayed: true }, sent)).toBe(true);
    // A purchase recorded before decision 52 with a POS refund: its date is the recording date.
    const historical = {
      ...returned,
      posReference: 'R-0042',
      posTillId: 'T2',
      posBusinessDate: '2027-06-20',
      posDateBasis: 'recording_date',
    };
    expect(isPurchaseChangeAnswer(recorded(detail([historical])), sent)).toBe(true);
    expect(
      isPurchaseChangeAnswer(recorded(detail([{ ...historical, posDateBasis: 'pos_refund' }])), sent),
    ).toBe(true);
    // A figure the original purchase never stated, a program no longer named, legitimate zeros.
    const unknown = { ...stamps, original: null, corrected: null, remaining: null, returned: 0 };
    const zero = { ...stamps, corrected: 0, returned: 0, remaining: 0, creditedQuantity: 0 };
    const unnamed = { ...returned, lines: [{ ...line, name: '', quantityAfter: 0 }] };
    expect(isPurchaseChangeAnswer(recorded(detail([unnamed], [unknown, zero])), sent)).toBe(true);
    // A purchase with a receipt reference requires a POS reference.
    const withReceipt = detail();
    withReceipt.purchase = {
      ...withReceipt.purchase,
      receiptReference: 'R-0001',
      posReferenceRequired: true,
    };
    expect(isPurchaseChangeAnswer(recorded(withReceipt), sent)).toBe(true);
  });

  it('5: a history with an empty change object is no answer', () => {
    expect(isPurchaseChangeAnswer(recorded(detail([returned, {}])), sent)).toBe(false);
    expect(isPurchaseChangeAnswer(recorded(detail([{}])), sent)).toBe(false);
    expect(isPurchaseChangeAnswer(recorded(detail([returned, null])), sent)).toBe(false);
    for (const key of ['id', 'kind', 'reason', 'recordedAt', 'lines', 'redemptionLinked', 'posReference'])
      expect(isPurchaseChangeAnswer(recorded(detail([without(returned, key)])), sent), key).toBe(false);
  });

  it('6: missing or malformed return lines are no answer', () => {
    for (const lines of [undefined, null, {}, [{}], [null], [{ ...line, quantityBefore: -1 }]])
      expect(isPurchaseChangeAnswer(recorded(detail([{ ...returned, lines }])), sent), String(lines)).toBe(
        false,
      );
    for (const key of ['programId', 'name', 'quantityBefore', 'quantityAfter', 'outcome', 'rewardEffect'])
      expect(
        isPurchaseChangeAnswer(recorded(detail([{ ...returned, lines: [without(line, key)] }])), sent),
        key,
      ).toBe(false);
    for (const [key, value] of [
      ['outcome', 'refunded'],
      ['rewardEffect', 'deleted'],
      ['quantityAfter', 1.5],
    ] as const)
      expect(
        isPurchaseChangeAnswer(recorded(detail([{ ...returned, lines: [{ ...line, [key]: value }] }])), sent),
        key,
      ).toBe(false);
    // A POS reference without its date or basis, or a date without a reference.
    expect(
      isPurchaseChangeAnswer(
        recorded(detail([{ ...returned, posReference: 'R-1', posDateBasis: 'pos_refund' }])),
        sent,
      ),
    ).toBe(false);
    expect(
      isPurchaseChangeAnswer(recorded(detail([{ ...returned, posBusinessDate: '2027-06-20' }])), sent),
    ).toBe(false);
    expect(
      isPurchaseChangeAnswer(
        recorded(
          detail([
            { ...returned, posReference: 'R-1', posBusinessDate: '2027-02-30', posDateBasis: 'pos_refund' },
          ]),
        ),
        sent,
      ),
    ).toBe(false);
  });

  it('7: missing or malformed program entries are no answer', () => {
    expect(isPurchaseChangeAnswer(recorded(without(detail(), 'programs') as never), sent)).toBe(false);
    for (const programs of [null, {}, [{}], [null]])
      expect(isPurchaseChangeAnswer(recorded(detail([returned], programs as unknown[])), sent)).toBe(false);
    for (const key of ['programId', 'name', 'mechanic', 'field', 'open', 'returned', 'creditedQuantity'])
      expect(isPurchaseChangeAnswer(recorded(detail([returned], [without(stamps, key)])), sent), key).toBe(
        false,
      );
    for (const [key, value] of [
      ['remaining', 3],
      ['remaining', null],
      ['field', 'spendMinor'],
      ['currency', 'USD'],
      ['returned', -1],
      ['corrected', 4.5],
      ['mechanic', 'coins'],
    ] as const)
      expect(
        isPurchaseChangeAnswer(recorded(detail([returned], [{ ...stamps, [key]: value }])), sent),
        key,
      ).toBe(false);
    expect(isPurchaseChangeAnswer(recorded(detail([returned], [{ ...points, currency: null }])), sent)).toBe(
      false,
    );
    expect(isPurchaseChangeAnswer(recorded(detail([returned], [{ ...points, currency: 'EUR' }])), sent)).toBe(
      false,
    );
  });

  it('8: another purchase, or a change that is not this command’s, is no answer', () => {
    expect(isPurchaseChangeAnswer(recorded(), { ...sent, id: OTHER })).toBe(false);
    expect(isPurchaseChangeAnswer(recorded(), { ...sent, kind: 'outage_claim' })).toBe(false);
    // The recorded change is listed on the purchase, and it is of the command's kind.
    expect(isPurchaseChangeAnswer(recorded(detail([]), RETURN), sent)).toBe(false);
    expect(isPurchaseChangeAnswer(recorded(detail(), CHANGE), sent)).toBe(false);
    expect(isPurchaseChangeAnswer(recorded(), { ...sent, command: 'correction' })).toBe(false);
    const fix = { ...returned, id: CHANGE, kind: 'return_correction', correctsChangeId: RETURN };
    const both = detail([returned, fix]);
    expect(
      isPurchaseChangeAnswer(recorded(both, CHANGE), {
        ...sent,
        command: 'return_correction',
        corrects: RETURN,
      }),
    ).toBe(true);
    expect(
      isPurchaseChangeAnswer(recorded(both, CHANGE), {
        ...sent,
        command: 'return_correction',
        corrects: OTHER,
      }),
    ).toBe(false);
    // Only a return correction names a return, and it always does.
    expect(isPurchaseChangeAnswer(recorded(detail([{ ...returned, correctsChangeId: RETURN }])), sent)).toBe(
      false,
    );
    expect(
      isPurchaseChangeAnswer(recorded(detail([returned, { ...fix, correctsChangeId: null }]), CHANGE), {
        ...sent,
        command: 'return_correction',
        corrects: RETURN,
      }),
    ).toBe(false);
  });

  it('10 and 11: invalid flags, dates and empty or truncated answers are no answer', () => {
    for (const [key, value] of [
      ['businessDate', '20/06/2027'],
      ['shopBusinessDate', undefined],
      ['purchasedAt', '2027-06-20'],
      ['posReferenceRequired', true],
      ['promotional', 'no'],
      ['reference', 7],
    ] as const) {
      const bad = detail();
      bad.purchase = { ...bad.purchase, [key]: value };
      expect(isPurchaseDetail(bad, sent), key).toBe(false);
    }
    expect(isPurchaseChangeAnswer({ ...recorded(), replayed: undefined }, sent)).toBe(false);
    expect(isPurchaseChangeAnswer({ ...recorded(), changeId: 'x' }, sent)).toBe(false);
    for (const value of UNREADABLE) expect(isPurchaseChangeAnswer(value, sent)).toBe(false);
    expect(isPurchaseChangeAnswer({ changeId: RETURN, replayed: false, purchase: {} }, sent)).toBe(false);
  });
});

describe('the collection preview names the reward to confirm (P05-20 C)', () => {
  const preview = {
    state: 'ready',
    reward: facts,
    rewardId: REWARD,
    shop: { name: 'Cedar Cup' },
    expiresAt: LATER,
    serverTime: NOW,
  };
  it('accepts every state with its reward; refuses a preview without one', () => {
    for (const state of ['ready', 'expired', 'already_collected', 'unavailable', 'confirmed'])
      expect(isCollectionPreview({ ...preview, state })).toBe(true);
    expect(isCollectionPreview(without(preview, 'rewardId'))).toBe(false);
    expect(isCollectionPreview({ ...preview, state: 'collected' })).toBe(false);
    for (const value of UNREADABLE) expect(isCollectionPreview(value)).toBe(false);
  });
});
