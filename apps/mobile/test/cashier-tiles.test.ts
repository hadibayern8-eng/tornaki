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

  it('marks an inactive tile as not actionable', () => {
    expect(tileView(tile({ status: 'inactive' }), 'en')).toMatchObject({
      status: 'Inactive',
      tone: 'muted',
      enabled: false,
    });
  });
});
