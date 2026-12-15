import { describe, expect, it } from 'vitest';
import { cashierShops, tileView, type Tile } from '../src/cashier-tiles';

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
    expect(shops.map((shop) => shop.id)).toEqual(['s1', 's2']);
  });
});

describe('tile view', () => {
  it('reads a stamp program in English, with the local end time', () => {
    const view = tileView(tile(), 'en');
    expect(view).toMatchObject({
      title: 'Cedar coffee card',
      earning: '1 stamp(s) per item · reward at 10',
      reward: 'Reward: Free coffee',
      status: 'Available',
      tone: 'success',
      enabled: true,
      exclusive: null,
    });
    expect(view.endsAt).toContain('22:00');
  });

  it('reads a points program in Arabic with Latin digits and the program currency', () => {
    const view = tileView(
      tile({
        earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 2 },
        reward: { kind: 'discount', description: 'خصم', percent: 20 },
        sharing: 'exclusive',
        status: 'frozen',
      }),
      'ar',
    );
    expect(view.earning).toContain('2 نقطة/نقاط لكل');
    expect(view.earning).toContain('100');
    expect(view.reward).toBe('المكافأة: خصم (20%)');
    expect(view.exclusive).toBe('حصري');
    expect(view.status).toBe('متوقف: مزايا الخطة معلّقة');
    expect(view.tone).toBe('error');
    expect(view.enabled).toBe(false);
    expect(view.endsAt).toMatch(/[0-9]/);
    expect(view.endsAt).not.toMatch(/[٠-٩]/);
  });

  it('isolates each amount inside Arabic text so it keeps its order, and leaves English unchanged', () => {
    const points = tile({
      earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
      reward: { kind: 'discount', description: 'Discount', amountMinor: 500, currency: 'USD' },
    });
    const arabic = tileView(points, 'ar');
    expect(arabic.earning).toContain('⁦‏1 US$⁩');
    expect(arabic.reward).toBe('المكافأة: Discount (⁦‏5 US$⁩)');
    const visits = tileView(
      tile({ earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 450 } }),
      'ar',
    );
    expect(visits.earning).toContain('⁦‏4,50 US$⁩');
    const english = tileView(points, 'en');
    expect(english.earning).toBe('1 point(s) per $1 · reward at 100');
    expect(english.reward).toBe('Reward: Discount ($5)');
    expect(english.earning + english.reward).not.toMatch(/[⁦-⁩]/);
  });

  it('marks an inactive tile as not actionable', () => {
    expect(tileView(tile({ status: 'inactive' }), 'en')).toMatchObject({
      status: 'Inactive',
      tone: 'muted',
      enabled: false,
    });
  });
});

describe('tiles for the three Basic templates', () => {
  it('reads a visit card with its inclusive minimum and asks for the purchase total', () => {
    const view = tileView(
      tile({
        template: 'visit_card',
        earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
        input: {
          kind: 'transaction_spend',
          scope: 'transaction',
          fields: ['transactionSpendMinor', 'currency'],
          currency: 'USD',
          minSpendMinor: 500,
          minimumInclusive: true,
          reuseKey: 'transaction_spend:USD',
        },
      }),
      'en',
    );
    expect(view.earning).toBe('1 visit per purchase of $5 or more · reward at 5');
    expect(view.input).toBe('Enter: purchase total (USD)');
    const arabic = tileView(
      tile({
        earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
        input: {
          kind: 'transaction_spend',
          scope: 'transaction',
          fields: [],
          currency: 'USD',
          minSpendMinor: 500,
          minimumInclusive: true,
          reuseKey: 'transaction_spend:USD',
        },
      }),
      'ar',
    );
    expect(arabic.earning).toContain('زيارة واحدة');
    expect(arabic.input).toBe('أدخِل: إجمالي عملية الشراء (USD)');
  });

  it('names the qualifying item of an item stamp card and the eligible spend of a spend target', () => {
    const stamps = tileView(
      tile({
        earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'coffee cup' },
        input: {
          kind: 'item_quantity',
          scope: 'program',
          fields: ['itemCount'],
          qualifyingItem: 'coffee cup',
          reuseKey: 'item:coffee cup',
        },
      }),
      'en',
    );
    expect(stamps).toMatchObject({
      earning: '1 stamp(s) per coffee cup · reward at 10',
      input: 'Enter: number of coffee cup',
    });
    const spend = tileView(
      tile({
        earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
        input: {
          kind: 'eligible_spend',
          scope: 'program',
          fields: ['eligibleSpendMinor', 'currency'],
          currency: 'USD',
          unitMinor: 100,
          reuseKey: null,
        },
      }),
      'en',
    );
    expect(spend.input).toBe('Enter: eligible spend (USD)');
    // A tile from an older server, without input metadata, still renders.
    expect(tileView(tile(), 'en').input).toBeNull();
  });
});
