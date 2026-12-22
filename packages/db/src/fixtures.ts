/**
 * Synthetic tenants loaded by db/seeds/0001_synthetic_tenants.sql. Every integration run
 * uses two retailers and shops of different brands (docs/testing/test-strategy.md).
 * All names are invented; no real business, person or brand is represented.
 * An integration test checks that this constant and the seed file agree.
 */
export const SYNTHETIC_TENANTS = {
  retailerA: {
    id: '00000000-0000-4000-8000-00000000a001',
    legalName: 'Synthetic Retailer A',
    brands: {
      cedarCup: {
        id: '00000000-0000-4000-8000-00000000b001',
        name: 'Cedar Cup',
        shops: {
          one: { id: '00000000-0000-4000-8000-00000000c001', name: 'Cedar Cup · Shop 1' },
          two: { id: '00000000-0000-4000-8000-00000000c002', name: 'Cedar Cup · Shop 2' },
        },
      },
      oliveCrumb: {
        id: '00000000-0000-4000-8000-00000000b002',
        name: 'Olive Crumb',
        shops: {
          one: { id: '00000000-0000-4000-8000-00000000c003', name: 'Olive Crumb · Shop 1' },
        },
      },
    },
  },
  retailerB: {
    id: '00000000-0000-4000-8000-00000000a002',
    legalName: 'Synthetic Retailer B',
    brands: {
      harborPages: {
        id: '00000000-0000-4000-8000-00000000b003',
        name: 'Harbor Pages',
        shops: {
          one: { id: '00000000-0000-4000-8000-00000000c004', name: 'Harbor Pages · Shop 1' },
        },
      },
    },
  },
} as const;

export const SYNTHETIC_COUNTS = { retailers: 2, brands: 3, shops: 4 } as const;

/**
 * Issuer of the local fake identity provider. ".invalid" is a reserved top-level domain,
 * so this issuer can never collide with a real provider's.
 */
export const FAKE_IDENTITY_ISSUER = 'https://fake-idp.tornaki.invalid';

/**
 * Synthetic phone numbers. Every number the local WhatsApp fake accepts lies in this block:
 * +1 202 555 0100–0199, part of the North American 555-01xx range reserved for fictional use.
 */
export const SYNTHETIC_PHONE_PREFIX = '+120255501';

/** Numbers that make the local WhatsApp fake simulate a provider failure. */
export const SYNTHETIC_PHONE_FAILURES = {
  quotaExhausted: '+12025550190',
  timeoutBeforeSend: '+12025550191',
  rejected: '+12025550192',
  timeoutAfterSend: '+12025550193',
} as const;

const shops = SYNTHETIC_TENANTS.retailerA.brands;

/**
 * Synthetic identities loaded by db/seeds/0002_synthetic_identities.sql. Each persona is a
 * fake provider identity (issuer FAKE_IDENTITY_ISSUER, subject = persona ID). Personas
 * without a userId are registered with the fake provider but have no account yet: signing
 * in creates one, and linking attaches them to an existing account.
 * An integration test checks that this constant and the seed file agree.
 */
export const SYNTHETIC_PERSONAS = {
  'synthetic-owner-a': {
    displayName: 'Synthetic Owner A',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d0001',
    assignments: [{ role: 'owner', retailerId: SYNTHETIC_TENANTS.retailerA.id, shopId: null }],
  },
  'synthetic-manager-a': {
    displayName: 'Synthetic Manager A',
    method: 'apple',
    userId: '00000000-0000-4000-8000-0000000d0002',
    assignments: [
      { role: 'manager', retailerId: SYNTHETIC_TENANTS.retailerA.id, shopId: shops.cedarCup.shops.one.id },
    ],
  },
  'synthetic-cashier-a': {
    displayName: 'Synthetic Cashier A',
    method: 'facebook',
    userId: '00000000-0000-4000-8000-0000000d0003',
    assignments: [
      { role: 'cashier', retailerId: SYNTHETIC_TENANTS.retailerA.id, shopId: shops.cedarCup.shops.one.id },
      { role: 'cashier', retailerId: SYNTHETIC_TENANTS.retailerA.id, shopId: shops.cedarCup.shops.two.id },
    ],
  },
  'synthetic-owner-b': {
    displayName: 'Synthetic Owner B',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d0004',
    assignments: [{ role: 'owner', retailerId: SYNTHETIC_TENANTS.retailerB.id, shopId: null }],
  },
  'synthetic-cashier-b': {
    displayName: 'Synthetic Cashier B',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d0005',
    assignments: [
      {
        role: 'cashier',
        retailerId: SYNTHETIC_TENANTS.retailerB.id,
        shopId: SYNTHETIC_TENANTS.retailerB.brands.harborPages.shops.one.id,
      },
    ],
  },
  // Phase 04 (db/seeds/0004_synthetic_checkout_staff.sql): Harbor Pages Shop 1's manager.
  'synthetic-manager-b': {
    displayName: 'Synthetic Manager B',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d000f',
    assignments: [
      {
        role: 'manager',
        retailerId: SYNTHETIC_TENANTS.retailerB.id,
        shopId: SYNTHETIC_TENANTS.retailerB.brands.harborPages.shops.one.id,
      },
    ],
  },
  'synthetic-customer-1': {
    displayName: 'Synthetic Customer 1',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d0006',
    assignments: [],
  },
  'synthetic-customer-2': {
    displayName: 'Synthetic Customer 2',
    method: 'apple',
    userId: '00000000-0000-4000-8000-0000000d0007',
    assignments: [],
  },
  'synthetic-newcomer-1': {
    displayName: 'Synthetic Newcomer 1',
    method: 'google',
    userId: null,
    assignments: [],
  },
  'synthetic-spare-apple': {
    displayName: 'Synthetic Spare Apple',
    method: 'apple',
    userId: null,
    assignments: [],
  },
  'synthetic-spare-facebook': {
    displayName: 'Synthetic Spare Facebook',
    method: 'facebook',
    userId: null,
    assignments: [],
  },
  // Phase 02: retailer applicants without an account yet (signing in creates one) and the
  // platform staff seeded by db/seeds/0003_synthetic_platform_staff.sql.
  'synthetic-applicant-1': {
    displayName: 'Synthetic Applicant 1',
    method: 'google',
    userId: null,
    assignments: [],
  },
  'synthetic-applicant-2': {
    displayName: 'Synthetic Applicant 2',
    method: 'apple',
    userId: null,
    assignments: [],
  },
  'synthetic-reviewer': {
    displayName: 'Synthetic Reviewer',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d0009',
    assignments: [],
    platformRoles: ['verification_reviewer'],
  },
  'synthetic-reviewer-2': {
    displayName: 'Synthetic Reviewer 2',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d000a',
    assignments: [],
    platformRoles: ['verification_reviewer'],
  },
  'synthetic-moderator': {
    displayName: 'Synthetic Moderator',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d000b',
    assignments: [],
    platformRoles: ['moderator'],
  },
  'synthetic-finance-operator': {
    displayName: 'Synthetic Finance Operator',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d000c',
    assignments: [],
    platformRoles: ['finance_operator'],
  },
  'synthetic-finance-approver': {
    displayName: 'Synthetic Finance Approver',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d000d',
    assignments: [],
    platformRoles: ['finance_approver'],
  },
  'synthetic-platform-admin': {
    displayName: 'Synthetic Platform Admin',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d000e',
    assignments: [],
    platformRoles: ['platform_admin'],
  },
  // Phase 05 (db/seeds/0005_synthetic_phase05_staff.sql): Cedar Cup Shop 2 staff and a support agent.
  'synthetic-cashier-a2': {
    displayName: 'Synthetic Cashier A2',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d0010',
    assignments: [
      {
        role: 'cashier',
        retailerId: SYNTHETIC_TENANTS.retailerA.id,
        shopId: SYNTHETIC_TENANTS.retailerA.brands.cedarCup.shops.two.id,
      },
    ],
  },
  'synthetic-manager-a2': {
    displayName: 'Synthetic Manager A2',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d0011',
    assignments: [
      {
        role: 'manager',
        retailerId: SYNTHETIC_TENANTS.retailerA.id,
        shopId: SYNTHETIC_TENANTS.retailerA.brands.cedarCup.shops.two.id,
      },
    ],
  },
  'synthetic-support': {
    displayName: 'Synthetic Support Agent',
    method: 'google',
    userId: '00000000-0000-4000-8000-0000000d0012',
    assignments: [],
    platformRoles: ['support_agent'],
  },
} as const satisfies Record<
  string,
  {
    displayName: string;
    method: 'google' | 'apple' | 'facebook';
    userId: string | null;
    assignments: readonly {
      role: 'owner' | 'manager' | 'cashier';
      retailerId: string;
      shopId: string | null;
    }[];
    platformRoles?: readonly (
      | 'platform_admin'
      | 'verification_reviewer'
      | 'moderator'
      | 'finance_operator'
      | 'finance_approver'
      | 'support_agent'
    )[];
  }
>;

export type SyntheticPersonaId = keyof typeof SYNTHETIC_PERSONAS;

/** Seeded verified phones and the seeded phone-only account. */
export const SYNTHETIC_PHONES = {
  /** Verified on Synthetic Customer 2's account (signed up with Apple). */
  customer2: { userId: SYNTHETIC_PERSONAS['synthetic-customer-2'].userId, e164: '+12025550102' },
  /** A phone-only account: its only sign-in identity is this number. */
  phoneCustomer: {
    userId: '00000000-0000-4000-8000-0000000d0008',
    displayName: 'Synthetic Phone Customer',
    e164: '+12025550101',
  },
} as const;
