import { describe, expect, it } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { t, type Locale } from '@tornaki/i18n';
import { CustomerHome } from '../../src/CustomerHome';
import type { ProgramCardView, RewardSummary } from '../../src/customer-flow';
import { customerUi } from '../../src/customer-page';
import { BackProvider } from '../../src/ui';
import { emblemIcon } from '../../src/wallet/program-text';
import { CURRENT, END, PAST, POINTS, VISITS, card, cardsApi, detail, earned, wallet } from '../support/cards';

/**
 * The loyalty cards as rendered (owner decision 66, C1): every kind of card and every state of its
 * program, in both languages, and the wallet left untouched under a program. Synthetic data only.
 */
const COFFEE = card('coffee');
const plain = (text: string) =>
  text.replace(/[\u2066-\u2069\u200e\u200f]/g, '').replace(/[\u00a0\u202f]/g, ' ');
const labels = () =>
  screen.getAllByRole('button').map(({ props }) => plain(String(props.accessibilityLabel ?? '')));
const cardLabel = (name: string) => labels().find((label) => label.startsWith(name));

async function show(answers: Parameters<typeof cardsApi>[0], locale: Locale = 'en') {
  const api = cardsApi(answers);
  const view = (language: Locale) => (
    <BackProvider>
      <CustomerHome locale={language} call={api.call} />
    </BackProvider>
  );
  const { rerender } = await render(view(locale));
  await act(async () => {});
  return { api, speak: (language: Locale) => rerender(view(language)) };
}
const showCard = (program: ProgramCardView, rewards: RewardSummary[] = [], locale: Locale = 'en') =>
  show({ [CURRENT]: wallet([program], rewards) }, locale);
const press = async (name: string | RegExp) => {
  await fireEvent.press(await screen.findByRole('button', { name }));
  await act(async () => {});
};

describe('a card', () => {
  it.each([
    [
      'en',
      COFFEE,
      'Coffee card, Cedar Cup, 7 / 10 stamps, Coffee · 1 stamp, Reward: Free coffee, Ends 31 Dec 2026, 22:00',
    ],
    ['en', VISITS, 'Bakery visits, Cedar Cup, 3 / 5 visits, $5 or more per purchase, Reward: Free croissant'],
    ['en', POINTS, 'Book points, Harbor Pages, 75 / 100 points, 1 point per full $1, Reward: Notebook'],
    ['ar', COFFEE, 'Coffee card، Cedar Cup، 7 من 10 أختام، ختم لكل Coffee، المكافأة: Free coffee'],
    ['ar', VISITS, 'Bakery visits، Cedar Cup، 3 من 5 زيارات، 5 US$ أو أكثر لكل عملية شراء'],
    ['ar', POINTS, 'Book points، Harbor Pages، 75 من 100 نقطة، نقطة لكل 1 US$ كاملة'],
  ] as const)('%s: says its whole content in one sentence', async (locale, program, sentence) => {
    await showCard(program, [], locale);
    const spoken = cardLabel(program.name);
    // The currency symbol's side is the platform's own; the words around it are not.
    expect(spoken?.replace(/[\u2068\u2069]/g, '').replace(/US\$ (\d)/g, '$1 US$')).toContain(sentence);
  });

  it.each([
    [0, 0, 10],
    [7, 7, 3],
    [10, 10, 0],
    // More than the card holds, or less than nothing after a return, never draws outside it.
    [13, 10, 0],
    [-2, 0, 10],
  ])('with %i of 10 stamps draws %i filled and %i empty', async (balance, filled, empty) => {
    await showCard(card('coffee', { balance }));
    expect(screen.queryAllByTestId('stamp-filled')).toHaveLength(filled);
    expect(screen.queryAllByTestId('stamp-empty')).toHaveLength(empty);
  });

  it.each([
    [0, '0%'],
    [250_000, '25%'],
    [1_000_000, '100%'],
    [2_500_000, '100%'],
    [-5, '0%'],
  ])('a long stamp card has one bar, never a drawing per stamp: %i of 1,000,000', async (balance, width) => {
    const earning = { mechanic: 'stamps' as const, threshold: 1_000_000, stampsPerItem: 1 };
    await showCard(card('coffee', { balance, threshold: 1_000_000, earning }));
    expect(screen.queryAllByTestId(/^stamp-/)).toHaveLength(0);
    expect(screen.getByTestId('progress-bar').children[0]).toHaveStyle({ width });
    expect(cardLabel('Coffee card')).toContain('/ 1,000,000 stamps, Qualifying item · 1 stamp');
  });

  it('without a rule (an answer from before decision 66) shows its numbers and nothing invented', async () => {
    await showCard(card('coffee', { earning: undefined }));
    expect(cardLabel('Coffee card')).toMatch(/^Coffee card, Cedar Cup, 7 of 10, Reward: Free coffee, Ends/);
    expect(screen.getByTestId('progress-bar')).toBeTruthy();
  });

  it.each([
    [{}, 'Ready to collect until 31 Dec 2026, 22:00'],
    [{ state: 'paused' as const }, 'Pickup paused'],
    [
      { handover: { reviewId: 'v1', reportedAt: END, shop: 'Hamra' } },
      'Waiting for your answer about the handover',
    ],
    [{ state: 'collected' as const, collectedAt: '2026-12-14T10:00:00.000Z' }, 'Collected 14 Dec 2026'],
    [{ state: 'expired' as const }, 'Pickup expired 31 Dec 2026, 22:00'],
  ])('completed: tells where its reward stands %#', async (over, status) => {
    await showCard(card('coffee', { balance: 10, completed: true }), [earned('coffee', over)]);
    expect(cardLabel('Coffee card')).toContain(`Reward: Free coffee, ${status}`);
  });

  it('uses approved drawings only, the shop for an emblem that has none', () => {
    const emblems = ['cup', 'gift', 'star', 'book', 'bag', 'heart', 'leaf', 'scissors', 'unknown'];
    expect(emblems.map(emblemIcon)).toEqual([
      'cup',
      'gift',
      'star',
      'book',
      ...Array.from({ length: 5 }, () => 'store'),
    ]);
  });
});

describe('the wallet', () => {
  it('loading, then empty: what will appear, and the past programs still at hand', async () => {
    const api = cardsApi({ [CURRENT]: wallet([]) });
    const release = api.hold(CURRENT);
    await render(<CustomerHome locale="en" call={api.call} />);
    expect(screen.getByRole('header', { name: 'Loading your cards' })).toBeTruthy();
    expect(screen.getByText('Checking balances and pickup deadlines.')).toBeTruthy();
    await act(async () => release());
    expect(screen.getByRole('header', { name: 'Your wallet is empty' })).toBeTruthy();
    expect(labels()).toEqual(
      expect.arrayContaining(['History', 'Rewards & past cards, View badges and history']),
    );
  });

  it('a failed first read says why, and Try again reads it', async () => {
    const { api } = await show({ [CURRENT]: { fail: { code: 'network' } } });
    expect(screen.getByRole('header', { name: 'Your cards could not be loaded' })).toBeTruthy();
    api.answers[CURRENT] = wallet([COFFEE]);
    await press('Try again');
    expect(cardLabel('Coffee card')).toBeTruthy();
  });

  it.each([
    [{ code: 'network' }, 'Last saved progress', /Offline\. Reconnect/],
    [{ code: 'internal', status: 500 }, 'Refresh failed', /Previous values may be stale/],
  ])('a failed refresh keeps the cards and warns first %#', async (fail, title, warning) => {
    const { api } = await show({ [CURRENT]: wallet([COFFEE]) });
    api.answers[CURRENT] = { fail };
    await press('Refresh');
    expect(screen.getByRole('header', { name: title })).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent(warning);
    expect(cardLabel('Coffee card')).toBeTruthy();
    api.answers[CURRENT] = wallet([COFFEE]);
    await press('Try again');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a reward ready to collect opens from the wallet itself', async () => {
    const reward = earned('coffee');
    const { api } = await show({
      [CURRENT]: wallet([card('coffee', { balance: 10, completed: true })], [reward]),
      '/v1/me/rewards/reward-coffee': { ...reward, shops: [], cases: [], collectedShop: null },
    });
    expect(screen.getByRole('header', { name: 'Ready to collect' })).toBeTruthy();
    await press(/^Free coffee/);
    expect(api.sent.at(-1)).toBe('/v1/me/rewards/reward-coffee');
    expect(screen.getByRole('button', { name: t('en', 'reward.code.show') })).toBeTruthy();
  });
});

describe('a program', () => {
  const open = async (program: ProgramCardView, answer: unknown, locale: Locale = 'en') => {
    const shown = await show(
      { [CURRENT]: wallet([program]), [`/v1/me/programs/${program.id}`]: answer },
      locale,
    );
    await press(new RegExp(`^${program.name}`));
    return shown;
  };

  it.each(['en', 'ar'] as const)(
    '%s: its terms, reward, dates in its own zone, and shops',
    async (locale) => {
      await open(POINTS, detail(POINTS), locale);
      const text = (key: Parameters<typeof t>[1], params?: Record<string, string>) => t(locale, key, params);
      const ui = customerUi(locale);
      expect(screen.getByRole('header', { name: 'Book points' })).toBeTruthy();
      expect(screen.getByRole('header', { name: text('program.terms') })).toBeTruthy();
      expect(screen.getByText(text('prog.preview.pause'))).toBeTruthy();
      expect(screen.getByText(text('prog.preview.sharing'))).toBeTruthy();
      // December 1, 00:00 in Beirut is still November in UTC.
      expect(
        screen.getByText(new RegExp(` ${ui.day('2026-12-01T10:00:00.000Z', 'Asia/Beirut')} `)),
      ).toBeTruthy();
      expect(screen.getByText(/(22:00|10:00 م).*Asia\/Beirut/)).toBeTruthy();
      expect(labels()).toContain(`${text('program.shops')}, Gemmayzeh${locale === 'ar' ? '،' : ','} Hamra`);
    },
  );

  it.each([
    ['frozen', { earningOpen: false }, {}, ['New earning unavailable']],
    ['extended', { extendedFrom: '2026-12-20T20:00:00.000Z' }, {}, ['More time to finish']],
    ['near', {}, { balance: 9 }, ['One stamp left']],
    ['near but frozen', { earningOpen: false }, { balance: 9 }, ['New earning unavailable']],
    ['incomplete', { earningOpen: false }, { balance: 8, status: 'ended' }, ['Ended at 8 of 10']],
    ['future', { earningOpen: false, startsAt: '2026-12-20T22:00:00.000Z' }, {}, ['Not started yet']],
    ['ordinary', {}, {}, []],
  ] as const)('%s: says so, and only that', async (_, over, program, titles) => {
    const shown = card('coffee', program);
    await open(COFFEE, detail(shown, over));
    const known = ['Coffee card', 'Published terms'];
    const headers = screen.getAllByRole('header').map((node) => String(node.children[0]));
    expect(headers.filter((title) => !known.includes(title))).toEqual(titles);
  });

  it('a discount is told with its value, and a completed program opens its reward', async () => {
    const reward = earned('visits', { kind: 'discount', description: 'Croissant', percent: 50 });
    const { api } = await open(
      VISITS,
      detail(card('visits', { ...VISITS, balance: 5, completed: true }), {
        reward,
        rewardTerms: {
          kind: 'discount',
          description: 'Croissant',
          percent: 50,
          amountMinor: null,
          currency: null,
        },
      }),
    );
    expect(screen.getByText(/^Reward: Croissant \(50%\)\. One reward per customer/)).toBeTruthy();
    await press(/^Croissant \(50%\), Ready to collect/);
    expect(api.sent.at(-1)).toBe('/v1/me/rewards/reward-visits');
  });

  it('while it loads or fails, the card known from the wallet stays; Try again reads it', async () => {
    const { api } = await open(COFFEE, { fail: { code: 'network' } });
    expect(screen.getByRole('header', { name: 'Coffee card' })).toBeTruthy();
    expect(screen.getByRole('alert')).toBeTruthy();
    api.answers['/v1/me/programs/coffee'] = detail(COFFEE);
    await press('Try again');
    expect(screen.getByRole('header', { name: 'Published terms' })).toBeTruthy();
  });

  it('many shops: the first names and how many more, then all of them page by page', async () => {
    const { api } = await open(COFFEE, detail(COFFEE, { shopCount: 21, nextCursor: 'program-shops.s2' }));
    api.answers['/v1/me/programs/coffee/shops?cursor=program-shops.s2'] = {
      shops: [{ id: 's3', name: 'Jbeil' }],
      nextCursor: null,
    };
    await press('Participating shops, Gemmayzeh, Hamra and 19 more');
    expect(screen.getByRole('header', { name: 'Participating shops' })).toBeTruthy();
    await press('Show more');
    expect(screen.getByText('Jbeil')).toBeTruthy();
  });

  it('covers the wallet, which stays mounted and silent under it until the phone’s Back', async () => {
    const { speak } = await open(COFFEE, detail(COFFEE));
    // Hidden from a screen reader, and out of reach.
    expect(screen.queryByRole('header', { name: 'My wallet' })).toBeNull();
    const under = screen.getByText('My wallet', { includeHiddenElements: true });
    expect(screen.queryByRole('tab')).toBeNull();
    await speak('ar');
    expect(screen.getByRole('header', { name: t('ar', 'program.terms') })).toBeTruthy();
    await speak('en');
    await act(async () => void DeviceEventEmitter.emit('hardwareBackPress'));
    await press('Back');
    expect(screen.getByText('My wallet')).toBe(under);
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });
});

it.each(['en', 'ar'] as const)('%s: past programs say what became of each', async (locale) => {
  const past = [
    card('a', { balance: 10, completed: true }),
    card('b', { balance: 10, completed: true, status: 'ended' }),
    card('c', { balance: 8, status: 'ended' }),
  ];
  const rewards = [
    earned('a', { state: 'collected', collectedAt: '2026-12-14T10:00:00.000Z' }),
    earned('b', { state: 'expired' }),
  ];
  await show({ [CURRENT]: wallet([]), [PAST]: wallet(past, rewards) }, locale);
  await press(new RegExp(`^${t(locale, 'card.past')}`));
  const day = (iso: string) => customerUi(locale).day(iso, 'Asia/Beirut');
  const row = (title: string, iso: string) => `${title}, Coffee card · Cedar Cup · ${plain(day(iso))}`;
  expect(labels()).toEqual(
    expect.arrayContaining([
      row(t(locale, 'past.collected', { reward: 'Free coffee' }), '2026-12-14T10:00:00.000Z'),
      row(t(locale, 'past.expired', { reward: 'Free coffee' }), END),
      row(t(locale, 'past.incomplete', { balance: 8, threshold: 10 }), END),
      t(locale, 'past.history'),
    ]),
  );
});
