import { describe, expect, it } from 'vitest';
import {
  REWARD_LIMITS,
  applyCorrection,
  applyFullReturn,
  applyReturn,
  applyReturnCorrection,
  calendarDaysLater,
  collectionQrExpiry,
  complaintOwner,
  coverageEndedAt,
  firstResponseDue,
  initialCreditState,
  normalizeShortCode,
  originalInputsComplete,
  platformCapabilities,
  rejectionEscalationUntil,
  requestedAmount,
  reservationEnd,
  rewardDeadline,
  rewardState,
  secondsLeft,
  upheldPickupDeadline,
  type CreditState,
  type EarningRule,
} from '../src/index.js';

const stamps: EarningRule = { mechanic: 'stamps', threshold: 10, stampsPerItem: 1 };
const doubleStamps: EarningRule = { mechanic: 'stamps', threshold: 10, stampsPerItem: 2 };
const points: EarningRule = {
  mechanic: 'points',
  threshold: 100,
  currency: 'USD',
  unitMinor: 100,
  pointsPerUnit: 1,
};
const lbpPoints: EarningRule = {
  mechanic: 'points',
  threshold: 100,
  currency: 'LBP',
  unitMinor: 100_000,
  pointsPerUnit: 3,
};
const visits: EarningRule = { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 2000 };

/** Apply a successful change and return the next state (P05-01: every change is remembered). */
function next(state: CreditState, result: ReturnType<typeof applyReturn>): CreditState {
  if (!result.ok) throw new Error(result.reason);
  return { ...state, corrected: result.corrected, returned: result.returned, credited: result.quantityAfter };
}

describe('return arithmetic from purchase inputs, never from ledger units (P05-01)', () => {
  it('remembers both 0.50 returns of a 12.99 purchase under a 1 point per whole dollar rule', () => {
    let state = initialCreditState(points, { spendMinor: 1299, currency: 'USD' }, 12);
    const first = applyReturn(state, 50);
    expect(first).toMatchObject({ ok: true, quantityBefore: 12, quantityAfter: 12, ledgerDelta: 0 });
    state = next(state, first);
    expect(state.returned).toEqual({ spendMinor: 50, currency: 'USD' });
    const second = applyReturn(state, 50);
    expect(second).toMatchObject({ ok: true, quantityBefore: 12, quantityAfter: 11, ledgerDelta: -1 });
    state = next(state, second);
    expect(state.returned).toEqual({ spendMinor: 100, currency: 'USD' });
    // Ledger units alone (12 → 11) could never tell that 11.99 of spend remains.
    const full = applyFullReturn(state);
    expect(full).toMatchObject({ ok: true, quantityAfter: 0, ledgerDelta: -11, fieldDelta: 1199 });
  });

  it('a correction from 2 to 3 items followed by a full return nets to zero', () => {
    let state = initialCreditState(stamps, { itemCount: 2 }, 2);
    const corrected = applyCorrection(state, 3);
    expect(corrected).toMatchObject({ ok: true, ledgerDelta: 1, quantityAfter: 3, fieldDelta: 1 });
    state = next(state, corrected);
    const full = applyFullReturn(state);
    expect(full).toMatchObject({ ok: true, ledgerDelta: -3, quantityAfter: 0, fieldDelta: 3 });
    // Original +2, correction +1, return −3: net 0.
    expect(2 + 1 - 3).toBe(0);
  });

  it('item stamps use the program stamps per item; several partial returns, then the rest', () => {
    let state = initialCreditState(doubleStamps, { itemCount: 3 }, 6);
    state = next(state, applyReturn(state, 1));
    expect(state.credited).toBe(4);
    state = next(state, applyReturn(state, 1));
    expect(state.credited).toBe(2);
    expect(applyReturn(state, 2)).toEqual({ ok: false, reason: 'return_exceeds_purchase' });
    expect(applyFullReturn(state)).toMatchObject({ ok: true, ledgerDelta: -2, quantityAfter: 0 });
  });

  it('a visit is removed only when the kept spend falls below the inclusive minimum', () => {
    let state = initialCreditState(visits, { transactionSpendMinor: 2500, currency: 'USD' }, 1);
    const kept = applyReturn(state, 500);
    expect(kept).toMatchObject({ ok: true, quantityAfter: 1, ledgerDelta: 0 }); // 20.00 still qualifies
    state = next(state, kept);
    expect(applyReturn(state, 1)).toMatchObject({ ok: true, quantityAfter: 0, ledgerDelta: -1 });
  });

  it('keeps exact minor units for a large LBP spend with its own rounding', () => {
    let state = initialCreditState(lbpPoints, { spendMinor: 1_049_999, currency: 'LBP' }, 30);
    state = next(state, applyReturn(state, 49_999));
    expect(state.credited).toBe(30); // 1,000,000 LBP still 10 whole units
    expect(applyReturn(state, 1)).toMatchObject({ ok: true, quantityAfter: 27 });
  });

  it('a mistaken return is compensated, never erased; zero undoes it', () => {
    let state = initialCreditState(stamps, { itemCount: 3 }, 3);
    state = next(state, applyReturn(state, 2));
    expect(state.credited).toBe(1);
    const undone = applyReturnCorrection(state, 2, 0);
    expect(undone).toMatchObject({ ok: true, ledgerDelta: 2, quantityAfter: 3, fieldDelta: -2 });
    state = next(state, undone);
    expect(applyReturnCorrection(state, 2, 0)).toEqual({ ok: false, reason: 'return_correction_invalid' });
    const restated = applyReturnCorrection(next(state, applyReturn(state, 2)), 2, 1);
    expect(restated).toMatchObject({ ok: true, quantityAfter: 2, ledgerDelta: 1 });
  });

  it('a return after an earlier increasing correction can take back the corrected quantity', () => {
    let state = initialCreditState(stamps, { itemCount: 2 }, 2);
    state = next(state, applyCorrection(state, 4));
    state = next(state, applyReturn(state, 3));
    expect(state.credited).toBe(1);
    expect(applyCorrection(state, 2)).toEqual({ ok: false, reason: 'correction_below_returned' });
    expect(applyCorrection(state, 3)).toMatchObject({ ok: true, quantityAfter: 0, ledgerDelta: -1 });
  });

  it('refuses invalid amounts and incomplete recorded inputs', () => {
    const state = initialCreditState(stamps, { itemCount: 1 }, 1);
    expect(applyReturn(state, -1)).toEqual({ ok: false, reason: 'amount_invalid' });
    expect(applyReturn(state, 1.5)).toEqual({ ok: false, reason: 'amount_invalid' });
    expect(originalInputsComplete({}, stamps)).toBe(false);
    expect(originalInputsComplete({ spendMinor: 100 }, points)).toBe(false);
    expect(originalInputsComplete({ spendMinor: 100, currency: 'USD' }, points)).toBe(true);
  });

  it('reads each program its own field from a request, refusing misrouted fields and other currencies', () => {
    const request = {
      currency: 'USD',
      transactionSpendMinor: 300,
      programs: [
        { programId: 'a', itemCount: 1 },
        { programId: 'b', eligibleSpendMinor: 250 },
      ],
    };
    expect(requestedAmount(stamps, 'a', request)).toEqual({ ok: true, amount: 1 });
    expect(requestedAmount(points, 'b', request)).toEqual({ ok: true, amount: 250 });
    expect(requestedAmount(visits, 'c', request)).toEqual({ ok: true, amount: 300 });
    expect(requestedAmount(stamps, 'z', request)).toEqual({ ok: true, amount: null });
    expect(requestedAmount(points, 'a', request)).toEqual({ ok: false, reason: 'input_not_applicable' });
    expect(requestedAmount(lbpPoints, 'b', request)).toEqual({ ok: false, reason: 'currency_mismatch' });
  });
});

describe('collection deadlines (D8)', () => {
  const at = (iso: string) => new Date(iso);
  it('a QR issued two minutes before the deadline lives two minutes', () => {
    const deadline = at('2027-07-15T20:59:00.000Z'); // 23:59 in Beirut (UTC+3)
    expect(collectionQrExpiry(at('2027-07-15T20:57:00.000Z'), deadline)).toEqual(deadline);
    expect(secondsLeft(deadline, at('2027-07-15T20:57:00.000Z'))).toBe(120);
    expect(collectionQrExpiry(at('2027-07-15T20:00:00.000Z'), deadline)).toEqual(
      at('2027-07-15T20:05:00.000Z'),
    );
    expect(collectionQrExpiry(deadline, deadline)).toBeNull();
    expect(reservationEnd(at('2027-07-15T20:55:00.000Z'), deadline)).toEqual(deadline);
  });

  it('derives the reward state from the clock and never shortens with an individual deadline', () => {
    const end = at('2027-07-15T19:00:00.000Z');
    expect(rewardDeadline(end, null)).toEqual(end);
    expect(rewardDeadline(end, at('2027-07-10T00:00:00.000Z'))).toEqual(end);
    expect(rewardDeadline(end, at('2027-07-20T00:00:00.000Z'))).toEqual(at('2027-07-20T00:00:00.000Z'));
    expect(rewardState({ status: 'earned', deadline: end, now: at('2027-07-15T18:59:59.999Z') })).toBe(
      'available',
    );
    expect(rewardState({ status: 'earned', deadline: end, now: end })).toBe('expired');
    expect(rewardState({ status: 'paused', deadline: end, now: end })).toBe('expired');
    expect(rewardState({ status: 'collected', deadline: end, now: end })).toBe('collected');
  });

  it('normalizes short codes and refuses ambiguous characters', () => {
    expect(normalizeShortCode(' abc-def ')).toBe('ABCDEF');
    expect(normalizeShortCode('ABCDE0')).toBeNull();
    expect(normalizeShortCode('ABCDEFG')).toBeNull();
    expect(REWARD_LIMITS.codeLength).toBe(6);
  });
});

describe('complaints (D9, D10, I3, I4)', () => {
  const at = (iso: string) => new Date(iso);
  const filed = at('2027-07-16T15:05:00.000Z'); // Friday 18:05 in Beirut
  const due = firstResponseDue(filed);

  it('24 elapsed hours, weekends included; the due instant itself is too late', () => {
    expect(due).toEqual(at('2027-07-17T15:05:00.000Z'));
    const base = {
      escalatedAt: null,
      escalationCause: null,
      escalationDueAt: null,
      firstRespondedAt: null,
      firstResponseDueAt: due,
      coverageEndedAt: null,
    };
    expect(complaintOwner({ ...base, now: new Date(due.getTime() - 1) })).toEqual({ owner: 'retailer' });
    expect(complaintOwner({ ...base, now: due })).toEqual({
      owner: 'support',
      cause: 'first_response_missed',
      dueAt: due,
      recorded: false,
    });
    expect(complaintOwner({ ...base, firstRespondedAt: filed, now: due })).toEqual({ owner: 'retailer' });
  });

  it('takeover at the actual coverage end, inside the 24 hours; a freeze is not expiry', () => {
    const end = at('2027-07-17T00:00:00.000Z');
    const cancelled = { status: 'active' as const, paidThrough: end, cancelAtPeriodEnd: true };
    expect(coverageEndedAt({ ...cancelled, now: at('2027-07-16T23:59:59.999Z') })).toBeNull();
    // The worker has not caught up (stored active): the clock still decides.
    expect(coverageEndedAt({ ...cancelled, now: at('2027-07-17T01:00:00.000Z') })).toEqual(end);
    expect(coverageEndedAt({ status: 'ended', paidThrough: end, cancelAtPeriodEnd: true, now: end })).toEqual(
      end,
    );
    expect(
      coverageEndedAt({
        status: 'frozen',
        paidThrough: end,
        cancelAtPeriodEnd: false,
        now: at('2027-08-01T00:00:00Z'),
      }),
    ).toBeNull();
    // A lapsed renewal without cancellation (manual unpaid, delayed worker) is a freeze, not expiry.
    expect(
      coverageEndedAt({
        status: 'active',
        paidThrough: end,
        cancelAtPeriodEnd: false,
        now: at('2027-08-01T00:00:00Z'),
      }),
    ).toBeNull();
    expect(
      complaintOwner({
        escalatedAt: null,
        escalationCause: null,
        escalationDueAt: null,
        firstRespondedAt: null,
        firstResponseDueAt: due,
        coverageEndedAt: end,
        now: at('2027-07-17T00:00:00.000Z'),
      }),
    ).toEqual({ owner: 'support', cause: 'subscription_expired', dueAt: end, recorded: false });
  });

  it('upheld pickup window: seven calendar days in the program zone, never shorter than before', () => {
    const notice = at('2027-07-19T06:30:15.000Z'); // Monday 09:30:15 Beirut
    const window = upheldPickupDeadline({ noticeAt: notice, zone: 'Asia/Beirut', individual: null });
    expect(window).toEqual(at('2027-07-26T06:30:15.000Z'));
    const longer = at('2027-08-30T00:00:00.000Z');
    expect(upheldPickupDeadline({ noticeAt: notice, zone: 'Asia/Beirut', individual: longer })).toEqual(
      longer,
    );
    // Across a DST change the local wall-clock time is kept (Beirut leaves summer time on October 31, 2027).
    const autumn = calendarDaysLater(at('2027-10-28T06:00:00.000Z'), 7, 'Asia/Beirut');
    expect(autumn).toEqual(at('2027-11-04T07:00:00.000Z'));
  });

  it('after a rejection, escalation is open until the later of notice + 7 days and the deadline', () => {
    const notice = at('2027-07-19T06:00:00.000Z');
    const early = at('2027-07-20T00:00:00.000Z');
    const late = at('2027-09-01T00:00:00.000Z');
    expect(
      rejectionEscalationUntil({ noticeAt: notice, zone: 'Asia/Beirut', rewardDeadline: early }),
    ).toEqual(at('2027-07-26T06:00:00.000Z'));
    expect(rejectionEscalationUntil({ noticeAt: notice, zone: 'Asia/Beirut', rewardDeadline: late })).toEqual(
      late,
    );
  });

  it('the support role holds complaint capabilities only (D13)', () => {
    expect(platformCapabilities(['support_agent'])).toEqual([
      'support.complaints.decide',
      'support.complaints.read',
    ]);
    expect(platformCapabilities(['finance_operator'])).not.toContain('support.complaints.read');
  });
});
