/**
 * Eligibility of a capped or customer-specific offer for one approval attempt (business flow:
 * Customer signup and checkout step 4, Answers to the 17 review questions 2 and 3; checkout rule
 * 3). Pure: the API loads these facts from rows it has locked and decides with this. Stock is
 * decided by the guarded decrements themselves, not here.
 */
export type OfferRefusal =
  | 'offer_not_active'
  | 'offer_not_at_shop'
  | 'campaign_benefits_inactive'
  | 'phone_verification_required'
  | 'staff_excluded'
  | 'not_a_recipient'
  | 'already_redeemed'
  | 'cashier_limit_reached'
  | 'out_of_stock';

export interface OfferFacts {
  now: Date;
  offer: {
    kind: 'capped' | 'customer_specific';
    startsAt: Date;
    endsAt: Date;
    oncePerNumber: boolean;
    cashierLimit: number | null;
  };
  /** The shop has a branch allocation for this offer. */
  allocatedAtShop: boolean;
  /** Effective campaign benefits and shop coverage now. */
  campaignBenefitsActive: boolean;
  /** The customer's active verified WhatsApp number, if any. */
  verifiedPhoneId: string | null;
  /** The customer holds any active staff role at the offer's retailer. */
  isRetailerStaff: boolean;
  /** For customer-specific offers: the customer is a named recipient. */
  isRecipient: boolean;
  /** This verified number already has an approved or settled redemption of this offer. */
  numberAlreadyRedeemed: boolean;
  /** Approved or settled redemptions the issuing cashier already holds under this offer. */
  cashierRedemptions: number;
}

/** The first reason the attempt is refused, in a fixed order; null when eligible. */
export function offerRefusal(facts: OfferFacts): OfferRefusal | null {
  const { offer, now } = facts;
  if (now.getTime() < offer.startsAt.getTime() || now.getTime() >= offer.endsAt.getTime())
    return 'offer_not_active';
  if (!facts.allocatedAtShop) return 'offer_not_at_shop';
  if (!facts.campaignBenefitsActive) return 'campaign_benefits_inactive';
  // An anonymous or unverified shopper never reaches stock: identity first.
  if (!facts.verifiedPhoneId) return 'phone_verification_required';
  if (facts.isRetailerStaff) return 'staff_excluded';
  if (offer.kind === 'customer_specific' && !facts.isRecipient) return 'not_a_recipient';
  if (offer.oncePerNumber && facts.numberAlreadyRedeemed) return 'already_redeemed';
  if (offer.cashierLimit !== null && facts.cashierRedemptions >= offer.cashierLimit)
    return 'cashier_limit_reached';
  return null;
}
