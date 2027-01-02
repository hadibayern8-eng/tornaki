import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { AppState, BackHandler, Keyboard } from 'react-native';
import { t, type Locale } from '@tornaki/i18n';
import { SessionProvider } from '../../src/AppScreen';
import { CashierTiles } from '../../src/CashierTiles';
import type { CheckoutCall } from '../../src/checkout-flow';
import { CustomerHome } from '../../src/CustomerHome';
import { BackProvider } from '../../src/ui';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { FakeCollections } from '../support/fake-collections';
import { FakeSales, NOW, saleId } from '../support/fake-sales';
import {
  altered,
  alteredSale,
  BAD_LINKS,
  MISREAD_LINKS,
  contradictory,
  UNREADABLE,
  wire,
  type Spoil,
} from '../support/wire';
import { walletOf } from '../support/cards';

/**
 * Owner decision 65A with the controls a person has: every one that is shown is pressed, also the
 * disabled ones, and what counts is what reached the fake server and what is still on screen. The flows
 * called directly: transaction-recovery.test.ts. Synthetic data only.
 */
jest.setTimeout(30_000);

const listeners = new Set<() => boolean | null | undefined>();
const appState = new Set<(status: string) => void>();
let clock = 0;
beforeEach(() => {
  clock = 10_000;
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
    listeners.add(listener as () => boolean);
    return { remove: () => void listeners.delete(listener as () => boolean) };
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: never) => {
    appState.add(listener);
    return { remove: () => void appState.delete(listener) };
  }) as never);
});
afterEach(() => {
  jest.restoreAllMocks();
});

async function phoneBack({ after = BACK_REPEAT_MS }: { after?: number } = {}) {
  clock += after;
  await act(async () => void [...listeners].some((listener) => listener() === true));
}
const button = (name: string) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));
const headerBack = async () => {
  clock += BACK_REPEAT_MS;
  await press('Back');
};
const leaveButton = () => press('Back to programs');
const EXITS = [
  ['the header', headerBack],
  ['the phone', () => phoneBack()],
  ['Back to programs', leaveButton],
] as const;
const everyExit = async () => {
  for (const [, exit] of EXITS) await exit();
};
const type = async (label: string | RegExp, value: string) =>
  fireEvent.changeText(await screen.findByLabelText(label), value);
const valueOf = (label: string | RegExp) => screen.getByLabelText(label).props.value as string;
const background = async () => {
  await act(async () => appState.forEach((listener) => listener('background')));
  await act(async () => appState.forEach((listener) => listener('active')));
};

const session = { name: 'Synthetic Person', busy: false, onLanguage: () => {}, onSignOut: () => {} };
const signedIn = (children: ReactElement, over: Partial<typeof session> = {}) => (
  <BackProvider>
    <SessionProvider value={{ ...session, ...over }}>{children}</SessionProvider>
  </BackProvider>
);

const SHOPS = [
  { id: 's1', name: 'Shop 1' },
  { id: 's2', name: 'Shop 2' },
];
const tile = {
  programId: 'p1',
  version: 1,
  name: 'Coffee card',
  emblem: 'cup',
  template: 'item_stamp_card',
  input: {
    kind: 'item_quantity',
    scope: 'program',
    fields: ['itemCount'],
    qualifyingItem: 'Cup',
    reuseKey: 'i',
  },
  earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Cup' },
  reward: { kind: 'item', description: 'Free coffee' },
  sharing: 'sharing',
  endsAt: '2027-07-15T19:00:00.000Z',
  timeZone: 'Asia/Beirut',
  status: 'available',
};
function staff({ shops = SHOPS.slice(0, 1), manager = false } = {}) {
  const sales = new FakeSales();
  const collections = new FakeCollections();
  const call: CheckoutCall = async <T,>(method: string, path: string, ...rest: unknown[]) => {
    if (path === '/v1/me/assignments')
      return {
        assignments: shops.map((shop) => ({
          role: 'cashier',
          retailer: { id: 'r1', name: 'Retailer B' },
          shop,
        })),
      } as T;
    if (path.endsWith('/shift')) return { capabilities: manager ? ['sale.void_any_unsettled'] : [] } as T;
    if (path.endsWith('/program-tiles'))
      return {
        shop: shops.find(({ id }) => path.includes(`/${id}/`)),
        operationalStatus: 'active',
        tiles: [tile],
      } as T;
    if (path.includes('reward-collections'))
      return collections.call(method, path, ...(rest as [])) as Promise<T>;
    return sales.call(method, path, ...(rest as [])) as Promise<T>;
  };
  const wired = wire(call);
  const view = (locale: Locale = 'en', over: Partial<typeof session> = {}) =>
    signedIn(<CashierTiles locale={locale} call={wired.call} />, over);
  return { sales, collections, view, spoil: wired.spoil, left: wired.left };
}
const NEW = /^New purchase: Coffee card\./;
const VERIFY = 'Verify reward';
const CUPS = /Number of Cup/;
const CODE = 'Customer’s collection code';
const QUESTION = 'Discard changes?';
const tiles = () => screen.findByRole('header', { name: 'New purchase' });
/** From the details to the QR: what is sent was shown once more before. */
const generate = async () => {
  await press('Review purchase');
  await press('Generate QR');
};
const qrShown = () => screen.findByText('Sale ABCD2345');
/** The reviewed purchase is still on screen as it was sent, with nothing left to type into. */
const keptAsSent = (cups: string) => {
  expect(screen.getByText(`Number of Cup: ${cups}`)).toBeTruthy();
  expect(screen.queryByLabelText(CUPS)).toBeNull();
};
const reviewExits = async () => {
  await headerBack();
  await phoneBack();
  await press('Change details');
};
const questions = () => screen.queryAllByText(QUESTION);

describe('an unanswered purchase (MDA-056)', () => {
  it.each(['before', 'after'] as const)(
    'lost %s it was recorded: every control keeps it, and one purchase results',
    async (when) => {
      const { sales, view } = staff();
      await render(view());
      await press(NEW);
      await type(CUPS, '2');
      sales.fail('create', when);
      await generate();
      await screen.findByText(/nothing is recorded twice/);
      for (let round = 0; round < 2; round += 1) {
        await reviewExits();
        await background();
      }
      keptAsSent('2');
      expect(screen.getByText('No receipt recorded')).toBeTruthy();
      expect(questions()).toHaveLength(0);
      expect(button('Change details').props).toMatchObject({
        accessibilityState: { disabled: true },
        accessibilityHint: t('en', 'app.back.held'),
      });
      expect(sales.writes).toBe(1);
      await press('Try again');
      await qrShown();
      expect(new Set(sales.keys('create')).size).toBe(1);
      expect(sales.effects.filter((effect) => effect.startsWith('create'))).toEqual([`create ${saleId(1)}`]);
    },
  );

  it('while it is sent, every control keeps it; its answer opens the sale once', async () => {
    const { sales, view } = staff();
    await render(view());
    await press(NEW);
    await type(CUPS, '2');
    const held = sales.hold('create');
    await generate();
    await held.reached;
    await reviewExits();
    await press('Generate QR');
    keptAsSent('2');
    await act(async () => held.release());
    await qrShown();
    expect(sales.effects).toEqual([`create ${saleId(1)}`]);
    expect(sales.writes).toBe(1);
  });

  it('refused: the fields and the exits work again', async () => {
    const { sales, view } = staff();
    await render(view());
    await press(NEW);
    await type(CUPS, '2');
    sales.fail('create', { code: 'offer_unavailable', status: 409 });
    await generate();
    await screen.findByRole('alert');
    await press('Change details');
    await type(CUPS, '');
    expect(valueOf(CUPS)).toBe('');
    await leaveButton();
    await tiles();
    expect(sales.effects).toEqual([]);
  });

  it('a correction keeps its sale and its details through every control', async () => {
    const { sales, view } = staff();
    await render(view());
    await press(NEW);
    await type(CUPS, '2');
    await generate();
    await press('Edit');
    await type(CUPS, '4');
    sales.fail('qr', 'after');
    await generate();
    await screen.findByText(/nothing is recorded twice/);
    await reviewExits();
    keptAsSent('4');
    expect(sales.keys('qr')).toHaveLength(1);
    await press('Try again');
    await qrShown();
    expect(sales.keys('qr')[1]).toBe(sales.keys('qr')[0]);
    expect(sales.effects.slice(0, 3)).toEqual([
      `create ${saleId(1)}`,
      `edit ${saleId(1)}`,
      `qr ${saleId(1)}`,
    ]);
    expect(sales.sales.size).toBe(1);
  });

  it('a lost Edit answer leaves a way to correct the sale', async () => {
    const { sales, view } = staff();
    await render(view());
    await press(NEW);
    await type(CUPS, '2');
    await generate();
    sales.fail('edit', 'after');
    await press('Edit');
    await press('Edit');
    expect(valueOf(CUPS)).toBe('2');
    expect(sales.keys('edit')).toHaveLength(1);
  });

  it('a payment keeps its identity through shift close and a shop change', async () => {
    const { sales, view } = staff({ shops: SHOPS, manager: true });
    sales.add({ status: 'approved', offerStatus: 'approved', version: 4 });
    await render(view());
    await press('Shop 1, Retailer B · Cashier');
    const openSale = async () => {
      await press('Shift close');
      await fireEvent.press(await screen.findByText('Sale ABCD2345'));
    };
    await openSale();
    sales.fail('confirm-paid', 'before');
    await press('Confirm paid');
    await screen.findByText('Settlement pending');
    await press('Back to shift close');
    await leaveButton();
    for (const shop of ['Shop 2', 'Shop 1']) {
      await press('Change shop');
      await press(`${shop}, Retailer B · Cashier`);
      await tiles();
      expect(screen.getByText(shop)).toBeTruthy();
    }
    await openSale();
    await screen.findByText('Settlement pending');
    await press('Try again');
    await screen.findByText(t('en', 'checkout.status.settled'));
    expect(new Set(sales.keys('confirm-paid')).size).toBe(1);
    expect(sales.effects).toEqual([`confirm-paid ${saleId(1)}`]);
  });
});

describe('an unanswered reward command (MDA-057)', () => {
  const verifying = async () => {
    const setup = staff();
    await render(setup.view());
    await press(VERIFY);
    await type(CODE, 'ABCDEF');
    return setup;
  };

  it.each(['before', 'after'] as const)(
    'a verification lost %s it was recorded: every control keeps it, and one reservation results',
    async (when) => {
      const { collections } = await verifying();
      collections.fail('verify', when);
      await press('Verify');
      await screen.findByText(/nothing is recorded twice/);
      await everyExit();
      await type(CODE, 'ZZZZZZ');
      await background();
      expect(valueOf(CODE)).toBe('ABCDEF');
      expect(collections.requests).toHaveLength(1);
      await press('Try again');
      await screen.findByRole('header', { name: 'Hand over: Free coffee' });
      expect(new Set(collections.keys('verify')).size).toBe(1);
      expect(collections.effects).toEqual(['verify']);
    },
  );

  it('while it is sent, every control keeps it', async () => {
    const { collections } = await verifying();
    const held = collections.hold('verify');
    await press('Verify');
    await held.reached;
    await everyExit();
    expect(valueOf(CODE)).toBe('ABCDEF');
    await act(async () => held.release());
    await screen.findByRole('header', { name: 'Hand over: Free coffee' });
    expect(collections.effects).toEqual(['verify']);
  });

  it('a refused code may be left without a question', async () => {
    const { collections } = await verifying();
    collections.codes.clear();
    await press('Verify');
    await screen.findByRole('alert');
    await leaveButton();
    await tiles();
  });

  it('a reserved reward is left by cancelling it, never by leaving', async () => {
    const { collections } = await verifying();
    await press('Verify');
    await screen.findByRole('header', { name: 'Hand over: Free coffee' });
    await everyExit();
    expect(questions()).toHaveLength(0);
    await press('Hand over and show QR');
    await screen.findByText(t('en', 'cashierReward.qr.title'));
    await everyExit();
    expect(screen.getByRole('header', { name: 'Hand over: Free coffee' })).toBeTruthy();
    expect(collections.effects).toEqual(['verify', 'qr']);
    await press('Cancel collection');
    await screen.findByText(t('en', 'cashierReward.cancelled'));
    await leaveButton();
    await tiles();
    expect(collections.effects).toEqual(['verify', 'qr', 'cancel']);
  });

  it('a lost QR answer: only the same request can be sent until the server answers', async () => {
    const { collections } = await verifying();
    await press('Verify');
    collections.fail('qr', 'after');
    await press('Hand over and show QR');
    await screen.findByText(/nothing is recorded twice/);
    await everyExit();
    await press('Cancel collection');
    expect(collections.effects).toEqual(['verify', 'qr']);
    await press('Try again');
    await screen.findByText(t('en', 'cashierReward.qr.lost'));
    await press('Show a fresh QR');
    await screen.findByText(t('en', 'cashierReward.qr.title'));
    expect(collections.effects).toEqual(['verify', 'qr', 'qr']);
  });
});

const foreignSale = alteredSale({ shopId: 's2', reference: 'WXYZ2345' });
const foreignConfirmed = altered((body) => ({
  ...body,
  shopId: 's2',
  status: 'confirmed',
  endReason: 'customer_confirmed',
  qrExpiresAt: null,
}));
const qrs = () => screen.queryAllByLabelText(/QR code/);

describe('a successful answer that cannot be used (decisions 65B and 65C)', () => {
  const SPOILS = [
    ...UNREADABLE.filter(([name]) => ['an empty body', 'an empty object', 'JSON cut off'].includes(name)),
    ['a sale that cannot be drawn', alteredSale({ credits: null, status: 'paid' })],
    ['a sale of another shop', foreignSale],
    ['an issued sale that releases the cashier', contradictory],
    ...BAD_LINKS.slice(0, 3),
    ...MISREAD_LINKS,
  ] as typeof UNREADABLE;

  it.each(SPOILS)('a purchase answered with %s: every control keeps it', async (_, bad) => {
    const { sales, view, spoil } = staff();
    const shown = await render(view());
    await press(NEW);
    await type(CUPS, '2');
    spoil('/sales', bad, { times: 2 });
    await generate();
    for (let round = 0; round < 2; round += 1) {
      await screen.findByText(/nothing is recorded twice/);
      await reviewExits();
      await background();
      keptAsSent('2');
      expect(questions()).toHaveLength(0);
      expect(qrs()).toHaveLength(0);
      expect(screen.queryByText(/WXYZ2345/)).toBeNull();
      expect(button('Change details').props).toMatchObject({ accessibilityState: { disabled: true } });
      if (round === 0) await press('Try again');
    }
    await shown.rerender(view('ar'));
    expect(screen.getByText(/ولا يُسجَّل شيء مرتين/)).toBeTruthy();
    await shown.rerender(view());
    await press('Try again');
    await qrShown();
    expect(sales.keys('create')).toHaveLength(3);
    expect(new Set(sales.keys('create')).size).toBe(1);
    expect(sales.effects.filter((effect) => effect.startsWith('create'))).toHaveLength(1);
    expect(qrs()).toHaveLength(1);
  });

  it.each([
    ['another shop', foreignSale],
    ['a release that contradicts it', contradictory],
  ] as [string, Spoil][])('a sale waiting for its scan, read with %s: it cannot be left', async (_, bad) => {
    const { sales, view, spoil, left } = staff();
    await render(view());
    await press(NEW);
    await type(CUPS, '2');
    await generate();
    await qrShown();
    spoil(`/${saleId(1)}`, bad, { method: 'GET' });
    await background();
    expect(left()).toBe(0);
    clock += BACK_REPEAT_MS;
    for (const name of ['Back', 'Back to programs', 'Done', 'Next customer']) {
      const control = screen.queryByRole('button', { name });
      if (control) await fireEvent.press(control);
    }
    await phoneBack();
    expect(screen.getByText('Sale ABCD2345')).toBeTruthy();
    expect(qrs()).toHaveLength(1);
    // The scan releases it, and the cashier is back at the programs (D88-F02).
    sales.change(saleId(1), { status: 'scanned' });
    await background();
    await tiles();
    expect(screen.getByText(/Sale ABCD2345 was scanned/)).toBeTruthy();
    expect(sales.effects).toEqual([`create ${saleId(1)}`]);
  });

  it('a payment answered by another shop is pending, and its Try again is the same payment', async () => {
    const { sales, view, spoil } = staff({ manager: true });
    sales.add({ status: 'approved', version: 4 });
    await render(view());
    await press('Shift close');
    spoil(`/${saleId(1)}`, foreignSale, { method: 'GET' });
    await fireEvent.press(await screen.findByText('Sale ABCD2345'));
    await screen.findByRole('alert');
    expect(screen.queryByText(/WXYZ2345/)).toBeNull();
    await fireEvent.press(screen.getByText('Sale ABCD2345'));
    spoil('/confirm-paid', foreignSale);
    spoil(`/${saleId(1)}`, foreignSale, { method: 'GET' });
    await press('Confirm paid');
    await screen.findByText('Settlement pending');
    expect(screen.queryByText(t('en', 'checkout.status.settled'))).toBeNull();
    expect(screen.queryByText(/WXYZ2345/)).toBeNull();
    await press('Try again');
    await screen.findByText(t('en', 'checkout.status.settled'));
    expect(sales.keys('confirm-paid')).toHaveLength(2);
    expect(new Set(sales.keys('confirm-paid')).size).toBe(1);
    expect(sales.effects).toEqual([`confirm-paid ${saleId(1)}`]);
  });

  it.each([...BAD_LINKS.slice(0, 3), ...MISREAD_LINKS])(
    'a reward QR with %s is never drawn; a fresh one is',
    async (_, bad) => {
      const { collections, view, spoil } = staff();
      await render(view());
      await press(VERIFY);
      await type(CODE, 'ABCDEF');
      await press('Verify');
      spoil('/qr', bad);
      await press('Hand over and show QR');
      await screen.findByText(/nothing is recorded twice/);
      expect(qrs()).toHaveLength(0);
      await everyExit();
      expect(screen.getByRole('header', { name: 'Hand over: Free coffee' })).toBeTruthy();
      await press('Try again');
      await screen.findByText(t('en', 'cashierReward.qr.lost'));
      expect(qrs()).toHaveLength(0);
      await press('Show a fresh QR');
      await screen.findByText(t('en', 'cashierReward.qr.title'));
      expect(qrs()).toHaveLength(1);
      expect(collections.keys('qr')[0]).toBe(collections.keys('qr')[1]);
      expect(collections.effects).toEqual(['verify', 'qr', 'qr']);
    },
  );

  it('a payment: Settlement pending, never paid, until a valid read says so', async () => {
    const { sales, view, spoil } = staff({ manager: true });
    sales.add({ status: 'approved', offerStatus: 'approved', version: 4 });
    await render(view());
    await press('Shift close');
    await fireEvent.press(await screen.findByText('Sale ABCD2345'));
    spoil('/confirm-paid', () => '');
    spoil(`/${saleId(1)}`, () => '{}', { method: 'GET' });
    await press('Confirm paid');
    await screen.findByText('Settlement pending');
    expect(screen.queryByText(t('en', 'checkout.status.settled'))).toBeNull();
    await background();
    await screen.findByText(t('en', 'checkout.status.settled'));
    expect(sales.effects).toEqual([`confirm-paid ${saleId(1)}`]);
  });

  it.each([
    ['en', 'an empty object', () => '{}'],
    ['ar', 'an empty object', () => '{}'],
    ['en', 'another shop’s confirmation', foreignConfirmed],
    ['ar', 'another shop’s confirmation', foreignConfirmed],
  ] as [Locale, string, Spoil][])(
    'polls of a collection, in %s, with %s: the reward and every control stay',
    async (locale, _, bad) => {
      // Every two seconds with a QR, and when a reservation ends; no other timer waits as long.
      const isPoll = (ms = 0) => ms === 2_000 || ms > 500_000;
      const polls: (() => void)[] = [];
      const real = globalThis.setTimeout;
      jest.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => {
        if (!isPoll(ms)) return real(run, ms);
        polls.push(run);
        return 0;
      }) as never);
      const { collections, view, spoil, left } = staff();
      const shown = await render(view());
      await press(VERIFY);
      await type(CODE, 'ABCDEF');
      await press('Verify');
      collections.fail('qr', 'after');
      await press('Hand over and show QR');
      await shown.rerender(view(locale));
      const uncertain = locale === 'en' ? /nothing is recorded twice/ : /ولا يُسجَّل شيء مرتين/;
      await screen.findByText(uncertain);
      const poll = async () => act(async () => polls.pop()?.());
      const exits = [t(locale, 'cashierReward.done'), locale === 'en' ? 'Back' : 'رجوع'];
      spoil(`/${collections.attempt?.attemptId}`, bad, { method: 'GET', times: 2 });
      for (let round = 0; round < 2; round += 1) {
        await poll();
        for (const name of exits) {
          clock += BACK_REPEAT_MS;
          await press(name);
        }
        await phoneBack();
        expect(screen.getByText(uncertain)).toBeTruthy();
        expect(screen.getByRole('header', { name: /Free coffee/ })).toBeTruthy();
        expect(screen.queryByText(t(locale, 'cashierReward.confirmed'))).toBeNull();
        expect(button(exits[0] as string).props).toMatchObject({ accessibilityState: { disabled: true } });
      }
      expect(left()).toBe(0);
      await press(t(locale, 'signIn.retry'));
      await screen.findByText(t(locale, 'cashierReward.qr.lost'));
      await press(t(locale, 'cashierReward.qr.reissue'));
      await screen.findByText(t(locale, 'cashierReward.qr.title'));
      collections.change({ status: 'confirmed', qrExpiresAt: null });
      await poll();
      await screen.findByText(t(locale, 'cashierReward.confirmed'));
      expect(collections.effects).toEqual(['verify', 'qr', 'qr']);
      expect(collections.keys('qr')[0]).toBe(collections.keys('qr')[1]);
    },
  );
});

describe('unsaved input (D5)', () => {
  const typed = async (locale: Locale = 'en', over: Partial<typeof session> = {}) => {
    const setup = staff();
    const shown = await render(setup.view(locale, over));
    await press(NEW);
    await type(CUPS, '2');
    return { ...setup, shown };
  };

  it.each(EXITS)('an untouched purchase is left at once, by %s', async (_, exit) => {
    const { view } = staff();
    await render(view());
    await press(NEW);
    await screen.findByLabelText(CUPS);
    await exit();
    await tiles();
    expect(questions()).toHaveLength(0);
  });

  it.each(EXITS)(
    'a typed one is asked about, by %s: continue keeps it, discard leaves once',
    async (_, exit) => {
      const { sales } = await typed();
      await exit();
      expect(questions()).toHaveLength(1);
      expect(screen.getByText('You have unsaved changes. If you leave now, they will be lost.')).toBeTruthy();
      await press('Continue editing');
      expect(questions()).toHaveLength(0);
      expect(valueOf(CUPS)).toBe('2');
      await exit();
      await press('Discard changes');
      await tiles();
      expect(questions()).toHaveLength(0);
      expect(sales.writes).toBe(0);
      // Nothing of it is left in the next purchase.
      await press(NEW);
      await screen.findByLabelText(CUPS);
      expect(valueOf(CUPS)).toBe('');
    },
  );

  it('typed and taken back is not a change', async () => {
    await typed();
    await type(CUPS, '');
    await leaveButton();
    await tiles();
  });

  it('repeated presses ask once, never answer, and an answer counts once', async () => {
    await typed();
    const leave = button('Back to programs');
    await fireEvent.press(leave);
    await fireEvent.press(leave);
    expect(questions()).toHaveLength(1);
    const twice = button('Discard changes');
    await act(async () => {
      void fireEvent.press(twice);
      void fireEvent.press(twice);
    });
    await tiles();
    expect(questions()).toHaveLength(0);
  });

  it('the phone’s Back answers "continue", and a hurried second press answers nothing', async () => {
    await typed();
    await phoneBack();
    expect(questions()).toHaveLength(1);
    // The platform gives Back to the dialog's window: both ways lead to the same rule.
    const request = () => fireEvent(screen.getByText(QUESTION), 'requestClose');
    clock += BACK_REPEAT_MS - 1;
    await request();
    await phoneBack({ after: 0 });
    expect(questions()).toHaveLength(1);
    clock += BACK_REPEAT_MS;
    await request();
    expect(questions()).toHaveLength(0);
    expect(valueOf(CUPS)).toBe('2');
    await phoneBack();
    await phoneBack();
    expect(questions()).toHaveLength(0);
    expect(valueOf(CUPS)).toBe('2');
  });

  it('it closes the keyboard, and follows the language without losing the input', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    const { shown, view } = await typed();
    await leaveButton();
    expect(dismiss).toHaveBeenCalledTimes(1);
    await shown.rerender(view('ar'));
    expect(screen.getByText('هل تريد تجاهل التغييرات؟')).toBeTruthy();
    await press('متابعة التعديل');
    expect(screen.getByDisplayValue('2')).toBeTruthy();
  });

  it('it ends with its screen: signing out asks nothing, and the next person sees no question', async () => {
    const onSignOut = jest.fn();
    const { shown } = await typed('en', { onSignOut });
    await press('Sign out');
    expect(onSignOut).toHaveBeenCalledTimes(1);
    await leaveButton();
    expect(questions()).toHaveLength(1);
    await shown.unmount();
    await render(staff().view());
    await tiles();
    expect(questions()).toHaveLength(0);
  });

  it('a correction: only a change to the sale is asked about', async () => {
    const { sales } = await typed();
    await generate();
    await press('Edit');
    await type(CUPS, '3');
    await leaveButton();
    await press('Continue editing');
    await type(CUPS, '2');
    await leaveButton();
    await tiles();
    expect(sales.effects).toEqual([`create ${saleId(1)}`, `edit ${saleId(1)}`]);
  });

  it('a payment’s receipt: asked about, until the sale is settled elsewhere', async () => {
    const { sales, view } = staff({ manager: true });
    sales.add({ status: 'approved', offerStatus: 'approved', version: 4 });
    await render(view());
    await press('Shift close');
    await fireEvent.press(await screen.findByText('Sale ABCD2345'));
    await type('POS receipt reference', 'R-1');
    await phoneBack();
    expect(questions()).toHaveLength(1);
    // The question never outlives what it asks about.
    sales.change(saleId(1), { status: 'settled' });
    await background();
    await screen.findByText(t('en', 'checkout.status.settled'));
    expect(questions()).toHaveLength(0);
    await press('Back to shift close');
    await screen.findByRole('header', { name: 'Shift close' });
    expect(sales.effects).toEqual([]);
  });

  it('a note about a handover', async () => {
    const { collections, view } = staff();
    await render(view());
    await press(VERIFY);
    await type(CODE, 'ABCDEF');
    collections.fail('qr', { code: 'x', status: 409 });
    await press('Verify');
    collections.change({ status: 'expired', endReason: 'qr_expired', canReissue: true });
    await press('Hand over and show QR');
    await type('Note for the manager (optional)', 'Left at 5');
    await leaveButton();
    await press('Continue editing');
    expect(valueOf('Note for the manager (optional)')).toBe('Left at 5');
    await leaveButton();
    await press('Discard changes');
    await tiles();
    expect(collections.effects).toEqual(['verify']);
  });

  it('a customer’s report: asked about when written, not when it is kept or safely sent', async () => {
    const reward = {
      id: 'r1',
      programId: 'p1',
      programName: 'Coffee card',
      description: 'Free coffee',
      kind: 'item',
      percent: null,
      amountMinor: null,
      currency: null,
      state: 'available',
      earnedAt: NOW,
      deadline: '2027-12-31T20:00:00.000Z',
      individualDeadline: null,
      extendedUntil: null,
      timeZone: 'Asia/Beirut',
      collectedAt: null,
      handoverPending: false,
      handover: null,
      complaint: null,
      shops: [{ id: 's1', name: 'Shop 1' }],
      cases: [],
      collectedShop: null,
      serverTime: NOW,
    };
    let posts = 0;
    const call: CheckoutCall = async <T,>(method: string, path: string) => {
      if (method === 'POST') {
        posts += 1;
        throw { code: 'network' };
      }
      if (path.startsWith('/v1/me/wallet')) return walletOf([reward]) as T;
      return reward as T;
    };
    await render(signedIn(<CustomerHome locale="en" call={call} />));
    await fireEvent.press(await screen.findByText(/Free coffee/));
    const open = () => press(t('en', 'pickup.refusal'));
    const onReward = () => screen.findByRole('button', { name: t('en', 'pickup.refusal') });
    const words = t('en', 'report.form.text');
    await open();
    await screen.findByLabelText(words);
    await headerBack();
    await onReward();
    await open();
    await type(words, 'Refused at the till');
    await phoneBack();
    await press('Continue editing');
    expect(valueOf(words)).toBe('Refused at the till');
    await press(t('en', 'report.form.send'));
    await screen.findByText(t('en', 'report.form.held'));
    // Sent and unanswered: it is kept as it was sent, so leaving loses nothing.
    await phoneBack();
    await onReward();
    expect(questions()).toHaveLength(0);
    await open();
    expect(valueOf(words)).toBe('Refused at the till');
    expect(posts).toBe(1);
  });
});
