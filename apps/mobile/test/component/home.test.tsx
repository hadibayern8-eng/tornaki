import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, StyleSheet } from 'react-native';
import { t, type Locale } from '@tornaki/i18n';
import { SessionProvider } from '../../src/AppScreen';
import { CustomerHome } from '../../src/CustomerHome';
import { SEEN_PATH } from '../../src/notices/notice-mark';
import { BackProvider } from '../../src/ui';
import { color } from '../../src/ui/theme';
import { CURRENT, NOW, card, cardsApi, detail, earned, rewardPage, wallet } from '../support/cards';
import { HISTORY, historyPage } from '../support/history';
import { NOTICES, marked } from '../support/notices';

/**
 * Home as rendered (owner decision 87, Stage C8; Astra CUS-05-013): each state in both languages, what a screen
 * reader hears, and that nothing unknown is said. The rules: home-content and home tests. Synthetic data only.
 */
const mockTime = { now: 0 };
jest.mock('../../src/clocks', () => ({ readClocks: () => ({ steady: mockTime.now, wall: mockTime.now }) }));
const appState = jest.spyOn(AppState, 'addEventListener');
beforeEach(() => {
  mockTime.now = Date.parse(NOW);
  appState.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
});

const LOCALES = ['en', 'ar'] as const;
const DOWN = { fail: { code: 'network' } };
const program = (id: string) => `/v1/me/programs/${id}`;
const COFFEE = card('coffee');
const BOOKS = card('books', { name: 'Book card', brand: 'Harbor Pages', balance: 10, completed: true });
const ready = (over = {}) => earned('books', { id: 'r1', description: 'Free bookmark', ...over });

async function show(
  answers: Parameters<typeof cardsApi>[0],
  locale: Locale = 'en',
  name: string | null = 'Maya',
) {
  const api = cardsApi({
    [CURRENT]: wallet([COFFEE]),
    [program('coffee')]: detail(COFFEE),
    [NOTICES]: marked(0, 0),
    [HISTORY]: historyPage([]),
    ...answers,
  });
  const session = { name, busy: false, onLanguage: () => {}, onSignOut: () => {} };
  const view = (language: Locale) => (
    <SessionProvider value={session}>
      <BackProvider>
        <CustomerHome locale={language} call={api.call} />
      </BackProvider>
    </SessionProvider>
  );
  const { rerender, unmount } = await render(view(locale));
  await act(async () => {});
  return { api, unmount, speak: (language: Locale) => rerender(view(language)) };
}
const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await act(async () => {});
};
const plain = (value: string) => value.replace(/[\u2060\u2066\u2068\u2069\u200e]/g, '');
const texts = () =>
  plain(
    screen
      .queryAllByText(/./)
      .map(({ children }) => children.join(''))
      .join(' | '),
  );
const labels = () =>
  screen.getAllByRole('button').map(({ props }) => plain(String(props.accessibilityLabel ?? '')));

describe.each(LOCALES)('Home (%s)', (locale) => {
  const text = (key: Parameters<typeof t>[1], params?: Record<string, string>) =>
    plain(t(locale, key, params));

  it('greets, tells the next reward and what is ready, and leads to each', async () => {
    await show({ [CURRENT]: wallet([COFFEE, BOOKS], [ready()]) }, locale);
    expect(texts()).toContain(text('home.hello', { name: 'Maya' }));
    expect(screen.getByRole('header', { name: t(locale, 'home.next') })).toBeTruthy();
    const left =
      locale === 'en' ? '3 stamps left for Free coffee' : 'المتبقي: 3 أختام للحصول على Free coffee';
    const [bell, history, reward, next, last] = labels();
    expect([bell, history]).toEqual([text('notices.title'), text('customer.tab.history')]);
    expect(reward).toMatch(/^Free bookmark, Harbor Pages, /);
    expect(reward).toContain(
      locale === 'en' ? 'Ready for pickup until 31 Dec 2026, 22:00' : 'جاهزة للاستلام حتى',
    );
    expect(next).toMatch(/^Coffee card/);
    expect(next).toContain(left);
    expect(last).toBe(`${text('home.wallet')}, ${text('home.wallet.body')}`);
    // Only a ready reward has the apricot surface.
    const style = StyleSheet.flatten(screen.getByRole('button', { name: /^Free bookmark/ }).props.style);
    expect(style.backgroundColor).toBe(color['reward.earned.background']);
    // How it stands is as easy to read there as its name (decision 87A, C8-03).
    const status = screen.getByText(locale === 'en' ? /^Ready for pickup until/ : /^جاهزة للاستلام حتى/);
    expect(StyleSheet.flatten(status.props.style).color).toBe(color['reward.earned.text']);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(texts()).not.toMatch(/Discover|Scan purchase|اكتشف/);
  });

  it('without a name it greets all the same; no card: how it begins, and nobody is called new', async () => {
    await show({ [CURRENT]: wallet([]) }, locale, null);
    expect(texts()).toContain(text('home.hello.any'));
    expect(screen.getByRole('header', { name: t(locale, 'home.empty.title') })).toBeTruthy();
    expect(texts()).toContain(
      locale === 'en'
        ? 'Scan the QR code at checkout with your phone’s camera to start earning rewards.'
        : 'امسح رمز QR عند الدفع باستخدام كاميرا هاتفك لتبدأ بجمع المكافآت.',
    );
    expect(texts()).not.toContain(text('home.next'));
  });

  it('while loading, and when that fails: neither empty nor new, and a way out', async () => {
    const { api } = await show({ [CURRENT]: DOWN }, locale);
    expect(screen.getByRole('header', { name: t(locale, 'home.failed.title') })).toBeTruthy();
    expect(screen.queryByText(t(locale, 'home.empty.title'))).toBeNull();
    const release = api.hold(CURRENT);
    api.answers[CURRENT] = wallet([COFFEE]);
    await press(t(locale, 'signIn.retry'));
    expect(screen.getByLabelText(t(locale, 'home.loading'))).toBeTruthy();
    expect(screen.queryByText(t(locale, 'home.empty.title'))).toBeNull();
    await act(async () => release());
    expect(screen.getByText('Coffee card')).toBeTruthy();
  });

  it('a failed refresh keeps everything, under a warning with the time of the last one', async () => {
    const { api } = await show({ [CURRENT]: wallet([COFFEE, BOOKS], [ready()]) }, locale);
    api.answers[CURRENT] = DOWN;
    await press(t(locale, 'wallet.refresh'));
    expect(screen.getByRole('header', { name: t(locale, 'card.stale.offline') })).toBeTruthy();
    expect(texts()).toContain(text('home.updated', { date: '' }).trim());
    expect(texts()).toMatch(/2026/);
    expect(screen.getByText('Coffee card')).toBeTruthy();
    expect(screen.getByText('Free bookmark')).toBeTruthy();
    // What was read before is not called next, and nothing says that cards are missing (decision 87A, C8-01).
    expect(screen.queryByRole('header', { name: t(locale, 'home.next') })).toBeNull();
    expect(screen.getByRole('header', { name: t(locale, 'home.progress') })).toBeTruthy();
    expect(labels()).toContain(`${text('home.wallet')}, ${text('home.wallet.body')}`);
    api.answers[CURRENT] = wallet([COFFEE]);
    await press(t(locale, 'signIn.retry'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('header', { name: t(locale, 'home.next') })).toBeTruthy();
  });

  it('a place refused after the first page: the progress under the warning, until all is read', async () => {
    const place = 'wallet-current.00000000-0000-4000-8000-0000000000a1';
    const path = `${CURRENT}&cursor=${place}`;
    const { api } = await show(
      {
        [CURRENT]: wallet([COFFEE], [], place),
        [path]: { fail: { code: 'invalid_request', status: 400 } },
      },
      locale,
    );
    expect(screen.getByRole('header', { name: t(locale, 'card.stale.error') })).toBeTruthy();
    expect(screen.getByRole('header', { name: t(locale, 'home.progress') })).toBeTruthy();
    expect(screen.queryByRole('header', { name: t(locale, 'home.next') })).toBeNull();
    api.answers[path] = wallet([card('lunch', { name: 'Lunch card', balance: 1 })]);
    await press(t(locale, 'signIn.retry'));
    expect(screen.queryByRole('header', { name: t(locale, 'card.stale.error') })).toBeNull();
    expect(screen.getByRole('header', { name: t(locale, 'home.next') })).toBeTruthy();
  });

  it('a question comes first and is no ordinary pickup; neither is a reported or a paused reward', async () => {
    const handover = { reviewId: 'v1', reportedAt: NOW, shop: 'Hamra' };
    const done = (id: string) => card(id, { balance: 10, completed: true });
    await show(
      {
        [CURRENT]: wallet(
          [done('a'), done('b'), done('c')],
          [
            earned('a', { id: 'ra', description: 'Paused one', state: 'paused' }),
            earned('b', {
              id: 'rb',
              description: 'Reported one',
              complaint: { id: 'c', status: 'open', reference: 'X' },
            }),
            earned('c', { id: 'rc', description: 'Asked one', handoverPending: true, handover }),
          ],
        ),
      },
      locale,
    );
    const rows = labels().filter((label) => label.includes(' one, '));
    expect(rows.map((label) => label.split(',')[0])).toEqual(['Asked one', 'Reported one', 'Paused one']);
    expect(rows[0]).toContain(text('card.reward.review'));
    expect(rows[1]).toContain(text('home.reward.reported', { date: '' }).trim().slice(0, 14));
    expect(rows[2]).toContain(text('card.reward.paused'));
    for (const label of ['Asked one', 'Reported one', 'Paused one']) {
      const style = StyleSheet.flatten(
        screen.getByRole('button', { name: new RegExp(`^${label}`) }).props.style,
      );
      expect(style.backgroundColor).toBe(color['surface.card']);
    }
    expect(texts()).not.toContain(text('home.reward.ready', { date: '' }).trim());
  });

  it('a paused program: the progress, and no word that a purchase counts; no red', async () => {
    await show({ [program('coffee')]: detail(COFFEE, { earningOpen: false }) }, locale);
    const shown = texts();
    expect(shown).toContain(text('home.progress'));
    expect(shown).not.toContain(text('home.next'));
    expect(shown).not.toMatch(/left for|المتبقي/);
    expect(shown).toContain(text('program.closed.title'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a program that could not be asked: the same, and that it is not known', async () => {
    await show({ [program('coffee')]: DOWN }, locale);
    const shown = texts();
    expect(shown).toContain(text('home.earning.unknown'));
    expect(shown).not.toContain(text('home.next'));
    expect(shown).not.toMatch(/left for|المتبقي/);
    expect(shown).not.toContain(text('program.closed.title'));
  });

  it('cards missing: no next reward, and the way to the wallet says there are more', async () => {
    const place = 'wallet-current.00000000-0000-4000-8000-0000000000a1';
    const { api } = await show(
      {
        [CURRENT]: wallet([COFFEE], [], place),
        [`${CURRENT}&cursor=${place}`]: DOWN,
      },
      locale,
    );
    expect(texts()).toContain(text('home.more.failed'));
    expect(texts()).not.toContain(text('home.next'));
    expect(texts()).toContain(text('home.wallet.partial'));
    api.answers[`${CURRENT}&cursor=${place}`] = wallet([card('lunch', { name: 'Lunch card', balance: 9 })]);
    api.answers[program('lunch')] = detail(card('lunch', { name: 'Lunch card', balance: 9 }));
    await press(t(locale, 'signIn.retry'));
    expect(texts()).toContain(text('home.next'));
    expect(screen.getByText('Lunch card')).toBeTruthy();
    // One step is left: said as on the page of the program.
    expect(texts()).toContain(text('program.near.title.stamps'));
  });

  it('the bell says in words what the dot shows, opens the notices, and the dot goes once they were shown', async () => {
    const { api } = await show({ [NOTICES]: marked(2, 1), [SEEN_PATH]: undefined }, locale);
    expect(screen.getByTestId('mark')).toBeTruthy();
    api.answers[`PUT ${SEEN_PATH}`] = undefined;
    api.answers[SEEN_PATH] = { arrived: 2, seen: 2 };
    await press(t(locale, 'home.notices.new'));
    expect(screen.getByRole('header', { name: t(locale, 'notices.title') })).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(api.sent.filter((path) => path.startsWith('PUT'))).toEqual([`PUT ${SEEN_PATH}`]);
    await press(t(locale, 'signIn.cancel'));
    expect(screen.getByRole('button', { name: t(locale, 'notices.title') })).toBeTruthy();
    expect(screen.queryByTestId('mark')).toBeNull();
  });
});

it('three rewards at most, the earliest first; the wallet has the others', async () => {
  const until = (day: number) => `2026-12-${day}T20:00:00.000Z`;
  const days = [28, 21, 24, 26];
  await show({
    [CURRENT]: wallet(
      days.map((day) => card(`p${day}`, { balance: 10, completed: true, endsAt: until(day) })),
      days.map((day) =>
        earned(`p${day}`, { id: `r${day}`, description: `Gift ${day}`, deadline: until(day) }),
      ),
    ),
  });
  expect(
    labels()
      .filter((label) => label.startsWith('Gift'))
      .map((label) => label.slice(0, 7)),
  ).toEqual(['Gift 21', 'Gift 24', 'Gift 26']);
  expect(labels()).toContain('Your wallet, More rewards are waiting there');
});

it('Home keeps its place under a reward, a card, the history and the notices', async () => {
  await show({
    [CURRENT]: wallet([COFFEE, BOOKS], [ready({ id: 'r1' })]),
    '/v1/me/rewards/r1': rewardPage(ready({ id: 'r1' })),
  });
  const greeting = screen.getByText('Hello, Maya');
  for (const name of [/^Free bookmark/, /^Coffee card/, 'History', 'Notices']) {
    await press(name);
    expect(screen.queryByRole('header', { name: 'Hello, Maya' })).toBeNull();
    // Still there, silent, and out of reach: so it is found where it was left.
    expect(screen.getByText('Hello, Maya', { includeHiddenElements: true })).toBe(greeting);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 320)));
    await press(/^(Back|Go back)$/);
    expect(screen.getByText('Hello, Maya')).toBe(greeting);
  }
});

it('a deadline that passes while Home is open: the reward is gone, and the server is asked once', async () => {
  const soon = new Date(Date.parse(NOW) + 30_000).toISOString();
  jest.useFakeTimers();
  const { api } = await show({
    [CURRENT]: wallet([COFFEE, { ...BOOKS, endsAt: soon }], [ready({ deadline: soon })]),
  });
  expect(texts()).toContain('Pickup ends today: 10 Dec 2026, 12:00');
  api.sent.length = 0;
  api.answers[CURRENT] = DOWN;
  mockTime.now += 33_000;
  await act(async () => void (await jest.advanceTimersByTimeAsync(33_000)));
  expect(screen.queryByText('Free bookmark')).toBeNull();
  expect(api.sent.filter((path) => path === CURRENT)).toHaveLength(1);
  // It failed, and is not tried again by itself.
  mockTime.now += 600_000;
  await act(async () => void (await jest.advanceTimersByTimeAsync(600_000)));
  expect(api.sent.filter((path) => path === CURRENT)).toHaveLength(1);
});

it('back from the background reads once; a change of language reads nothing and keeps the page', async () => {
  const { api, speak } = await show({});
  api.sent.length = 0;
  await speak('ar');
  expect(screen.getByText('Coffee card')).toBeTruthy();
  expect(api.sent).toEqual([]);
  await act(async () => {
    for (const status of ['background', 'active'] as const)
      for (const [event, listener] of appState.mock.calls) if (event === 'change') listener(status);
  });
  expect(api.sent).toEqual([CURRENT, NOTICES, program('coffee')]);
});
