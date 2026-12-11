import { describe, expect, it } from 'vitest';
import {
  RETAILER_CAPABILITIES,
  retailerGrants,
  shopGrants,
  type ShopCapability,
} from '../src/permissions.js';

const capabilities = (grants: { capability: string }[]) => grants.map((grant) => grant.capability).sort();

describe('cashier capabilities (business flow revision R1)', () => {
  const cashier = capabilities(shopGrants({ shopRole: 'cashier', isOwner: false }));

  it('are exactly the approved checkout actions plus starting a shift', () => {
    expect(cashier).toEqual(
      [
        'qr.collection.issue',
        'qr.purchase.issue',
        'reward.verify_code',
        'sale.confirm_payment',
        'sale.void_own_unsettled',
        'shift.start',
      ].sort(),
    );
  });

  it('exclude every managerial, financial and campaign capability, including revocation', () => {
    const forbidden: ShopCapability[] = [
      'sale.void_any_unsettled',
      'cashier.invite',
      'cashier.revoke',
      'manager.invite',
      'program.draft',
      'sale.return',
      'sale.correct',
      'outage_claim.review',
      'dispute.respond',
      'shop.assignments.read',
    ];
    for (const capability of forbidden) expect(cashier).not.toContain(capability);
    expect(retailerGrants(false)).toEqual([]);
  });
});

describe('manager and owner capabilities', () => {
  it('give a same-shop manager the cashier actions plus manager duties, without MFA', () => {
    const grants = shopGrants({ shopRole: 'manager', isOwner: false });
    expect(capabilities(grants)).toEqual(
      expect.arrayContaining(['sale.void_any_unsettled', 'sale.return', 'cashier.invite', 'shift.start']),
    );
    expect(grants.every((grant) => !grant.viaOwner)).toBe(true);
  });

  it('give the owner no checkout duty at a shop, and mark owner grants as MFA-bound', () => {
    const grants = shopGrants({ shopRole: null, isOwner: true });
    expect(capabilities(grants)).toEqual(
      ['cashier.invite', 'cashier.revoke', 'manager.invite', 'program.draft', 'shop.assignments.read'].sort(),
    );
    expect(grants.every((grant) => grant.viaOwner && grant.requiresMfa)).toBe(true);
    expect(capabilities(retailerGrants(true))).toEqual([...RETAILER_CAPABILITIES].sort());
  });

  it('let only the read-only overview skip MFA among owner retailer grants (owner decision 7 leaves owner MFA unchanged)', () => {
    const withoutMfa = retailerGrants(true).filter((grant) => !grant.requiresMfa);
    expect(withoutMfa.map((grant) => grant.capability)).toEqual(['retailer.overview.read']);
  });

  it('let a same-shop manager revoke cashiers but not invite managers (revision R4)', () => {
    const manager = capabilities(shopGrants({ shopRole: 'manager', isOwner: false }));
    expect(manager).toContain('cashier.revoke');
    expect(manager).not.toContain('manager.invite');
  });

  it('prefer the shop role grant (no MFA) when an owner also holds a shop role', () => {
    const grants = shopGrants({ shopRole: 'manager', isOwner: true });
    expect(grants.find((grant) => grant.capability === 'shop.assignments.read')?.viaOwner).toBe(false);
  });

  it('grant nothing without an active role', () => {
    expect(shopGrants({ shopRole: null, isOwner: false })).toEqual([]);
  });
});
