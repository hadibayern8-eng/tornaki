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
