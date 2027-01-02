import { describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { CashierTiles } from '../../src/CashierTiles';
import type { CheckoutCall } from '../../src/checkout-flow';

/**
 * The cashier panel with the phase 04 checkout mounted (React Native Testing Library): tiles render
 * once without a render loop, an available tile opens the purchase form, and a language switch
 * sends no request.
 */
const SHOP = { id: 's1', name: 'Harbor Pages · Shop 1' };
const tilesBody = {
  shop: SHOP,
  operationalStatus: 'active',
  tiles: [
    {
      programId: 'p1',
      version: 1,
      name: 'Harbor coffee card',
      emblem: 'cup',
      template: 'item_stamp_card',
      input: {
        kind: 'item_quantity',
        scope: 'program',
        fields: ['itemCount'],
        qualifyingItem: 'Coffee cup',
        reuseKey: 'item:Coffee cup',
      },
      earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' },
      reward: { kind: 'item', description: 'Free coffee' },
      sharing: 'sharing',
      endsAt: '2027-07-15T19:00:00.000Z',
      timeZone: 'Asia/Beirut',
      status: 'available',
    },
  ],
};

function api(capabilities?: string[], body: object = tilesBody) {
  const sent: string[] = [];
  const call: CheckoutCall = async <T,>(method: string, path: string) => {
    sent.push(`${method} ${path}`);
    if (path === '/v1/me/assignments')
      return {
        assignments: [{ role: 'cashier', retailer: { id: 'r1', name: 'Retailer B' }, shop: SHOP }],
      } as T;
    if (path.endsWith('/shift')) return { capabilities } as T;
    if (path.includes('scope=reconciliation')) return { sales: [], nextCursor: null } as T;
    if (path.endsWith('/program-tiles')) return body as T;
    if (path.endsWith('/offers')) return { offers: [] } as T;
    throw { code: 'generic' };
  };
  return { sent, call };
}

describe('CashierTiles with checkout', () => {
  it('renders the tiles once, opens the purchase form from a tile, and sends nothing on a language switch', async () => {
    const { sent, call } = api();
    const view = await render(<CashierTiles locale="en" call={call} />);
    expect(await screen.findByText('Programs at Harbor Pages · Shop 1')).toBeTruthy();
    expect(sent.filter((request) => request.endsWith('/program-tiles'))).toHaveLength(1);
    await fireEvent.press(screen.getByLabelText('New purchase: Harbor coffee card'));
    expect(await screen.findByText('Generate QR')).toBeTruthy();
    const before = sent.length;
    await view.rerender(<CashierTiles locale="ar" call={call} />);
    expect(screen.getByText('إنشاء رمز QR')).toBeTruthy();
    expect(sent.length).toBe(before);
  });

  it('shows Shift close to a manager only (P04-04)', async () => {
    const cashier = await render(
      <CashierTiles locale="en" call={api(['shift.start', 'sale.void_own_unsettled']).call} />,
    );
    expect(await screen.findByText('Parked sales')).toBeTruthy();
    expect(screen.queryByText('Shift close')).toBeNull();
    await cashier.unmount();
    await render(<CashierTiles locale="en" call={api(['shift.start', 'sale.void_any_unsettled']).call} />);
    await fireEvent.press(await screen.findByText('Shift close'));
    expect(await screen.findByText('No unresolved sale at this shop.')).toBeTruthy();
  });
});

/** Decision 89, D88-F01: a reward code belongs to the shop, not to a program that is still running. */
describe('Verify reward at the shop', () => {
  const ended = { ...tilesBody.tiles[0], status: 'inactive' };
  it.each([
    ['no program at all', { ...tilesBody, tiles: [] }],
    ['only a program that is not running', { ...tilesBody, tiles: [ended] }],
    ['a frozen shop', { ...tilesBody, operationalStatus: 'frozen', tiles: [{ ...ended, status: 'frozen' }] }],
  ])('opens the code entry with %s', async (_, body) => {
    await render(<CashierTiles locale="en" call={api(undefined, body).call} />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Verify reward' }));
    expect(await screen.findByLabelText('Customer’s collection code')).toBeTruthy();
  });
});
