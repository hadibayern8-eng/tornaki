import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { CheckoutScreen } from '../../src/CheckoutScreen';
import { createCheckoutFlow, type CheckoutCall, type SaleView } from '../../src/checkout-flow';
import type { Tile } from '../../src/cashier-tiles';

/**
 * Cashier checkout screens (phase 04; mobile design revision 01, CSH-04) rendered with React Native
 * Testing Library: field validation in English and Arabic, the QR and its countdown, the one
 * primary action per state, Settlement pending with the same operation on Try again, disabled
 * actions while a request is out, language switches that send nothing, and closing on sign-out.
 */
const NOW = Date.parse('2027-06-01T10:00:00.000Z');
const tile: Tile = {
  programId: 'p1',
  version: 1,
  name: 'Coffee card',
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
};

function sale(patch: Partial<SaleView> = {}): SaleView {
  return {
    id: 'sale-1',
    reference: 'ABCD2345',
    status: 'issued',
    version: 1,
    purchasedAt: '2027-06-01T10:00:00.000Z',
    offerStatus: 'none',
    offerRefusal: null,
    offer: null,
    posCanPark: false,
    parkExpiresAt: null,
    qrDeadline: '2027-06-01T10:05:00.000Z',
    pendingClaimExpiresAt: null,
    receiptRequired: false,
    receiptReference: null,
    tillId: null,
    inputs: { programs: [{ programId: 'p1', itemCount: 2 }] },
    credits: [],
    voidReason: null,
    releasesCashier: false,
    serverTime: '2027-06-01T10:00:00.000Z',
    ...patch,
  };
}

interface Sent {
  method: string;
  path: string;
  key?: string;
  body?: unknown;
}

function fakeApi(initial: SaleView | null = null) {
  const state = {
    current: initial,
    sent: [] as Sent[],
    dropConfirm: false,
    hold: null as Promise<void> | null,
  };
  const call: CheckoutCall = async <T,>(
    method: string,
    path: string,
    headers?: Record<string, string>,
    body?: unknown,
  ) => {
    state.sent.push({ method, path, key: headers?.['idempotency-key'], body });
    if (state.hold && method === 'POST') await state.hold;
    if (path.includes('/status?since=')) return new Promise<T>(() => undefined);
    if (path.endsWith('/offers')) return { offers: [] } as T;
    if (method === 'GET') return { sale: state.current } as T;
    if (path === '/v1/shops/s1/sales') {
      state.current = sale();
      return {
        sale: state.current,
        qr: {
          token: 'tq_x',
          claimUrl: 'http://192.168.1.20:3001/c/#t=tq_x',
          deadline: '2027-06-01T10:05:00.000Z',
        },
      } as T;
    }
    if (path.endsWith('/confirm-paid')) {
      if (state.dropConfirm) {
        state.dropConfirm = false;
        throw { code: 'network' };
      }
      state.current = sale({
        status: 'settled',
        version: (state.current?.version ?? 1) + 1,
        releasesCashier: true,
        qrDeadline: null,
      });
      return { sale: state.current } as T;
    }
    throw { code: 'generic' };
  };
  return { state, call };
}

function flowWith(call: CheckoutCall) {
  let id = 0;
  return createCheckoutFlow({
    call,
    shopId: 's1',
    programs: [{ programId: 'p1', input: tile.input as never }],
    locale: () => 'en',
    newId: () => `op-${(id += 1)}`,
    now: () => Date.now(),
    sleep: () => new Promise<void>(() => undefined),
  });
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('purchase entry', () => {
  it('validates whole numbers beside the field in English and Arabic, and keeps typed values across a language switch', async () => {
    const api = fakeApi();
    const flow = flowWith(api.call);
    flow.open('p1');
    const view = await render(<CheckoutScreen flow={flow} locale="en" tiles={[tile]} />);
    await fireEvent.changeText(screen.getByLabelText('Coffee card. Number of Coffee cup'), '1e3');
    await fireEvent.press(screen.getByText('Generate QR'));
    expect(screen.getByText('Use digits only, in one digit set.')).toBeTruthy();
    expect(api.state.sent.filter((request) => request.method === 'POST')).toHaveLength(0);
    const before = api.state.sent.length;
    await view.rerender(<CheckoutScreen flow={flow} locale="ar" tiles={[tile]} />);
    expect(screen.getByText('إنشاء رمز QR')).toBeTruthy();
    expect(screen.getByDisplayValue('1e3')).toBeTruthy();
    expect(screen.getByText('استخدم أرقامًا فقط، من نوع واحد.')).toBeTruthy();
    expect(api.state.sent.length).toBe(before);
  });
});

describe('review and reuse', () => {
  it('offers the same value for an identical item and shows what the purchase earns before the scan', async () => {
    const api = fakeApi();
    const call: CheckoutCall = async <T,>(
      method: string,
      path: string,
      headers?: Record<string, string>,
      body?: unknown,
    ) => {
      const answer = await api.call<{ sale?: SaleView }>(method, path, headers, body);
      if (answer.sale)
        answer.sale.selection = {
          options: [
            { kind: 'sharing_set', programs: [{ programId: 'p1', name: 'Coffee card', quantity: 2 }] },
          ],
        };
      return answer as T;
    };
    const second = { ...tile, programId: 'p9', name: 'Second card' };
    const flow = flowWith(call);
    flow.open('p1');
    await render(<CheckoutScreen flow={flow} locale="en" tiles={[tile, second]} />);
    await fireEvent.changeText(screen.getByLabelText('Coffee card. Number of Coffee cup'), '2');
    await fireEvent.press(screen.getByText('Same value as Coffee card'));
    expect(screen.getAllByDisplayValue('2')).toHaveLength(2);
    await fireEvent.press(screen.getByText('Generate QR'));
    expect(screen.getByText('Earns 2 in Coffee card')).toBeTruthy();
  });
});

describe('QR and countdown', () => {
  it('shows a readable, accessible QR with a server-time countdown; expiry offers a fresh QR', async () => {
    const api = fakeApi();
    const flow = flowWith(api.call);
    flow.open('p1');
    await render(<CheckoutScreen flow={flow} locale="en" tiles={[tile]} />);
    await fireEvent.changeText(screen.getByLabelText('Coffee card. Number of Coffee cup'), '2');
    await fireEvent.press(screen.getByText('Generate QR'));
    const qr = screen.getByTestId('purchase-qr');
    expect(qr.props.accessibilityLabel).toBe('Purchase QR code for sale ABCD2345. Valid for 300 seconds.');
    expect(screen.getByText('Valid for 5:00')).toBeTruthy();
    expect(screen.getByText('Waiting for the scan…')).toBeTruthy();
    await act(async () => jest.advanceTimersByTime(60_000));
    expect(screen.getByText('Valid for 4:00')).toBeTruthy();
    await act(async () => jest.advanceTimersByTime(240_000));
    expect(screen.getByText('This QR expired before it was scanned.')).toBeTruthy();
    expect(screen.queryByTestId('purchase-qr')).toBeNull();
    expect(screen.getByText('Generate a fresh QR')).toBeTruthy();
  });

  it('never mirrors the QR in Arabic and isolates the countdown', async () => {
    const api = fakeApi(sale());
    const flow = flowWith(api.call);
    flow.open('p1');
    await render(<CheckoutScreen flow={flow} locale="ar" tiles={[tile]} />);
    await fireEvent.changeText(screen.getByLabelText('Coffee card. عدد Coffee cup'), '٢');
    await fireEvent.press(screen.getByText('إنشاء رمز QR'));
    const qr = screen.getByTestId('purchase-qr');
    expect(qr.props.style).toMatchObject({ direction: 'ltr' });
    expect(screen.getByText('صالح لمدة ⁦5:00⁩')).toBeTruthy();
    expect(api.state.sent.find((request) => request.method === 'POST')?.body).toMatchObject({
      programs: [{ programId: 'p1', itemCount: 2 }],
    });
  });
});

describe('awaiting payment and Settlement pending', () => {
  it('one primary action; a lost Confirm paid shows Settlement pending and Try again repeats the same operation', async () => {
    const api = fakeApi(
      sale({
        status: 'approved',
        offerStatus: 'approved',
        version: 4,
        qrDeadline: null,
        receiptRequired: true,
        offer: { id: 'o1', title: 'First coffee', valueMinor: 500, currency: 'USD', earnsLoyalty: true },
      }),
    );
    const flow = flowWith(api.call);
    await act(async () => flow.show('sale-1'));
    await render(<CheckoutScreen flow={flow} locale="en" tiles={[tile]} />);
    expect(screen.getByText('Offer approved · awaiting payment')).toBeTruthy();
    expect(screen.queryByText('Edit')).toBeNull();
    api.state.dropConfirm = true;
    await fireEvent.changeText(screen.getByLabelText('POS receipt reference'), 'R-0001');
    await fireEvent.press(screen.getByText('Confirm paid'));
    expect(screen.getByText('Settlement pending')).toBeTruthy();
    expect(screen.queryByText('Confirm paid')).toBeNull();
    await fireEvent.press(screen.getByText('Try again'));
    const confirms = api.state.sent.filter((request) => request.path.endsWith('/confirm-paid'));
    expect(confirms.map((request) => request.key)).toEqual(['op-1', 'op-1']);
    expect(confirms[1]?.body).toEqual({ expectedVersion: 4, receiptReference: 'R-0001' });
    expect(screen.getByText('Payment confirmed. Purchase complete.')).toBeTruthy();
    expect(screen.getByText('Done')).toBeTruthy();
  });

  it('disables actions while a request is out: a double press sends one request', async () => {
    const api = fakeApi(sale({ status: 'approved', offerStatus: 'approved', version: 4, qrDeadline: null }));
    const flow = flowWith(api.call);
    await act(async () => flow.show('sale-1'));
    let release!: () => void;
    api.state.hold = new Promise<void>((resolve) => (release = resolve));
    await render(<CheckoutScreen flow={flow} locale="en" tiles={[tile]} />);
    const button = screen.getByText('Confirm paid');
    await fireEvent.press(button);
    // The button is disabled while the first request is out; the flow also ignores a repeat.
    await fireEvent.press(screen.getByText('Confirm paid'));
    expect(api.state.sent.filter((request) => request.path.endsWith('/confirm-paid'))).toHaveLength(1);
    await act(async () => release());
  });

  it('distinguishes the destructive void and asks for the reason first', async () => {
    const api = fakeApi(
      sale({
        status: 'scanned',
        offerStatus: 'open',
        version: 2,
        qrDeadline: null,
        posCanPark: true,
        offer: { id: 'o1', title: 'First coffee', valueMinor: 500, currency: 'USD', earnsLoyalty: true },
      }),
    );
    const flow = flowWith(api.call);
    await act(async () => flow.show('sale-1'));
    await render(<CheckoutScreen flow={flow} locale="en" tiles={[tile]} />);
    expect(screen.getByText('Park sale')).toBeTruthy();
    expect(screen.getByText('Finish without offer')).toBeTruthy();
    await fireEvent.press(screen.getByText('Void sale'));
    expect(screen.getByText('Void this sale?')).toBeTruthy();
    expect(screen.getByText('Payment failed')).toBeTruthy();
    expect(screen.getByText('Bill cancelled')).toBeTruthy();
    expect(api.state.sent.filter((request) => request.path.endsWith('/void'))).toHaveLength(0);
  });
});

describe('a shop without POS parking (owner decision 42)', () => {
  it('offers no parking and no switch to claim it: wait, or finish without the offer', async () => {
    const offer = {
      id: 'o1',
      title: 'First coffee',
      valueMinor: 500,
      currency: 'USD' as const,
      earnsLoyalty: true,
    };
    const api = fakeApi(
      sale({ status: 'scanned', offerStatus: 'open', version: 2, qrDeadline: null, offer }),
    );
    const flow = flowWith(api.call);
    await act(async () => flow.show('sale-1'));
    await render(<CheckoutScreen flow={flow} locale="en" tiles={[tile]} />);
    expect(screen.queryByText('Park sale')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(
      screen.getByText(
        'Parking is not enabled for this shop. Wait for the customer, or finish without the offer.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Finish without offer')).toBeTruthy();
  });
});

describe('shift-close reconciliation (P04-04)', () => {
  it('lists reference, state, time and receipt; opens a sale with its actions; goes back; reads right to left in Arabic', async () => {
    const approved = sale({
      status: 'approved',
      offerStatus: 'approved',
      version: 4,
      qrDeadline: null,
      receiptReference: '00042',
      tillId: '3',
    });
    const api = fakeApi(approved);
    let next: string | null = 'sale-1';
    const call: CheckoutCall = async <T,>(
      method: string,
      path: string,
      headers?: Record<string, string>,
      body?: unknown,
    ) => {
      if (!path.includes('scope=reconciliation')) return api.call<T>(method, path, headers, body);
      const more = path.includes('cursor=');
      const answer = more
        ? { sales: [sale({ id: 'sale-2', reference: 'WXYZ2345', status: 'scanned' })], nextCursor: null }
        : { sales: [approved], nextCursor: next };
      return answer as T;
    };
    const flow = flowWith(call);
    await act(async () => flow.openReconciliation());
    const view = await render(<CheckoutScreen flow={flow} locale="en" tiles={[tile]} />);
    expect(screen.getByText('Shift close')).toBeTruthy();
    expect(screen.getByText('Sale ABCD2345')).toBeTruthy();
    expect(screen.getByText('Awaiting payment')).toBeTruthy();
    expect(screen.getByText(/^Created 1 Jun 2027/)).toBeTruthy();
    expect(screen.getByText('Receipt 00042, till 3')).toBeTruthy();
    await fireEvent.press(screen.getByText('Show more'));
    expect(screen.getByText('Sale WXYZ2345')).toBeTruthy();
    expect(screen.getByText('No receipt recorded')).toBeTruthy();
    expect(screen.queryByText('Show more')).toBeNull();
    await fireEvent.press(screen.getByText('Sale ABCD2345'));
    expect(screen.getByText('Confirm paid')).toBeTruthy();
    expect(screen.getByText('Void sale')).toBeTruthy();
    expect(api.state.sent.filter((request) => request.method === 'POST')).toHaveLength(0);
    next = null;
    await fireEvent.press(screen.getByText('Back to shift close'));
    expect(screen.getByText('Shift close')).toBeTruthy();
    await view.rerender(<CheckoutScreen flow={flow} locale="ar" tiles={[tile]} />);
    expect(screen.getByText('إغلاق النوبة')).toBeTruthy();
    expect(screen.getByText('الإيصال ⁦00042⁩، الصندوق ⁦3⁩')).toBeTruthy();
    await act(async () => flow.leave());
  });
});

describe('a purchase credited through an outage claim', () => {
  it.each(['qr_expired', 'editing'] as const)(
    'shows that it is credited and offers only Done (%s, English and Arabic)',
    async (status) => {
      const api = fakeApi(
        sale({ status, version: 3, qrDeadline: null, reconciledByOutage: true, releasesCashier: true }),
      );
      const flow = flowWith(api.call);
      await act(async () => flow.show('sale-1'));
      const names = () => screen.getAllByRole('button').map((button) => button.props.accessibilityLabel);
      const view = await render(<CheckoutScreen flow={flow} locale="en" tiles={[tile]} />);
      expect(screen.getByText('This purchase was already credited through an outage claim.')).toBeTruthy();
      expect(names()).toEqual(['Back', 'Done']);
      await view.rerender(<CheckoutScreen flow={flow} locale="ar" tiles={[tile]} />);
      expect(screen.getByText('أُضيف رصيد عملية الشراء هذه مسبقًا عبر مطالبة انقطاع.')).toBeTruthy();
      expect(names()).toEqual(['رجوع', 'تم']);
      await act(async () => flow.leave());
    },
  );
});

describe('sign-out', () => {
  it('closing the flow drops a late answer and renders nothing new', async () => {
    const api = fakeApi();
    let release!: () => void;
    api.state.hold = new Promise<void>((resolve) => (release = resolve));
    const flow = flowWith(api.call);
    flow.open('p1');
    const view = await render(<CheckoutScreen flow={flow} locale="en" tiles={[tile]} />);
    await fireEvent.changeText(screen.getByLabelText('Coffee card. Number of Coffee cup'), '2');
    await fireEvent.press(screen.getByText('Generate QR'));
    flow.close();
    await act(async () => release());
    expect(flow.getState().kind).toBe('form');
    expect(screen.queryByTestId('purchase-qr')).toBeNull();
    await view.unmount();
  });
});
