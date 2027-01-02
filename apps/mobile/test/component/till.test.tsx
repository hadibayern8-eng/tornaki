import { describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { CashierTiles } from '../../src/CashierTiles';
import type { CheckoutCall } from '../../src/checkout-flow';
import { BackProvider } from '../../src/ui';
import { stepped } from '../../src/till/Stepper';
import { FakeSales, NOW, OFFER, saleId } from '../support/fake-sales';

/**
 * The cashier's workspace as it is used (owner decision 89, Stage D1): from the programs to the review, the QR, and
 * back. What the flows guarantee: till-flow.test.ts and cashier-flow.test.ts. Synthetic data only.
 */
const SHOP = { id: 's1', name: 'Shop 1' };
const cups = {
  programId: 'p1',
  name: 'Coffee card',
  emblem: 'cup',
  input: { kind: 'item_quantity', qualifyingItem: 'Cup', reuseKey: 'cup' },
  earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Cup' },
  reward: { kind: 'item', description: 'Free coffee' },
  sharing: 'sharing',
  endsAt: '2027-07-15T19:00:00.000Z',
  timeZone: 'Asia/Beirut',
  status: 'available',
};
const visits = {
  ...cups,
  programId: 'visits',
  name: 'Visits',
  input: { kind: 'transaction_spend', currency: 'USD' },
  earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
};
const PLAIN = { ...OFFER, kind: 'customer_specific', remainingAtShop: 3 };

function shop(over: { body?: object; offers?: object[]; role?: string } = {}) {
  const sales = new FakeSales();
  const sent: string[] = [];
  const served = { body: { shop: SHOP, operationalStatus: 'active', tiles: [cups, visits], ...over.body } };
  const call: CheckoutCall = async <T,>(method: string, path: string, ...rest: unknown[]) => {
    sent.push(`${method} ${path}`);
    if (path === '/v1/me/assignments')
      return { assignments: [{ role: 'cashier', retailer: { id: 'r', name: 'R' }, shop: SHOP }] } as T;
    if (path.endsWith('/shift')) return { role: over.role, capabilities: [] } as T;
    if (path.endsWith('/program-tiles')) return structuredClone(served.body) as T;
    if (path.endsWith('/offers')) return { offers: over.offers ?? [] } as T;
    return sales.call(method, path, ...(rest as [])) as Promise<T>;
  };
  const view = (locale: 'en' | 'ar' = 'en') => (
    <BackProvider>
      <CashierTiles locale={locale} call={call} />
    </BackProvider>
  );
  return { sales, sent, served, view };
}
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));
const COFFEE = /^New purchase: Coffee card\./;
const enterCups = async (count = '2') => {
  await press(COFFEE);
  await fireEvent.changeText(await screen.findByLabelText('Coffee card. Number of Cup'), count);
};

describe('the shop', () => {
  it('is named on every page, with the role the server gave, and no role when it gave none', async () => {
    const shown = await render(shop({ role: 'manager' }).view());
    expect(await screen.findByText('Manager')).toBeTruthy();
    await press(COFFEE);
    expect(screen.getByText('Shop 1')).toBeTruthy();
    expect(screen.getByText('Manager')).toBeTruthy();
    await shown.unmount();
    await render(shop({ role: 'owner' }).view());
    expect(await screen.findByText('Shop 1')).toBeTruthy();
    expect(screen.queryByText(/Manager|Cashier|Owner/)).toBeNull();
  });

  it('two programs of one name are told apart, and one that is not available opens nothing', async () => {
    const body = {
      tiles: [
        cups,
        { ...cups, programId: 'p2', endsAt: '2027-08-15T19:00:00.000Z' },
        { ...visits, status: 'inactive' },
      ],
    };
    await render(shop({ body }).view());
    const names = (await screen.findAllByRole('button', { name: COFFEE })).map(
      ({ props }) => props.accessibilityLabel as string,
    );
    expect(new Set(names).size).toBe(2);
    const closed = screen.getByRole('button', { name: /^Visits\. Inactive/ });
    expect(closed.props.accessibilityState).toEqual({ disabled: true });
  });

  it.each([
    ['payment_pending', /renewal is being checked/, true],
    ['frozen', /Plan benefits are paused: purchases earn nothing/, false],
    ['inactive', /plan is not active/, false],
  ])(
    'says what %s means, and always offers Verify reward (D88-F13)',
    async (operationalStatus, words, open) => {
      const status = open ? 'available' : operationalStatus;
      await render(shop({ body: { operationalStatus, tiles: [{ ...cups, status }] } }).view());
      expect(await screen.findByText(words)).toBeTruthy();
      expect(screen.queryAllByRole('button', { name: COFFEE })).toHaveLength(open ? 1 : 0);
      expect(screen.getByRole('button', { name: 'Verify reward' })).toBeTruthy();
    },
  );

  it('Refresh shows the programs as they are now; an open purchase is never touched by it', async () => {
    const { sent, served, view } = shop();
    await render(view());
    await screen.findByRole('button', { name: COFFEE });
    served.body = { ...served.body, tiles: [visits] };
    await press('Refresh');
    expect(screen.queryByRole('button', { name: COFFEE })).toBeNull();
    expect(screen.getByRole('button', { name: /^New purchase: Visits/ })).toBeTruthy();
    expect(sent.filter((request) => request.endsWith('/shift'))).toHaveLength(1);
  });

  it('programs the server no longer knows are read again after the purchase, not during it', async () => {
    const { sales, sent, view } = shop();
    const reads = () => sent.filter((request) => request.endsWith('/program-tiles')).length;
    await render(view());
    await enterCups();
    sales.preview = () => {
      throw { code: 'selection_inputs_invalid', status: 422 };
    };
    await press('Review purchase');
    await screen.findByText(/could not be checked. You can still generate the QR/);
    expect(screen.getByText('Number of Cup: 2')).toBeTruthy();
    expect(reads()).toBe(1);
    await press('Change details');
    await press('Back to programs');
    await press('Discard changes');
    await screen.findByRole('header', { name: 'New purchase' });
    expect(reads()).toBe(2);
  });
});

describe('entry and review', () => {
  it('one step changes the count, never text that is not a count', () => {
    expect([stepped('', 1), stepped('', -1), stepped('1', -1), stepped('2', -1)]).toEqual([
      '1',
      null,
      null,
      '1',
    ]);
    expect([stepped('1000', 1), stepped('1e3', 1), stepped('٣', 1), stepped('1.5', -1)]).toEqual([
      null,
      null,
      '4',
      null,
    ]);
    expect([stepped('0', 1), stepped('0', -1)]).toEqual(['1', null]);
  });

  it('only what the chosen program needs, then another program on request', async () => {
    const { sales, view } = shop();
    await render(view());
    await press(COFFEE);
    expect(screen.queryByLabelText('Purchase total (USD)')).toBeNull();
    await press('One more: Coffee card');
    await press('One more: Coffee card');
    await press(/^Visits, Purchase total/);
    await fireEvent.changeText(screen.getByLabelText('Purchase total (USD)'), '7.5');
    await press('Review purchase');
    expect(screen.getByText('Number of Cup: 2')).toBeTruthy();
    expect(screen.getByText('Purchase total (USD): $7.50')).toBeTruthy();
    expect(screen.getByText('2 stamps in Program p1')).toBeTruthy();
    expect(screen.getByText('1 visit in Visits')).toBeTruthy();
    expect(screen.getByText(/Nothing is credited before the customer claims/)).toBeTruthy();
    expect(sales.writes).toBe(0);
  });

  it('an exclusive choice is the customer’s, and a program that earns nothing says why', async () => {
    const { sales, view } = shop();
    const named = (programId: string, template: string) => ({ programId, name: programId, template });
    sales.preview = () => ({
      automatic: false,
      options: [
        {
          kind: 'sharing_set',
          programs: [{ ...named('p1', 'item_stamp_card'), quantity: 2, inputs: { itemCount: 2 } }],
        },
        {
          kind: 'exclusive',
          programs: [
            { ...named('p9', 'spend_target'), quantity: 4, inputs: { spendMinor: 400, currency: 'USD' } },
          ],
        },
      ],
      excluded: [{ ...named('visits', 'visit_card'), reason: 'below_minimum_spend' }],
      evaluatedAt: NOW,
    });
    await render(view());
    await enterCups();
    await press(/^Visits, Purchase total/);
    await fireEvent.changeText(screen.getByLabelText('Purchase total (USD)'), '4');
    await press('Review purchase');
    // p9 was never entered: an answer that credits it is about something else, and is not shown.
    expect(await screen.findByText(/could not be checked/)).toBeTruthy();
    const answer = sales.preview as (inputs: never) => { options: object[] };
    sales.preview = () => {
      const { options, ...rest } = answer(undefined as never);
      return {
        ...rest,
        options: [
          options[0],
          {
            kind: 'exclusive',
            programs: [{ ...named('visits', 'visit_card'), quantity: 1, inputs: VISIT }],
          },
        ],
        excluded: [],
      };
    };
    const VISIT = { transactionSpendMinor: 400, currency: 'USD' };
    await press('Try again');
    expect(screen.getByText('The customer chooses one of these:')).toBeTruthy();
    expect(screen.getByText('• 2 stamps in p1')).toBeTruthy();
    expect(screen.getByText('• 1 visit in visits')).toBeTruthy();
    sales.preview = () => ({
      ...answer(undefined as never),
      automatic: true,
      options: answer(undefined as never).options.slice(0, 1),
    });
    await press('Change details');
    await press('Review purchase');
    expect(screen.getByText('visits: the total is below the minimum')).toBeTruthy();
  });

  it('while the answer to Generate QR is missing, the review offers only to ask for it again', async () => {
    const { sales, view } = shop();
    await render(view());
    await enterCups();
    sales.preview = () => {
      throw { code: 'network' };
    };
    sales.fail('create', 'before');
    await press('Review purchase');
    await screen.findByText(/You can still generate the QR/);
    await press('Generate QR');
    expect(await screen.findByText(/nothing is recorded twice/)).toBeTruthy();
    expect(screen.queryByText(/You can still generate the QR/)).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
  });

  it.each([true, false])(
    'an offer that earns loyalty: %s, on the review and beside the QR (D88-F03)',
    async (earnsLoyalty) => {
      const { sales, view } = shop({ offers: [{ ...PLAIN, earnsLoyalty }] });
      await render(view());
      await enterCups();
      await fireEvent.press(await screen.findByRole('radio', { name: /First coffee/ }));
      await press('Review purchase');
      const credit = () => screen.queryAllByText(/2 stamps in/).length;
      const none = () => screen.queryAllByText(/the purchase earns no stamps, visits or points/).length;
      expect([credit(), none()]).toEqual(earnsLoyalty ? [1, 0] : [0, 1]);
      sales.created = {
        offer: { ...OFFER, earnsLoyalty },
        selection: {
          options: [
            { kind: 'sharing_set', programs: [{ programId: 'p1', name: 'Coffee card', quantity: 2 }] },
          ],
        },
      };
      await press('Generate QR');
      expect(screen.getByTestId('purchase-qr')).toBeTruthy();
      expect([credit(), none()]).toEqual(earnsLoyalty ? [1, 0] : [0, 1]);
    },
  );

  it('the receipt: optional, needed before the payment, or only possibly so (D88-F08)', async () => {
    const offers = [
      { ...PLAIN, id: 'small', title: 'Small' },
      { ...PLAIN, id: 'capped', title: 'Capped', kind: 'capped' },
      { ...PLAIN, id: 'other', title: 'Other', kind: 'later_kind' },
    ];
    const { view } = shop({ offers });
    await render(view());
    await enterCups();
    const choose = async (title: RegExp) =>
      fireEvent.press(await screen.findByRole('radio', { name: title }));
    expect(screen.getByLabelText('POS receipt reference (optional)')).toBeTruthy();
    await choose(/Capped/);
    expect(screen.getByText(/Needed before you confirm the payment/)).toBeTruthy();
    expect(screen.queryByLabelText('POS receipt reference (optional)')).toBeNull();
    await choose(/Other/);
    expect(screen.getByText(/This offer may need it/)).toBeTruthy();
    await choose(/Small/);
    expect(screen.getByLabelText('POS receipt reference (optional)')).toBeTruthy();
    // Never a condition of the QR.
    await choose(/Capped/);
    await press('Review purchase');
    await press('Generate QR');
    expect(await screen.findByTestId('purchase-qr')).toBeTruthy();
  });
});

describe('the QR', () => {
  const issued = async (locale: 'en' | 'ar' = 'en') => {
    const setup = shop();
    const shown = await render(setup.view());
    await enterCups();
    await press('Review purchase');
    await press('Generate QR');
    await screen.findByText('Ask the customer to scan');
    if (locale === 'ar') await shown.rerender(setup.view('ar'));
    return setup;
  };

  it.each(['en', 'ar'] as const)(
    'is at least 250 dp wide without its quiet zone, and not mirrored (%s)',
    async (locale) => {
      await issued(locale);
      const style = StyleSheet.flatten(screen.getByTestId('purchase-qr').props.style);
      const [width, quiet] = [style.width as number, style.padding as number];
      expect(width - 2 * quiet).toBeGreaterThanOrEqual(250);
      expect(width).toBeLessThanOrEqual(360 - 32);
      expect(style.direction).toBe('ltr');
    },
  );

  it('a customer who will not scan: asked first, and what is said is only what happened (D88-F06)', async () => {
    const { sales } = await issued();
    await press('Customer won’t scan');
    expect(screen.getByText('End this QR?')).toBeTruthy();
    expect(sales.keys('edit')).toHaveLength(0);
    await press('Keep waiting');
    expect(screen.getByTestId('purchase-qr')).toBeTruthy();
    await press('Customer won’t scan');
    await press('End the QR');
    expect(
      await screen.findByText('Sale ABCD2345 was not scanned, and its QR no longer works.'),
    ).toBeTruthy();
    expect(screen.queryByText(/cancelled|refund|credited/i)).toBeNull();
    expect(sales.effects).toEqual([`create ${saleId(1)}`, `edit ${saleId(1)}`]);
    await press('Open sale');
    expect(await screen.findByRole('button', { name: 'Next customer' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Void sale' })).toBeTruthy();
  });

  it('while the end of the QR is not known, it is hidden and only Try again is offered', async () => {
    const { sales } = await issued();
    sales.fail('edit', 'before');
    await press('Customer won’t scan');
    await press('End the QR');
    expect(await screen.findByText(/We do not know yet whether the QR ended/)).toBeTruthy();
    expect(screen.queryByTestId('purchase-qr')).toBeNull();
    for (const name of ['Edit', 'Customer won’t scan', 'Generate a fresh QR', 'Void sale'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    await press('Try again');
    expect(await screen.findByText(/was not scanned/)).toBeTruthy();
    expect(new Set(sales.keys('edit')).size).toBe(1);
  });
});
