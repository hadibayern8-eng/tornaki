import { describe, expect, it } from 'vitest';
import {
  readCommandAnswer,
  readCreatedSale,
  readOffers,
  readSale,
  readSaleList,
  type SaleCommandName,
  type SaleView,
} from '../src/checkout/answers.js';
import { SALE_STATUSES, type OfferOutcome, type SaleStatus } from '../src/checkout/state.js';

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
/** Where each status is reached with an offer, or without one, and whether it then lets the cashier go. */
const REAL: Record<SaleStatus, Partial<Record<OfferOutcome, boolean>>> = {
  issued: { none: false, open: false, closed_without_offer: false },
  editing: { none: false, open: false, closed_without_offer: false },
  qr_expired: { none: false, open: false, closed_without_offer: false },
  scanned: { none: true, open: false, closed_without_offer: true },
  parked: { open: true },
  approved: { approved: false },
  claimed: { none: true, closed_without_offer: true },
  settled: { settled: true },
  voided: { none: true, closed_without_offer: true, released: true },
  expired: { none: true, open: true, closed_without_offer: true, lapsed: true },
};
const OUTCOMES = [
  'none',
  'open',
  'approved',
  'settled',
  'released',
  'closed_without_offer',
  'lapsed',
] as const;
/** A sale whose offer and release follow from its status, as the API derives them. */
const real = (patch: { status: SaleStatus; offerStatus?: OfferOutcome } & Record<string, unknown>) => {
  const offerStatus = patch.offerStatus ?? (Object.keys(REAL[patch.status])[0] as OfferOutcome);
  return sale({
    offerStatus,
    offer: offerStatus === 'none' ? null : offer,
    releasesCashier: patch.reconciledByOutage === true || REAL[patch.status][offerStatus] === true,
    qrDeadline: patch.status === 'issued' ? NOW : null,
    ...patch,
  });
};
const known = (patch: Parameters<typeof real>[0]) => real(patch) as unknown as SaleView;
const AT = { shopId: SHOP };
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
    expect(readSale({ sale: real({ status }) }, { ...AT, saleId: SALE })).toMatchObject({ status });
    const bare = real({ status, selection: undefined, reconciledByOutage: undefined });
    expect(readSale({ sale: bare }, AT)).not.toBeNull();
    const full = real({
      status,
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
    expect(readSale({ sale: full }, AT)).not.toBeNull();
  });

  it.each([
    ['this sale, this shop', {}, true],
    ['this sale, another shop', { shopId: OTHER }, false],
    ['another sale, this shop', { id: OTHER }, false],
    ['another sale, another shop', { id: OTHER, shopId: OTHER }, false],
    ['no shop', { shopId: undefined }, false],
    ['a null shop', { shopId: null }, false],
    ['no sale ID', { id: undefined }, false],
  ])('identity (MDA-061): %s', (_, patch, accepted) => {
    const answer = { sale: sale(patch) };
    expect(readSale(answer, { ...AT, saleId: SALE }) !== null).toBe(accepted);
    expect(readSale(answer, { ...AT, known: known({ status: 'issued' }) }) !== null).toBe(accepted);
  });

  it('is never an earlier state of the sale, nor one with another reference', () => {
    const before = known({ status: 'approved', version: 4 });
    const read = (patch: Parameters<typeof real>[0]) =>
      readSale({ sale: real(patch) }, { ...AT, known: before });
    expect(read({ status: 'approved', version: 3 })).toBeNull();
    expect(read({ status: 'approved', version: 4 })).not.toBeNull();
    expect(read({ status: 'settled', version: 5 })).not.toBeNull();
    expect(read({ status: 'settled', version: 5, reference: 'WXYZ2345' })).toBeNull();
  });

  it('at the version already known only the clock can have moved it', () => {
    const at = (from: SaleStatus, to: Parameters<typeof real>[0], offerStatus?: OfferOutcome) =>
      readSale(
        { sale: real({ version: 4, ...to }) },
        { ...AT, known: known({ version: 4, status: from, ...(offerStatus ? { offerStatus } : {}) }) },
      ) !== null;
    expect(at('issued', { status: 'qr_expired' })).toBe(true);
    expect(at('scanned', { status: 'expired' })).toBe(true);
    expect(at('parked', { status: 'expired', offerStatus: 'open' })).toBe(true);
    // A payment, a void, a claim, a closed offer or an outage claim each raise the version.
    expect(at('approved', { status: 'settled' })).toBe(false);
    expect(at('approved', { status: 'voided', offerStatus: 'released' })).toBe(false);
    expect(at('scanned', { status: 'claimed' })).toBe(false);
    expect(at('scanned', { status: 'scanned', offerStatus: 'closed_without_offer' }, 'open')).toBe(false);
    expect(at('editing', { status: 'editing', reconciledByOutage: true })).toBe(false);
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
      expect(readSale({ sale: sale({ [field]: value }) }, AT), JSON.stringify(value)).toBeNull();
  });

  it('is never read from an unreadable body', () => {
    for (const body of UNREADABLE) {
      expect(readSale(body, AT)).toBeNull();
      expect(readCreatedSale(body, SHOP)).toBeNull();
      expect(
        readCommandAnswer(body, { command: 'void', ...AT, sale: known({ status: 'issued' }) }),
      ).toBeNull();
      expect(readSaleList(body, SHOP)).toBeNull();
      expect(readOffers(body)).toBeNull();
    }
  });
});

describe('a sale that contradicts itself (MDA-062)', () => {
  const combinations = SALE_STATUSES.flatMap((status) =>
    OUTCOMES.flatMap((offerStatus) =>
      [false, true].map((reconciledByOutage) => ({ status, offerStatus, reconciledByOutage })),
    ),
  );
  it.each(combinations)('$status, offer $offerStatus, outage $reconciledByOutage', (facts) => {
    const { status, offerStatus, reconciledByOutage } = facts;
    const release = REAL[status][offerStatus];
    // An outage claim closes only a purchase that holds no stock or credit and was not voided.
    const possible =
      release !== undefined &&
      !(reconciledByOutage && ['approved', 'claimed', 'settled', 'voided'].includes(status));
    const read = (releasesCashier: boolean) =>
      readSale({ sale: real({ ...facts, releasesCashier }) }, AT) !== null;
    expect({ released: read(true), held: read(false) }).toEqual({
      released: possible && (release || reconciledByOutage),
      held: possible && !release && !reconciledByOutage,
    });
  });

  it('issued and releasing the cashier, as it was reproduced', () => {
    expect(readSale({ sale: sale({ status: 'issued', releasesCashier: true }) }, AT)).toBeNull();
    expect(readCreatedSale({ sale: sale({ releasesCashier: true }), qr, replayed: false }, SHOP)).toBeNull();
    expect(readSaleList({ sales: [sale({ releasesCashier: true })], nextCursor: null }, SHOP)).toBeNull();
  });

  it('names an offer exactly when it has one', () => {
    expect(readSale({ sale: sale({ offer }) }, AT)).toBeNull();
    expect(readSale({ sale: real({ status: 'approved', offer: null }) }, AT)).toBeNull();
  });
});

describe('a new purchase', () => {
  const created = (patch: Record<string, unknown> = {}) => ({ sale: sale(), qr, replayed: false, ...patch });

  it('comes with its QR, or is a replay that says it cannot repeat it', () => {
    expect(readCreatedSale(created(), SHOP)).toMatchObject({ sale: { id: SALE }, qr });
    expect(readCreatedSale(created({ qr: null, replayed: true }), SHOP)).toMatchObject({ qr: null });
    // A replay shows the purchase as it is now, whatever happened to it since.
    const later = created({ sale: real({ status: 'claimed', version: 3 }), qr: null, replayed: true });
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
    ['a deadline that is not the sale’s', { qr: { ...qr, deadline: '2027-06-20T10:05:00.000Z' } }],
    ['a link without its host', { qr: { ...qr, claimUrl: `/c/#t=${token}` } }],
    ['a first answer that is not waiting for its scan', { sale: real({ status: 'claimed' }) }],
    ['another shop', { sale: sale({ shopId: OTHER }) }],
  ])('is not one with %s', (_, patch) => {
    expect(readCreatedSale(created(patch), SHOP)).toBeNull();
  });
});

describe('a sale command', () => {
  type Patch = Parameters<typeof real>[0];
  /** The answer to a command sent for `before` at version 4. */
  const read = (command: SaleCommandName, before: Patch, after: Patch, more: Record<string, unknown> = {}) =>
    readCommandAnswer(
      { sale: real({ version: 5, ...after }), replayed: false, ...more },
      { command, ...AT, sale: known({ version: 4, ...before }) },
    );
  const open = { offerStatus: 'open' } as const;
  const closed = { offerStatus: 'closed_without_offer' } as const;
  const WRITTEN: [SaleCommandName, Patch, Patch][] = [
    ['edit', { status: 'issued' }, { status: 'editing' }],
    ['edit', { status: 'qr_expired', ...open }, { status: 'editing', ...open }],
    ['park', { status: 'scanned', ...open }, { status: 'parked' }],
    ['park', { status: 'scanned', ...open }, { status: 'expired', ...open }],
    ['resume', { status: 'parked' }, { status: 'scanned', ...open }],
    ['finish-without-offer', { status: 'scanned', ...open }, { status: 'scanned', ...closed }],
    ['finish-without-offer', { status: 'parked' }, { status: 'scanned', ...closed }],
    ['finish-without-offer', { status: 'issued', ...open }, { status: 'issued', ...closed }],
    ['confirm-paid', { status: 'approved' }, { status: 'settled' }],
    ['void', { status: 'approved' }, { status: 'voided', offerStatus: 'released' }],
    ['void', { status: 'issued' }, { status: 'voided', offerStatus: 'none' }],
    ['void', { status: 'scanned', ...closed }, { status: 'voided', ...closed }],
  ];

  it.each(WRITTEN)('%s of %o: accepts what it writes: %o', (command, before, after) => {
    expect(read(command, before, after)).toMatchObject({ sale: after, qr: null });
    expect(read(command, before, { ...after, version: 4 }), 'the version before it').toBeNull();
    expect(read(command, before, { ...after, id: OTHER }), 'another sale').toBeNull();
    expect(read(command, before, { ...after, shopId: OTHER }), 'another shop').toBeNull();
    expect(read(command, before, { ...after, shopId: undefined }), 'no shop').toBeNull();
    expect(read(command, before, { status: 'claimed' }), 'a state it never writes').toBeNull();
    expect(read(command, before, { ...after, version: 6 }), 'a first answer skips no version').toBeNull();
    expect(read(command, before, after, { replayed: undefined }), 'no word on a replay').toBeNull();
  });

  it('leaves the offer as it was, unless it is the command that closes it', () => {
    expect(read('resume', { status: 'parked' }, { status: 'scanned', ...closed })).toBeNull();
    expect(read('void', { status: 'approved' }, { status: 'voided', offerStatus: 'none' })).toBeNull();
    expect(
      read('finish-without-offer', { status: 'scanned', ...open }, { status: 'scanned', ...open }),
    ).toBeNull();
  });

  it('a replay may find the sale moved on, but never past a payment or a void', () => {
    const replay = (command: SaleCommandName, before: Patch, after: Patch) =>
      read(command, before, after, { replayed: true });
    expect(replay('edit', { status: 'issued' }, { status: 'voided', version: 6 })).not.toBeNull();
    expect(replay('park', { status: 'scanned', ...open }, { status: 'approved', version: 7 })).not.toBeNull();
    expect(replay('confirm-paid', { status: 'approved' }, { status: 'settled' })).not.toBeNull();
    expect(replay('confirm-paid', { status: 'approved' }, { status: 'approved', version: 9 })).toBeNull();
    expect(replay('confirm-paid', { status: 'approved' }, { status: 'settled', version: 9 })).toBeNull();
    expect(replay('void', { status: 'issued' }, { status: 'issued', version: 9 })).toBeNull();
  });

  it('a new QR follows the rules of a new purchase', () => {
    const issue = (after: Patch, more: Record<string, unknown>) =>
      read('qr', { status: 'editing' }, after, more);
    expect(issue({ status: 'issued' }, { qr })).toMatchObject({ qr });
    expect(issue({ status: 'issued' }, { qr: null, replayed: true })).toMatchObject({ qr: null });
    expect(issue({ status: 'qr_expired' }, { qr: null, replayed: true })).not.toBeNull();
    expect(issue({ status: 'issued' }, { qr: null })).toBeNull();
    expect(issue({ status: 'issued' }, {})).toBeNull();
    expect(issue({ status: 'editing' }, { qr })).toBeNull();
    expect(issue({ status: 'issued' }, { qr: { ...qr, claimUrl: `/c/#t=${token}` } })).toBeNull();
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
