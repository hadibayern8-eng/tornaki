import { describe, expect, it } from 'vitest';
import {
  LB_POLICY_V1,
  PLATFORM_ROLES,
  platformCapabilities,
  requiredCodes,
  verificationPolicy,
} from '../src/index.js';

describe('Lebanese verification policy (revision R2)', () => {
  it('stays pending local legal validation', () => {
    expect(LB_POLICY_V1.legalStatus).toBe('pending_legal_validation');
    expect(verificationPolicy('LB-v1')).toBe(LB_POLICY_V1);
    expect(verificationPolicy('constructor')).toBeNull();
  });

  it('requires the company documents once, the tax certificate where applicable, and a link document per shop', () => {
    expect(requiredCodes(LB_POLICY_V1, 'business', { taxRegistered: false })).toEqual([
      'commercial_registration',
      'authority_to_represent',
      'representative_id',
    ]);
    expect(requiredCodes(LB_POLICY_V1, 'business', { taxRegistered: true })).toContain('tax_registration');
    expect(requiredCodes(LB_POLICY_V1, 'brand', { thirdPartyBrand: false })).toEqual([]);
    expect(requiredCodes(LB_POLICY_V1, 'brand', { thirdPartyBrand: true })).toEqual(['brand_authorization']);
    // A shop never asks again for company-level documents.
    expect(requiredCodes(LB_POLICY_V1, 'shop', {})).toEqual(['shop_link_document']);
    expect(LB_POLICY_V1.requirements.find((r) => r.code === 'representative_id')?.sensitive).toBe(true);
  });
});

describe('platform staff capabilities', () => {
  it('separate document review, moderation and finance, and split finance proposals from approvals', () => {
    expect(platformCapabilities(['verification_reviewer'])).toContain('verification.evidence.read');
    expect(platformCapabilities(['moderator'])).not.toContain('verification.evidence.read');
    expect(platformCapabilities(['finance_operator'])).not.toContain('finance.resolution.approve');
    expect(platformCapabilities(['finance_approver'])).not.toContain('finance.resolution.propose');
    // Decision 59, D14: flag administration is its own pair of capabilities, held by administrators only.
    expect(platformCapabilities(['platform_admin'])).toEqual([
      'platform.flags.manage',
      'platform.flags.read',
      'platform.staff.manage',
    ]);
    for (const role of PLATFORM_ROLES.filter((candidate) => candidate !== 'platform_admin'))
      expect(platformCapabilities([role]).filter((capability) => capability.startsWith('platform.'))).toEqual(
        [],
      );
    expect(platformCapabilities([])).toEqual([]);
    for (const role of PLATFORM_ROLES) expect(platformCapabilities([role]).length).toBeGreaterThan(0);
  });
});
