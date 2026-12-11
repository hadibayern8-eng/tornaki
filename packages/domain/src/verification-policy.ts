/**
 * Country-specific business-verification policies (business flow revision R2, owner decision
 * 4). Lebanon is the initial launch market. Requirement names are provisional classifications:
 * the exact accepted Lebanese document names and their legal validity remain subject to local
 * legal validation before paid launch, so `legalStatus` stays 'pending_legal_validation' and
 * no surface may present them as legally verified.
 */

export type VerificationSubject = 'business' | 'brand' | 'shop';

/** always: needed before submission. conditional: needed when `when` applies, or on reviewer request. */
export interface EvidenceRequirement {
  code: string;
  subject: VerificationSubject;
  need: 'always' | 'conditional';
  when?: 'third_party_brand' | 'tax_registered' | 'reviewer_request';
  /** Identity documents get the stricter handling of the privacy and legal review. */
  sensitive: boolean;
}

export interface VerificationPolicy {
  id: string;
  country: string;
  version: number;
  legalStatus: 'pending_legal_validation' | 'legally_validated';
  requirements: readonly EvidenceRequirement[];
  /** Structured shop fields required before a shop case can be submitted. */
  shopFields: readonly ('address' | 'map_pin' | 'floor_unit')[];
}

export const LB_POLICY_V1: VerificationPolicy = {
  id: 'LB-v1',
  country: 'LB',
  version: 1,
  legalStatus: 'pending_legal_validation',
  requirements: [
    { code: 'commercial_registration', subject: 'business', need: 'always', sensitive: false },
    { code: 'authority_to_represent', subject: 'business', need: 'always', sensitive: false },
    { code: 'representative_id', subject: 'business', need: 'always', sensitive: true },
    {
      code: 'tax_registration',
      subject: 'business',
      need: 'conditional',
      when: 'tax_registered',
      sensitive: false,
    },
    {
      code: 'brand_authorization',
      subject: 'brand',
      need: 'conditional',
      when: 'third_party_brand',
      sensitive: false,
    },
    { code: 'shop_link_document', subject: 'shop', need: 'always', sensitive: false },
    {
      code: 'storefront_photo',
      subject: 'shop',
      need: 'conditional',
      when: 'reviewer_request',
      sensitive: false,
    },
    {
      code: 'mall_confirmation',
      subject: 'shop',
      need: 'conditional',
      when: 'reviewer_request',
      sensitive: false,
    },
  ],
  // The map pin and the floor or unit "where applicable" (business flow): the address and pin are
  // required, the floor or unit is optional.
  shopFields: ['address', 'map_pin'],
};

const POLICIES: ReadonlyMap<string, VerificationPolicy> = new Map([[LB_POLICY_V1.id, LB_POLICY_V1]]);

export function verificationPolicy(id: string): VerificationPolicy | null {
  return POLICIES.get(id) ?? null;
}

export function requirementsFor(
  policy: VerificationPolicy,
  subject: VerificationSubject,
): EvidenceRequirement[] {
  return policy.requirements.filter((requirement) => requirement.subject === subject);
}

/** Requirement codes that must have clean evidence before submission. */
export function requiredCodes(
  policy: VerificationPolicy,
  subject: VerificationSubject,
  facts: { thirdPartyBrand?: boolean; taxRegistered?: boolean },
): string[] {
  return requirementsFor(policy, subject)
    .filter(
      (requirement) =>
        requirement.need === 'always' ||
        (requirement.when === 'third_party_brand' && facts.thirdPartyBrand === true) ||
        (requirement.when === 'tax_registered' && facts.taxRegistered === true),
    )
    .map((requirement) => requirement.code);
}

export function isRequirementCode(
  policy: VerificationPolicy,
  subject: VerificationSubject,
  code: string,
): boolean {
  return requirementsFor(policy, subject).some((requirement) => requirement.code === code);
}
