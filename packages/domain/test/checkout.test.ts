import { describe, expect, it } from 'vitest';
import {
  CHECKOUT_LIMITS,
  SALE_STATUSES,
  canSaleTransition,
  commandOutcome,
  firstScanDeadline,
  isOpen,
  matchTill,
  normalizeReceiptReference,
  normalizeTillId,
  offerRefusal,
  onlineResolution,
  outageSubmissionDeadline,
  parkDeadline,
  pendingClaimDeadline,
  postExpiryCollectionDeadline,
  receiptRequired,
  releasesCashier,
  type OfferFacts,
  type SaleStatus,
} from '../src/index.js';

/** Phase 04 checkout domain rules (docs/decisions/0017). */
describe('sale state machine', () => {
  it('allows exactly the documented transitions and freezes final states', () => {
    const allowed: Record<SaleStatus, SaleStatus[]> = {
      issued: ['issued', 'editing', 'qr_expired', 'scanned', 'voided'],
      editing: ['editing', 'issued', 'voided'],
      qr_expired: ['qr_expired', 'issued', 'editing', 'voided'],
      scanned: ['scanned', 'parked', 'approved', 'claimed', 'expired', 'voided'],
      parked: ['parked', 'scanned', 'approved', 'expired', 'voided'],
      approved: ['approved', 'settled', 'voided'],
      claimed: [],
      settled: [],
      voided: [],
      expired: [],
    };
    for (const from of SALE_STATUSES) {
      for (const to of SALE_STATUSES) {
        expect(canSaleTransition(from, to), `${from} -> ${to}`).toBe(allowed[from].includes(to));
      }
    }
  });

  it('decides each cashier command from the committed state', () => {
    const facts = (status: SaleStatus, offerStatus = 'none' as const, posCanPark = false) => ({
      status,
      offerStatus,
      posCanPark,
      reconciledByOutage: false,
    });
    expect(commandOutcome(facts('issued'), 'edit')).toEqual({ ok: true, next: 'editing' });
    expect(commandOutcome(facts('scanned'), 'edit')).toEqual({ ok: false, reason: 'sale_state_conflict' });
    expect(commandOutcome(facts('editing'), 'issue_qr')).toEqual({ ok: true, next: 'issued' });
    expect(commandOutcome(facts('qr_expired'), 'issue_qr')).toEqual({ ok: true, next: 'issued' });
    expect(commandOutcome(facts('scanned'), 'park')).toEqual({ ok: false, reason: 'not_promotional' });
    expect(
      commandOutcome(
        { status: 'scanned', offerStatus: 'open', posCanPark: false, reconciledByOutage: false },
        'park',
      ),
    ).toEqual({
      ok: false,
      reason: 'parking_unavailable',
    });
    expect(
      commandOutcome(
        { status: 'scanned', offerStatus: 'open', posCanPark: true, reconciledByOutage: false },
        'park',
      ),
    ).toEqual({
      ok: true,
      next: 'parked',
    });
    expect(
      commandOutcome(
        { status: 'parked', offerStatus: 'open', posCanPark: true, reconciledByOutage: false },
        'finish_without_offer',
      ),
    ).toEqual({
      ok: true,
      next: 'scanned',
    });
    expect(
      commandOutcome(
        { status: 'approved', offerStatus: 'approved', posCanPark: true, reconciledByOutage: false },
        'finish_without_offer',
      ),
    ).toEqual({
      ok: false,
      reason: 'offer_not_open',
    });
    expect(
      commandOutcome(
        { status: 'approved', offerStatus: 'approved', posCanPark: false, reconciledByOutage: false },
        'confirm_paid',
      ),
    ).toEqual({
      ok: true,
      next: 'settled',
    });
    expect(commandOutcome(facts('scanned'), 'confirm_paid')).toEqual({
      ok: false,
      reason: 'sale_state_conflict',
    });
    for (const final of ['claimed', 'settled', 'voided', 'expired'] as const) {
      expect(commandOutcome(facts(final), 'void')).toEqual({ ok: false, reason: 'sale_final' });
    }
  });

  it('closes a purchase credited through an outage claim to every command, and releases the cashier', () => {
    const commands = [
      'edit',
      'issue_qr',
      'park',
      'resume',
      'confirm_paid',
      'void',
      'finish_without_offer',
    ] as const;
    for (const status of ['issued', 'editing', 'qr_expired', 'scanned', 'parked'] as const) {
      const facts = { status, offerStatus: 'open' as const, posCanPark: true, reconciledByOutage: true };
      for (const command of commands)
        expect(commandOutcome(facts, command)).toEqual({ ok: false, reason: 'sale_reconciled_by_outage' });
      expect(releasesCashier(facts)).toBe(true);
    }
  });

  it('releases the cashier after an ordinary first scan, but a promotional sale only once parked or final', () => {
    expect(releasesCashier({ status: 'issued', offerStatus: 'none', reconciledByOutage: false })).toBe(false);
    expect(releasesCashier({ status: 'scanned', offerStatus: 'none', reconciledByOutage: false })).toBe(true);
    expect(
      releasesCashier({ status: 'scanned', offerStatus: 'closed_without_offer', reconciledByOutage: false }),
    ).toBe(true);
    expect(releasesCashier({ status: 'scanned', offerStatus: 'open', reconciledByOutage: false })).toBe(
      false,
    );
    expect(releasesCashier({ status: 'parked', offerStatus: 'open', reconciledByOutage: false })).toBe(true);
    expect(releasesCashier({ status: 'approved', offerStatus: 'approved', reconciledByOutage: false })).toBe(
      false,
    );
    expect(releasesCashier({ status: 'settled', offerStatus: 'settled', reconciledByOutage: false })).toBe(
      true,
    );
  });
});

describe('deadlines (half-open windows)', () => {
  const at = new Date('2027-06-01T10:00:00.000Z');

  it('gives a QR exactly five minutes', () => {
    const deadline = firstScanDeadline(at);
    expect(deadline.toISOString()).toBe('2027-06-01T10:05:00.000Z');
    expect(isOpen(deadline, new Date(deadline.getTime() - 1))).toBe(true);
    expect(isOpen(deadline, deadline)).toBe(false);
  });

  it('ends a pending claim at the earlier of 24 hours and the latest program end', () => {
    expect(pendingClaimDeadline(at, []).toISOString()).toBe('2027-06-02T10:00:00.000Z');
    expect(pendingClaimDeadline(at, [new Date('2027-06-01T19:00:00Z')]).toISOString()).toBe(
      '2027-06-01T19:00:00.000Z',
    );
    expect(
      pendingClaimDeadline(at, [
        new Date('2027-06-01T19:00:00Z'),
        new Date('2027-07-01T00:00:00Z'),
      ]).toISOString(),
    ).toBe('2027-06-02T10:00:00.000Z');
  });

  it('parks for ten minutes or until the offer ends, and measures the outage window from restoration', () => {
    expect(parkDeadline(at, null).toISOString()).toBe('2027-06-01T10:10:00.000Z');
    expect(parkDeadline(at, new Date('2027-06-01T10:03:00Z')).toISOString()).toBe('2027-06-01T10:03:00.000Z');
    expect(outageSubmissionDeadline(at).toISOString()).toBe('2027-06-03T10:00:00.000Z');
    expect(CHECKOUT_LIMITS.longPollMs).toBe(25_000);
  });

  it('gives a post-expiry reward the same local time seven calendar days later, across a DST change', () => {
    // Beirut moves to summer time on the last Sunday of March 2027 (March 28).
    const notified = new Date('2027-03-25T08:30:15.250Z'); // 10:30:15 local (UTC+2)
    const until = postExpiryCollectionDeadline(notified, 'Asia/Beirut');
    expect(until.toISOString()).toBe('2027-04-01T07:30:15.250Z'); // 10:30:15 local (UTC+3)
  });
});

describe('receipt identifiers and requirements (D3, D5)', () => {
  it('keeps identifiers exact and refuses what cannot be normalized without loss', () => {
    expect(normalizeReceiptReference(' 00042 ')).toEqual({ ok: true, value: '00042' });
    expect(normalizeReceiptReference('٠٠٤٢-b/٧')).toEqual({ ok: true, value: '0042-B/7' });
    expect(normalizeReceiptReference('٠٠٤٢-b/7')).toEqual({ ok: false, problem: 'malformed' });
    expect(normalizeReceiptReference('۰۰42')).toEqual({ ok: false, problem: 'malformed' });
    expect(normalizeReceiptReference('12 34')).toEqual({ ok: false, problem: 'malformed' });
    expect(normalizeReceiptReference('#12')).toEqual({ ok: false, problem: 'malformed' });
    expect(normalizeReceiptReference('')).toEqual({ ok: false, problem: 'empty' });
    expect(normalizeReceiptReference('9'.repeat(65))).toEqual({ ok: false, problem: 'too_long' });
    expect(normalizeTillId('07')).toEqual({ ok: true, value: '07' });
  });

  it('requires a receipt for capped offers, LBP offers and offers of US$25 or more; never for ordinary purchases', () => {
    expect(receiptRequired(null)).toBe(false);
    expect(receiptRequired({ kind: 'capped', valueMinor: 1, currency: 'USD' })).toBe(true);
    expect(receiptRequired({ kind: 'customer_specific', valueMinor: 2499, currency: 'USD' })).toBe(false);
    expect(receiptRequired({ kind: 'customer_specific', valueMinor: 2500, currency: 'USD' })).toBe(true);
    expect(receiptRequired({ kind: 'customer_specific', valueMinor: 1, currency: 'LBP' })).toBe(true);
  });
});

describe('offer eligibility', () => {
  const base: OfferFacts = {
    now: new Date('2027-06-01T10:00:00Z'),
    offer: {
      kind: 'capped',
      startsAt: new Date('2027-06-01T00:00:00Z'),
      endsAt: new Date('2027-06-02T00:00:00Z'),
      oncePerNumber: true,
      cashierLimit: 2,
    },
    allocatedAtShop: true,
    campaignBenefitsActive: true,
    verifiedPhoneId: 'phone',
    isRetailerStaff: false,
    isRecipient: false,
    numberAlreadyRedeemed: false,
    cashierRedemptions: 0,
  };

  it('checks identity before anything that could touch stock, in a fixed order', () => {
    expect(offerRefusal(base)).toBeNull();
    expect(offerRefusal({ ...base, now: base.offer.endsAt })).toBe('offer_not_active');
    expect(offerRefusal({ ...base, allocatedAtShop: false })).toBe('offer_not_at_shop');
    expect(offerRefusal({ ...base, campaignBenefitsActive: false })).toBe('campaign_benefits_inactive');
    expect(offerRefusal({ ...base, verifiedPhoneId: null, isRetailerStaff: true })).toBe(
      'phone_verification_required',
    );
    expect(offerRefusal({ ...base, isRetailerStaff: true })).toBe('staff_excluded');
    expect(offerRefusal({ ...base, offer: { ...base.offer, kind: 'customer_specific' } })).toBe(
      'not_a_recipient',
    );
    expect(offerRefusal({ ...base, numberAlreadyRedeemed: true })).toBe('already_redeemed');
    expect(
      offerRefusal({ ...base, offer: { ...base.offer, oncePerNumber: false }, numberAlreadyRedeemed: true }),
    ).toBeNull();
    expect(offerRefusal({ ...base, cashierRedemptions: 2 })).toBe('cashier_limit_reached');
  });
});

describe('matching a receipt with an online purchase (docs/decisions/0018)', () => {
  it('different tills are different receipts; a missing till is never assumed to be another one', () => {
    expect(matchTill('1', '1')).toBe('same');
    expect(matchTill(null, null)).toBe('same');
    expect(matchTill('1', null)).toBe('ambiguous');
    expect(matchTill(null, '1')).toBe('ambiguous');
    expect(matchTill('1', '2')).toBe('different');
    // Identifiers, not numbers.
    expect(matchTill('1', '01')).toBe('different');
  });

  it('every sale status has one meaning for a later credit of its receipt', () => {
    const by = (resolution: string) =>
      SALE_STATUSES.filter((status) => onlineResolution(status) === resolution);
    expect(by('unresolved')).toEqual(['issued', 'scanned', 'parked', 'approved']);
    expect(by('unscanned')).toEqual(['editing', 'qr_expired']);
    expect(by('credited')).toEqual(['claimed', 'settled']);
    expect([by('voided'), by('expired')]).toEqual([['voided'], ['expired']]);
  });
});
