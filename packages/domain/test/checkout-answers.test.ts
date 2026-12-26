import { describe, expect, it } from 'vitest';
import {
  readCommandAnswer,
  readCreatedSale,
  readOffers,
  readSale,
  readSaleList,
  type SaleCommandName,
} from '../src/checkout/answers.js';
import { SALE_STATUSES } from '../src/checkout/state.js';

/**
 * Owner decision 65B, MDA-059: what the cashier's app accepts as the answer of a checkout request. The
 * valid answers here have the fields and forms of `cashierViews` and the sale commands in the API;
 * apps/mobile/test/response-integrity.int.test.ts holds the readers against the API itself.
 */
const SALE = '0b8f5490-0000-4000-8000-000000000001';
const OTHER = '0b8f5490-0000-4000-8000-000000000002';
const SHOP = '0b8f5490-0000-4000-8000-000000000003';
const PROGRAM = '0b8f5490-0000-4000-8000-000000000004';
const NOW = '2027-06-20T10:00:00.000Z';
const token = `tq_${'A'.repeat(43)}`;
const qr = { token, claimUrl: `https://tornaki.test/c/#t=${token}`, deadline: NOW };
const offer = {
  id: OTHER,
  title: 'Five off',
  kind: 'fixed_amount',
  valueMinor: 500,
  currency: 'USD',
  earnsLoyalty: true,
  endsAt: NOW,
};
const sale = (patch: Record<string, unknown> = {}) => ({
  id: SALE,
  reference: 'ABCD2345',
  shopId: SHOP,
  status: 'issued',
  version: 1,
  purchasedAt: NOW,
  offerStatus: 'none',
  offerRefusal: null,
  offer: null,
  posCanPark: false,
  parkExpiresAt: null,
  qrDeadline: NOW,
  pendingClaimExpiresAt: null,
  receiptRequired: false,
  receiptReference: null,
  tillId: null,
  inputs: { programs: [{ programId: PROGRAM, itemCount: 2 }] },
  selection: {
    automatic: true,
    options: [
      { kind: 'automatic', programs: [{ programId: PROGRAM, name: 'Coffee', version: 1, quantity: 2 }] },
    ],
    excluded: [],
  },
  credits: [],
  voidReason: null,
  reconciledByOutage: false,
  releasesCashier: false,
  serverTime: NOW,
  ...patch,
});
const UNREADABLE = [
  undefined,
  null,
  {},
  [],
  '',
  'ok',
  0,
  true,
  [{ sale: sale() }],
  { sale: null },
  { sale: [] },
];

describe('a sale', () => {
  it.each(SALE_STATUSES)('%s is one, with every optional part absent, null or filled', (status) => {
    expect(readSale({ sale: sale({ status }) }, { saleId: SALE, shopId: SHOP, since: 1 })).toMatchObject({
      status,
    });
    const bare = sale({ status, selection: undefined, reconciledByOutage: undefined });
    expect(readSale({ sale: bare })).not.toBeNull();
    const full = sale({
      status,
      offer,
      offerStatus: 'open',
      offerRefusal: 'offer_out_of_stock',
      parkExpiresAt: NOW,
      pendingClaimExpiresAt: NOW,
      qrDeadline: null,
      receiptReference: 'R-1',
      tillId: 'T-1',
      voidReason: 'payment_failed',
      credits: [{ programId: PROGRAM, name: 'Coffee', quantity: 0, status: 'provisional' }],
      inputs: { currency: 'LBP', transactionSpendMinor: 5, programs: [] },
      somethingNewer: { the: 'app ignores' },
    });
    expect(readSale({ sale: full })).not.toBeNull();
  });

  it('is the one asked about, at this shop, and never older than what is known', () => {
    expect(readSale({ sale: sale() }, { saleId: OTHER })).toBeNull();
    expect(readSale({ sale: sale() }, { shopId: OTHER })).toBeNull();
    expect(readSale({ sale: sale({ version: 3 }) }, { since: 4 })).toBeNull();
    expect(readSale({ sale: sale({ version: 4 }) }, { since: 4 })).not.toBeNull();
  });

  it.each([
    ['id', [undefined, null, '', 'sale', 1]],
    ['shopId', [undefined, null, '']],
    ['reference', [undefined, null, '']],
    ['status', [undefined, null, 'paid', 1]],
    ['version', [undefined, null, '1', 0, -1, 1.5, Number.NaN]],
    ['purchasedAt', [undefined, null, 'soon', '2027-06-20']],
    ['serverTime', [undefined, null, 'soon', 0]],
    ['offerStatus', [undefined, null, 'maybe']],
    ['offerRefusal', [undefined, 1]],
    ['offer', [undefined, {}, { ...offer, valueMinor: '500' }, { ...offer, currency: 'EUR' }]],
    ['posCanPark', [undefined, null, 'true']],
    ['parkExpiresAt', [undefined, 'soon']],
    ['qrDeadline', [undefined, 'soon']],
    ['pendingClaimExpiresAt', [undefined, 'soon']],
    ['receiptRequired', [undefined, null]],
    ['receiptReference', [undefined, 1]],
    ['tillId', [undefined, 1]],
    [
      'inputs',
      [undefined, null, {}, { programs: 'x' }, { programs: [null] }, { programs: [{ itemCount: 1 }] }],
    ],
    ['selection', [null, {}, { options: [null] }, { options: [{ kind: 'automatic' }] }]],
    ['credits', [undefined, null, [null], [{ programId: PROGRAM, name: 'Coffee', quantity: 1 }]]],
    ['voidReason', [undefined, 1]],
    ['reconciledByOutage', [null, 'no']],
    ['releasesCashier', [undefined, null, 1]],
  ] as [string, unknown[]][])('is not one with a wrong %s', (field, values) => {
    for (const value of values)
      expect(readSale({ sale: sale({ [field]: value }) }), JSON.stringify(value)).toBeNull();
  });

  it('is never read from an unreadable body', () => {
    for (const body of UNREADABLE) {
      expect(readSale(body)).toBeNull();
      expect(readCreatedSale(body, SHOP)).toBeNull();
      expect(readCommandAnswer(body, { command: 'void', saleId: SALE, version: 1 })).toBeNull();
      expect(readSaleList(body, SHOP)).toBeNull();
      expect(readOffers(body)).toBeNull();
    }
  });
});

describe('a new purchase', () => {
  const created = (patch: Record<string, unknown> = {}) => ({ sale: sale(), qr, replayed: false, ...patch });

  it('comes with its QR, or is a replay that says it cannot repeat it', () => {
    expect(readCreatedSale(created(), SHOP)).toMatchObject({ sale: { id: SALE }, qr });
    expect(readCreatedSale(created({ qr: null, replayed: true }), SHOP)).toMatchObject({ qr: null });
    // A replay shows the purchase as it is now, whatever happened to it since.
    const later = created({ sale: sale({ status: 'claimed', version: 3 }), qr: null, replayed: true });
    expect(readCreatedSale(later, SHOP)).toMatchObject({ sale: { status: 'claimed' }, qr: null });
  });

  it.each([
    ['no QR and no replay', { qr: null }],
    ['the QR field missing', { qr: undefined }],
    ['a replay with the QR field missing', { qr: undefined, replayed: true }],
    ['a replay that repeats a QR', { replayed: true }],
    ['no word on being a replay', { replayed: undefined }],
    ['an empty QR', { qr: {} }],
    ['a token of another form', { qr: { ...qr, token: 'tq_x' } }],
    ['the link of another token', { qr: { ...qr, claimUrl: 'https://tornaki.test/c/#t=tq_x' } }],
    ['no deadline', { qr: { ...qr, deadline: null } }],
    ['a first answer that is not waiting for its scan', { sale: sale({ status: 'claimed' }) }],
    ['another shop', { sale: sale({ shopId: OTHER }) }],
  ])('is not one with %s', (_, patch) => {
    expect(readCreatedSale(created(patch), SHOP)).toBeNull();
  });
});

describe('a sale command', () => {
  const read = (
    command: SaleCommandName,
    patch: Record<string, unknown>,
    more: Record<string, unknown> = {},
  ) =>
    readCommandAnswer(
      { sale: sale({ version: 5, ...patch }), replayed: false, ...more },
      { command, saleId: SALE, version: 4 },
    );
  const closed = { offerStatus: 'closed_without_offer' };

  it.each([
    ['edit', { status: 'editing' }],
    ['park', { status: 'parked', offerStatus: 'open' }],
    ['park', { status: 'expired', offerStatus: 'open' }],
    ['resume', { status: 'scanned', offerStatus: 'open' }],
    ['finish-without-offer', { status: 'scanned', ...closed }],
    ['finish-without-offer', { status: 'issued', ...closed }],
    ['confirm-paid', { status: 'settled', offerStatus: 'settled' }],
    ['void', { status: 'voided', offerStatus: 'released' }],
  ] as [SaleCommandName, Record<string, unknown>][])('%s: accepts what it writes: %o', (command, patch) => {
    expect(read(command, patch)).toMatchObject({ sale: patch, qr: null });
    expect(read(command, { ...patch, version: 4 }), 'the version before it').toBeNull();
    expect(read(command, { ...patch, id: OTHER }), 'another sale').toBeNull();
    expect(read(command, { ...patch, status: 'claimed' }), 'a state it never writes').toBeNull();
  });

  it('a replay may find the sale moved on, but never past a payment or a void', () => {
    expect(read('edit', { status: 'voided', version: 6 }, { replayed: true })).not.toBeNull();
    expect(read('park', { status: 'approved', version: 7 }, { replayed: true })).not.toBeNull();
    expect(read('confirm-paid', { status: 'approved', version: 9 }, { replayed: true })).toBeNull();
    expect(read('void', { status: 'issued', version: 9 }, { replayed: true })).toBeNull();
  });

  it('a new QR follows the rules of a new purchase', () => {
    expect(read('qr', {}, { qr })).toMatchObject({ qr });
    expect(read('qr', {}, { qr: null, replayed: true })).toMatchObject({ qr: null });
    expect(read('qr', { status: 'qr_expired' }, { qr: null, replayed: true })).not.toBeNull();
    expect(read('qr', {}, { qr: null })).toBeNull();
    expect(read('qr', {})).toBeNull();
    expect(read('qr', { status: 'editing' }, { qr })).toBeNull();
  });
});

describe('the lists', () => {
  it('a page of sales is used whole or not at all', () => {
    expect(readSaleList({ sales: [], nextCursor: null }, SHOP)).toEqual({ sales: [], nextCursor: null });
    expect(readSaleList({ sales: [sale()], nextCursor: SALE }, SHOP)).toMatchObject({ nextCursor: SALE });
    expect(readSaleList({ sales: [sale(), {}], nextCursor: null }, SHOP)).toBeNull();
    expect(readSaleList({ sales: [sale({ shopId: OTHER })], nextCursor: null }, SHOP)).toBeNull();
    expect(readSaleList({ sales: [] }, SHOP)).toBeNull();
    expect(readSaleList({ sales: null, nextCursor: null }, SHOP)).toBeNull();
  });

  it('offers have a value and what is left', () => {
    expect(readOffers({ offers: [] })).toEqual([]);
    expect(readOffers({ offers: [{ ...offer, remainingAtShop: 0 }] })).toHaveLength(1);
    expect(readOffers({ offers: [offer] })).toBeNull();
    expect(readOffers({ offers: [{ ...offer, remainingAtShop: 1, valueMinor: null }] })).toBeNull();
  });
});
