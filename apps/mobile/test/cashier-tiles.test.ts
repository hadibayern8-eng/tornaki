import { describe, expect, it } from 'vitest';
import { cashierShops, commonZone, type Tile } from '../src/cashier-tiles';
import { customerUi } from '../src/customer-ui';
import { tileLines } from '../src/till/text';

/**
 * Phase 03 cashier tiles: the view logic behind the screen (React Native component tests arrive
 * with their runner in phase 04, docs/decisions/0004). English and Arabic.
 */
const tile = (overrides: Partial<Tile> = {}): Tile => ({
  programId: 'p1',
  version: 1,
  name: 'Cedar coffee card',
  emblem: 'cup',
  earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1 },
  reward: { kind: 'item', description: 'Free coffee' },
  sharing: 'sharing',
  endsAt: '2027-07-15T19:00:00.000Z',
  timeZone: 'Asia/Beirut',
  status: 'available',
  ...overrides,
});

describe('cashier shops', () => {
  it('offers each cashier or manager shop once, never an owner-only retailer', () => {
    const shops = cashierShops([
      { role: 'owner', retailer: { id: 'r1', name: 'Retailer A' }, shop: null },
      { role: 'cashier', retailer: { id: 'r1', name: 'Retailer A' }, shop: { id: 's2', name: 'Shop 2' } },
      { role: 'cashier', retailer: { id: 'r1', name: 'Retailer A' }, shop: { id: 's1', name: 'Shop 1' } },
      { role: 'manager', retailer: { id: 'r1', name: 'Retailer A' }, shop: { id: 's1', name: 'Shop 1' } },
    ]);
    expect(shops.map(({ id, role }) => `${id} ${role}`)).toEqual(['s1 manager', 's2 cashier']);
  });
});

const read = (over: Partial<Tile>, locale: 'en' | 'ar' = 'en') => tileLines(tile(over), customerUi(locale));
const POINTS = {
  mechanic: 'points',
  threshold: 100,
  currency: 'USD',
  unitMinor: 100,
  pointsPerUnit: 2,
} as const;

describe('what a tile says', () => {
  it('each mechanic in English, counted words in their own form, with the local end time', () => {
    expect(read({})).toEqual({
      status: 'Available',
      rule: 'Qualifying item · 1 stamp',
      reward: '10 stamps for Free coffee',
      ends: 'Ends 15 Jul 2027, 22:00',
    });
    expect(
      read({ earning: { mechanic: 'stamps', threshold: 1, stampsPerItem: 2, qualifyingItem: 'Cup' } }),
    ).toMatchObject({ rule: 'Cup · 2 stamps', reward: '1 stamp for Free coffee' });
    expect(
      read({ earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 } }),
    ).toMatchObject({ rule: '$5 or more per purchase', reward: '5 visits for Free coffee' });
    expect(
      read({
        earning: POINTS,
        reward: { kind: 'discount', description: 'Discount', amountMinor: 500, currency: 'USD' },
        sharing: 'exclusive',
      }),
    ).toMatchObject({
      rule: '2 points per full $1',
      reward: '100 points for Discount ($5)',
      ends: 'Ends 15 Jul 2027, 22:00 · Exclusive',
    });
  });

  it('Arabic uses its own plural forms, Western digits and isolated amounts and names', () => {
    const stamps = (threshold: number) =>
      read({ earning: { mechanic: 'stamps', threshold, stampsPerItem: 1, qualifyingItem: 'Cup' } }, 'ar')
        .reward;
    expect([2, 3, 11, 100].map((n) => stamps(n).split(' مقابل ')[0])).toEqual([
      'ختمان',
      '3 أختام',
      '11 ختمًا',
      '100 ختم',
    ]);
    expect(stamps(10)).toContain('\u2068Free coffee\u2069');
    const view = read(
      {
        earning: { ...POINTS, pointsPerUnit: 1 },
        reward: { kind: 'discount', description: 'خصم', percent: 20 },
        sharing: 'exclusive',
        status: 'frozen',
      },
      'ar',
    );
    expect(view).toMatchObject({
      status: 'متوقف: مزايا الخطة معلّقة',
      reward: '100 نقطة مقابل خصم (20%)',
    });
    expect(view.rule).toMatch(/\u2066\u200f1\sUS\$\u2069/);
    expect(view.ends).toContain('حصري');
    expect(Object.values(view).join()).not.toMatch(/[٠-٩]/);
  });
});

describe('the time zone of the shop', () => {
  it('is the one its programs share, and otherwise unknown', () => {
    expect(commonZone([tile(), tile({ programId: 'p2' })])).toBe('Asia/Beirut');
    expect(commonZone([tile(), tile({ programId: 'p2', timeZone: 'Europe/Paris' })])).toBeNull();
    expect(commonZone([])).toBeNull();
  });
});
