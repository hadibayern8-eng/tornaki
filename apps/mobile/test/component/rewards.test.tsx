import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { t, type Locale } from '@tornaki/i18n';
import { CustomerHome } from '../../src/CustomerHome';
import type { NoticeView, RewardDetail } from '../../src/customer-flow';
import { BackProvider } from '../../src/ui';
import { CURRENT, NOW, card, cardsApi, detail, earned, rewardPage, wallet } from '../support/cards';

/**
 * The reward page as rendered (owner decision 68, C2): the nine drawn states, what Astra did not draw,
 * and the code when the connection fails, in both languages. Synthetic data only.
 */
const A = '00000000-0000-4000-8000-0000000000a1';
const PAGE = `/v1/me/rewards/${A}`;
const CODE = `${PAGE}/code`;
const FACTS = {
  brand: 'Cedar Cup',
  balance: 10,
  threshold: 10,
  earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee' },
  returnPolicy: 'pause_until_requalified',
} as const;
const page = (over: Partial<RewardDetail> = {}) =>
  rewardPage({ ...earned('coffee', { id: A }), ...FACTS, ...over });
const COFFEE = card('coffee', { balance: 10, completed: true });
const later = (seconds: number) => new Date(Date.parse(NOW) + seconds * 1000).toISOString();
const issued = (over = {}) => ({
  code: 'ABCDE2',
  recovered: false,
  active: true,
  expiresAt: later(600),
  serverTime: NOW,
  ...over,
});
const appState = jest.spyOn(AppState, 'addEventListener');
const plain = (text: string) =>
  text.replace(/[\u2060\u2066-\u2069\u200e\u200f]/g, '').replace(/[\u00a0\u202f]/g, ' ');

/** The texts of the front screen, in order. */
const texts = () => {
  const seen: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (typeof node === 'string') return void seen.push(plain(node));
    const { props, children } = (node ?? {}) as { props?: Record<string, unknown>; children?: unknown };
    if (props?.accessibilityElementsHidden) return;
    walk(children ?? []);
  };
  walk(screen.toJSON());
  return seen.join('\n');
};
const title = (name: string) => screen.getByRole('header', { name });
const press = async (name: string | RegExp) => {
  await fireEvent.press(await screen.findByRole('button', { name }));
  await act(async () => {});
};

async function open(reward: unknown, locale: Locale = 'en', answers: Record<string, unknown> = {}) {
  const api = cardsApi({
    [CURRENT]: wallet([COFFEE], [earned('coffee', { id: A })]),
    [PAGE]: reward,
    [CODE]: issued(),
    '/v1/me/programs/coffee': detail(COFFEE),
    '/v1/me/history': { items: [], nextCursor: null },
    ...answers,
  });
  const view = (language: Locale) => (
    <BackProvider>
      <CustomerHome locale={language} call={api.call} />
    </BackProvider>
  );
  const { rerender } = await render(view(locale));
  await act(async () => {});
  await press(/^Free coffee/);
  return { api, speak: (language: Locale) => rerender(view(language)) };
}

/** The phone's two clocks (owner decision 68A): `mockAsleep` is time its steady clock did not count. */
let mockAsleep = 0;
let mockReadings = 0;
jest.mock('../../src/rewards/code-time', () => ({
  ...(jest.requireActual('../../src/rewards/code-time') as object),
  readClocks: () => {
    mockReadings += 1;
    return { steady: Date.now() - mockAsleep, wall: Date.now() };
  },
}));
/** Someone moves the phone's clock; no time passes. */
const setClock = (ms: number) => {
  mockAsleep += ms;
  jest.setSystemTime(Date.now() + ms);
};
const toApp = async (status: 'active' | 'inactive' | 'background') => {
  await act(async () => {
    for (const [event, listener] of appState.mock.calls) if (event === 'change') listener(status);
  });
};
/** The app leaves the front and comes back. */
const awayAndBack = async () => {
  await toApp('background');
  await toApp('active');
};

const freeze = () => jest.useFakeTimers({ now: Date.parse(NOW), doNotFake: ['performance'] });
afterEach(() => {
  jest.useRealTimers();
  appState.mockClear();
  mockAsleep = 0;
});

const EXTENDED = {
  deadline: '2027-01-07T08:00:00.000Z',
  individualDeadline: '2027-01-07T08:00:00.000Z',
  extendedUntil: '2027-01-07T08:00:00.000Z',
};
const HONORED = { returnPolicy: 'honor_until_deadline', balance: 9 } as const;

describe.each(['en', 'ar'] as const)('the states Astra drew: %s', (locale) => {
  const text = (key: Parameters<typeof t>[1], params = {}) => t(locale, key, params);
  const until =
    locale === 'en' ? 'Collect by 31 Dec 2026, 22:00 · Asia/Beirut' : 'الاستلام حتى 31 كانون الأول 2026';

  it('050: ready, with its shops, its code and a way to report a refusal', async () => {
    await open(page(), locale);
    title(text('pickup.ready.title'));
    expect(texts()).toContain('Cedar Cup');
    expect(texts()).toContain(text('pickup.completed.count', { balance: 10, threshold: 10 }));
    expect(texts()).toContain(until);
    for (const name of [text('pickup.code.show'), text('pickup.refusal')])
      expect(screen.getByRole('button', { name })).toBeTruthy();
    await press(new RegExp(`^${text('pickup.shops')}`));
    title(text('pickup.shops'));
    expect(screen.getByText('Shop 1')).toBeTruthy();
  });

  it('050 expired: closed, never collectable, with the history', async () => {
    await open(page({ state: 'expired', deadline: later(-60) }), locale);
    title(text('pickup.expired.title'));
    expect(screen.getByText(text('pickup.expired.body'))).toBeTruthy();
    expect(screen.queryByTestId('reward-ticket')).toBeNull();
    expect(screen.queryByRole('button', { name: text('pickup.code.show') })).toBeNull();
    await press(text('pickup.expired.history'));
    title(text('record.list.title'));
  });

  it('051 and 087: the code, how long it lasts, and the phone’s own camera explained', async () => {
    freeze();
    await open(page({ brand: 'Harbor Pages', description: 'Free bookmark' }), locale);
    await press(text('pickup.code.show'));
    title(text('pickup.code.title'));
    expect(screen.getByLabelText(text('reward.code.accessible', { code: 'A B C D E 2' }))).toHaveTextContent(
      'ABCDE2',
    );
    expect(texts()).toContain('Harbor Pages');
    expect(texts()).toContain('Free bookmark');
    expect(texts()).toContain(plain(text('reward.code.validFor', { time: '10:00' })));
    expect(screen.getByText(text('pickup.code.next'))).toBeTruthy();
  });

  it('055 and 056: extra time to collect, and its personal code', async () => {
    await open(page(EXTENDED), locale);
    title(text('pickup.extended.title'));
    expect(screen.getByText(text('pickup.extended.body'))).toBeTruthy();
    expect(texts()).toContain(
      locale === 'en' ? 'Collect by 7 Jan 2027, 10:00' : 'الاستلام حتى 7 كانون الثاني 2027',
    );
    freeze();
    await press(text('pickup.code.show'));
    title(text('pickup.code.personal'));
  });

  it('060: paused says what is missing and by when, and shows no way to collect', async () => {
    await open(page({ state: 'paused', balance: 9 }), locale);
    title(text('pickup.paused.title'));
    expect(texts()).toContain(
      locale === 'en'
        ? 'Your progress is now 9 of 10. You need 1 stamp more before 31 Dec 2026, 22:00 (Asia/Beirut)'
        : 'تقدّمك الآن 9 من 10. ينقصك ختم قبل 31 كانون الأول 2026',
    );
    expect(screen.queryByRole('button', { name: text('pickup.code.show') })).toBeNull();
    expect(screen.queryByTestId('reward-ticket')).toBeNull();
    await press(text('pickup.terms'));
    title('Coffee card');
  });

  it('061: honored although progress fell, without a count that is no longer true', async () => {
    await open(page(HONORED), locale);
    title(text('pickup.honored.title'));
    expect(screen.getByText(text('pickup.honored.body'))).toBeTruthy();
    expect(screen.getByText(text('pickup.completed'))).toBeTruthy();
    expect(texts()).not.toMatch(/10 (\/|من) 10/);
    expect(screen.getByRole('button', { name: text('pickup.code.show') })).toBeTruthy();
  });

  it('050 notice: the notice opens the reward itself, and Back returns to the notices', async () => {
    const notice: NoticeView = {
      id: 'n1',
      kind: 'reward_ready',
      deliveredAt: NOW,
      pickupUntil: null,
      timeZone: null,
      complaintReference: null,
      rewardId: A,
    };
    const api = cardsApi({
      [CURRENT]: wallet([COFFEE], []),
      [PAGE]: page(),
      '/v1/me/notices': {
        notices: [notice, { ...notice, id: 'n2', kind: 'reward_paused' }],
        nextCursor: null,
      },
    });
    await render(<CustomerHome locale={locale} call={api.call} />);
    await fireEvent.press(await screen.findByRole('tab', { name: text('customer.tab.notices') }));
    await act(async () => {});
    // Only the notice of a reward that can be collected is a button.
    expect(screen.queryByRole('button', { name: new RegExp(text('notice.reward_paused')) })).toBeNull();
    await press(new RegExp(text('notice.reward_ready')));
    title(text('pickup.notice.title'));
    expect(texts()).toContain(
      locale === 'en' ? 'Collect by 31 Dec 2026, 22:00 (Asia/Beirut).' : 'استلمها قبل 31',
    );
    // It is good news: nothing is announced as an error.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('reward-ticket')).toBeTruthy();
    await press(t(locale, 'common.back'));
    title(text('notices.title'));
  });

  it('054: collected, where and when', async () => {
    await open(
      page({ state: 'collected', collectedAt: '2026-12-14T10:00:00.000Z', collectedShop: 'Gemmayzeh' }),
      locale,
    );
    title(text('pickup.collected.title'));
    expect(texts()).toContain('Gemmayzeh');
    expect(texts()).toContain(
      locale === 'en' ? 'Collected · 14 Dec 2026' : 'تم الاستلام · 14 كانون الأول 2026',
    );
    expect(screen.queryByRole('button', { name: text('pickup.refusal') })).toBeNull();
    await press(text('past.history'));
    title(text('record.list.title'));
  });
});

describe('C2-R02: the words follow the facts', () => {
  const UPHELD = { id: 'c1', status: 'upheld', reference: 'R-1' };
  it.each<[string, Partial<RewardDetail>, string]>([
    ['the honor policy alone', { returnPolicy: 'honor_until_deadline' }, 'You earned a reward'],
    [
      'progress above the target',
      { returnPolicy: 'honor_until_deadline', balance: 12 },
      'You earned a reward',
    ],
    ['below the target, under the pause policy', { balance: 9 }, 'You earned a reward'],
    ['kept open by an upheld report', { ...HONORED, complaint: UPHELD }, 'You earned a reward'],
    [
      'an individual deadline that adds nothing',
      { ...HONORED, individualDeadline: '2026-12-20T08:00:00.000Z' },
      'You earned a reward',
    ],
    ['extended after an upheld report', { ...EXTENDED, ...HONORED, complaint: UPHELD }, 'Pickup only'],
    ['kept by the policy after progress fell', HONORED, 'Reward honored'],
  ])('%s', async (_name, over, expected) => {
    await open(page(over));
    title(expected);
    expect(screen.getByRole('button', { name: 'Show pickup code' })).toBeTruthy();
  });

  it('an API from before decision 68: no brand, no count, nothing guessed', async () => {
    await open(rewardPage(earned('coffee', { id: A })));
    title('You earned a reward');
    const ticket = within(screen.getByTestId('reward-ticket'));
    expect(ticket.getByText('Coffee card')).toBeTruthy();
    expect(ticket.getByText('Completed')).toBeTruthy();
  });

  it.each<[string, Partial<RewardDetail>, RegExp]>([
    [
      'an API from before',
      { balance: undefined, threshold: undefined, earning: undefined },
      /cannot be collected now/,
    ],
    [
      'an individual deadline',
      { ...EXTENDED, balance: 8 },
      /You need 2 stamps more within the program dates/,
    ],
    [
      'visits',
      {
        balance: 9,
        earning: { mechanic: 'visits', threshold: 10, currency: 'USD', minSpendMinor: 500 },
      },
      /You need 1 visit more before/,
    ],
  ])('paused: %s', async (_name, over, expected) => {
    await open(page({ state: 'paused', ...over }));
    title('Pickup paused');
    expect(texts()).toMatch(expected);
  });
});

describe('C2-R01: the code on screen', () => {
  it('stays with its warning when the page cannot be refreshed, counts on, and ends at its own time', async () => {
    freeze();
    const { api } = await open(page());
    await press('Show pickup code');
    api.answers[PAGE] = { fail: { code: 'network' } };
    // Read again without leaving the app: by Back from one of its own pages.
    await press(/^Pickup locations/);
    await act(async () => jest.advanceTimersByTime(60_000));
    await press('Back');
    expect(screen.getByText('ABCDE2')).toBeTruthy();
    expect(screen.getByText(/You are offline, so this page may be out of date/)).toBeTruthy();
    expect(screen.getByText('Valid for 9:00')).toBeTruthy();
    await press('Try again');
    expect(screen.getByText('Valid for 9:00')).toBeTruthy();
    await act(async () => jest.advanceTimersByTime(541_000));
    expect(screen.queryByText('ABCDE2')).toBeNull();
    title('This code has expired');
    expect(screen.getByText('Code expired')).toBeTruthy();
    expect(screen.queryByText(t('en', 'pickup.code.next'))).toBeNull();
    expect(api.sent.filter((path) => path.startsWith('POST'))).toHaveLength(1);
  });

  it('never outlasts the reward’s own deadline', async () => {
    freeze();
    await open(page({ deadline: later(120) }));
    await press('Show pickup code');
    expect(screen.getByText('Valid for 2:00')).toBeTruthy();
    await act(async () => jest.advanceTimersByTime(121_000));
    expect(screen.queryByText('ABCDE2')).toBeNull();
  });

  it('refused because a cashier is completing a pickup: explained, and the code goes', async () => {
    freeze();
    const { api } = await open(page());
    await press('Show pickup code');
    api.answers[CODE] = { fail: { code: 'reward_reserved', status: 409 } };
    await press('Show a new code');
    expect(screen.getByRole('alert')).toHaveTextContent(t('en', 'pickup.reserved'));
    expect(screen.queryByText('ABCDE2')).toBeNull();
  });

  it('a language switch keeps the code and its countdown', async () => {
    freeze();
    const { api, speak } = await open(page());
    await press('Show pickup code');
    const requests = api.sent.length;
    await speak('ar');
    expect(screen.getByText('ABCDE2')).toBeTruthy();
    title(t('ar', 'pickup.code.title'));
    expect(api.sent).toHaveLength(requests);
  });
});

describe('decision 68A, C2-01: the countdown as drawn', () => {
  it('the reviewed case: the clock set back five minutes with two left adds nothing', async () => {
    freeze();
    const { api } = await open(page());
    await press('Show pickup code');
    await act(async () => jest.advanceTimersByTime(480_000));
    expect(screen.getByText('Valid for 2:00')).toBeTruthy();
    api.answers[PAGE] = page({ serverTime: later(481) });
    setClock(-300_000);
    await act(async () => jest.advanceTimersByTime(1_000));
    expect(texts()).not.toMatch(/Valid for [2-9]/);
    expect(screen.getByText('Valid for 1:59')).toBeTruthy();
    await act(async () => jest.advanceTimersByTime(119_000));
    expect(screen.queryByText('ABCDE2')).toBeNull();
    title('This code has expired');
    setClock(-300_000);
    await awayAndBack();
    expect(screen.queryByText('ABCDE2')).toBeNull();
  });

  it.each(['en', 'ar'] as const)('hidden while its time is not known, and explained: %s', async (locale) => {
    const text = (key: Parameters<typeof t>[1]) => t(locale, key);
    freeze();
    const { api } = await open(page(), locale);
    await press(text('pickup.code.show'));
    await toApp('background');
    expect(screen.queryByText('ABCDE2')).toBeNull();
    // Three minutes asleep, then no connection.
    mockAsleep += 180_000;
    jest.setSystemTime(Date.now() + 180_000);
    api.answers[PAGE] = { fail: { code: 'network' } };
    const answer = api.hold(PAGE);
    await toApp('active');
    title(text('pickup.code.check.title'));
    expect(screen.getByText(text('pickup.code.hidden'))).toBeTruthy();
    expect(screen.queryByText('ABCDE2')).toBeNull();
    await act(async () => answer());
    title(text('pickup.code.hidden.title'));
    expect(screen.getByRole('alert')).toHaveTextContent(text('pickup.code.hidden.body'));
    // One warning, not a second one about the same failure.
    expect(screen.queryByText(text('pickup.stale.offline'))).toBeNull();
    api.answers[PAGE] = page({ serverTime: later(180) });
    await press(text('signIn.retry'));
    expect(screen.getByText('ABCDE2')).toBeTruthy();
    expect(texts()).toContain(plain(t(locale, 'reward.code.validFor', { time: '7:00' })));
    expect(api.sent.filter((path) => path.startsWith('POST'))).toHaveLength(1);
  });

  it('its timer ends with the page, and a page opened again counts on', async () => {
    freeze();
    const { api } = await open(page());
    await press('Show pickup code');
    await press(/^Pickup locations/);
    const readings = mockReadings;
    await act(async () => jest.advanceTimersByTime(30_000));
    expect(mockReadings).toBe(readings);
    api.answers[PAGE] = page({ serverTime: later(30) });
    await press('Back');
    expect(screen.getByText('Valid for 9:30')).toBeTruthy();
    await screen.unmount();
    const last = mockReadings;
    await act(async () => jest.advanceTimersByTime(600_000));
    expect(mockReadings).toBe(last);
  });
});

describe.each(['en', 'ar'] as const)('decision 68B, C2-03: back from the background: %s', (locale) => {
  const text = (key: Parameters<typeof t>[1], params = {}) => t(locale, key, params);
  const valid = (time: string) => plain(text('reward.code.validFor', { time }));
  const reads = (api: { sent: string[] }) => api.sent.filter((path) => path === PAGE).length;
  /** Asleep, and the clock set back by as much: nothing on the phone shows that time has passed. */
  const asleep = (seconds: number) => ({ serverTime: later(seconds) });
  async function withCode() {
    freeze();
    const all = await open(page(), locale);
    await press(text('pickup.code.show'));
    expect(screen.getByText('ABCDE2')).toBeTruthy();
    return all;
  }
  const checking = () => {
    title(text('pickup.code.check.title'));
    expect(screen.getByText(text('pickup.code.hidden'))).toBeTruthy();
    expect(screen.queryByText('ABCDE2')).toBeNull();
    expect(texts()).not.toContain(valid('').trim());
    expect(screen.queryByRole('alert')).toBeNull();
  };

  it.each([
    [8, true, '2:00'],
    [11, true, null],
    [8, false, '2:00'],
    [11, false, null],
  ])('asleep for %s minutes, server reached: %s', async (minutes, reached, left) => {
    const { api } = await withCode();
    await toApp('background');
    expect(screen.queryByText('ABCDE2')).toBeNull();
    api.answers[PAGE] = reached ? page(asleep(minutes * 60)) : { fail: { code: 'network' } };
    const answer = api.hold(PAGE);
    const before = reads(api);
    await toApp('active');
    checking();
    // The same news again asks for nothing more.
    await toApp('active');
    expect(reads(api)).toBe(before + 1);
    checking();
    await act(async () => answer());
    if (!reached) {
      title(text('pickup.code.hidden.title'));
      expect(screen.queryByText('ABCDE2')).toBeNull();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent(text('pickup.code.hidden.body'));
      expect(screen.queryByText(text('pickup.code.expired'))).toBeNull();
      api.answers[PAGE] = page(asleep(minutes * 60));
      await press(text('signIn.retry'));
    }
    if (left) expect(texts()).toContain(valid(left));
    else title(text('pickup.code.expired.title'));
    expect(screen.queryByText('ABCDE2') !== null).toBe(left !== null);
    expect(api.sent.filter((path) => path.startsWith('POST'))).toHaveLength(1);
  });

  it('a moment as inactive, as on iPhone, counts as leaving', async () => {
    const { api } = await withCode();
    const answer = api.hold(PAGE);
    await toApp('inactive');
    expect(screen.queryByText('ABCDE2')).toBeNull();
    await toApp('active');
    checking();
    await act(async () => answer());
    expect(texts()).toContain(valid('10:00'));
  });

  it('a new code is in doubt too: that is said, and no code is drawn before the answer', async () => {
    const { api } = await withCode();
    api.answers[CODE] = { fail: { code: 'network' } };
    await press(text('reward.code.refresh'));
    api.answers[PAGE] = page(asleep(480));
    const answer = api.hold(PAGE);
    await awayAndBack();
    title(text('pickup.code.doubt.title'));
    expect(screen.queryByText('ABCDE2')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(text('pickup.code.doubt.none'));
    expect(screen.getByRole('button', { name: text('signIn.retry') })).toBeTruthy();
    await act(async () => answer());
    title(text('pickup.code.doubt.title'));
    expect(texts()).toContain(plain(text('pickup.code.doubt.left', { time: '2:00' })));
    expect(screen.getByRole('alert')).toHaveTextContent(text('pickup.code.doubt.body'));
  });
});

describe.each(['en', 'ar'] as const)('decision 68A, C2-02: a replacement without an answer: %s', (locale) => {
  const text = (key: Parameters<typeof t>[1], params = {}) => t(locale, key, params);
  /** Nothing on the page says that the earlier code works. */
  const promises = () => {
    for (const key of [
      'pickup.code.title',
      'pickup.code.personal',
      'pickup.code.any',
      'pickup.code.next',
    ] as const)
      expect(screen.queryByText(text(key))).toBeNull();
    expect(texts()).not.toContain(plain(text('pickup.code.body', { brand: 'Cedar Cup' })));
    expect(texts()).not.toContain(plain(text('reward.code.validFor', { time: '' })).trim());
  };
  async function doubt() {
    freeze();
    const all = await open(page(), locale);
    await press(text('pickup.code.show'));
    all.api.answers[CODE] = { fail: { code: 'network' } };
    await press(text('reward.code.refresh'));
    return all;
  }
  const again = () => screen.getByRole('button', { name: text('signIn.retry') });

  it('warns before the code, once, and leaves one thing to do; also while it is sent again', async () => {
    const { api } = await doubt();
    const check = () => {
      title(text('pickup.code.doubt.title'));
      promises();
      const all = texts();
      const warning = all.indexOf(plain(text('pickup.code.doubt.body')));
      expect(warning).toBeGreaterThan(-1);
      expect(warning).toBeLessThan(all.indexOf('ABCDE2'));
      expect(all).toContain(plain(text('pickup.code.doubt.left', { time: '10:00' })));
      expect(all).not.toContain(plain(text('collect.uncertain')));
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: text('reward.code.refresh') })).toBeNull();
      expect(
        screen.getByLabelText(text('pickup.code.earlier.accessible', { code: 'A B C D E 2' })),
      ).toBeTruthy();
    };
    check();
    api.answers[CODE] = issued({ code: null, recovered: true });
    const answer = api.hold(CODE);
    await press(text('signIn.retry'));
    check();
    expect(again().props.accessibilityState).toMatchObject({ busy: true });
    await act(async () => answer());
    expect(screen.queryByText('ABCDE2')).toBeNull();
    expect(screen.getByText(text('reward.code.recovered'))).toBeTruthy();
    expect(screen.getByRole('button', { name: text('reward.code.new') })).toBeTruthy();
  });

  it('the earlier code ends: it goes, and Try again still finds the new one', async () => {
    const { api } = await doubt();
    await act(async () => jest.advanceTimersByTime(600_000));
    title(text('pickup.code.doubt.title'));
    expect(screen.queryByText('ABCDE2')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(text('pickup.code.doubt.none'));
    expect(screen.getByText(text('pickup.code.expired'))).toBeTruthy();
    api.answers[CODE] = issued({ code: 'FGHJK3', serverTime: later(600), expiresAt: later(1200) });
    await press(text('signIn.retry'));
    title(text('pickup.code.title'));
    expect(screen.getByText('FGHJK3')).toBeTruthy();
    expect(texts()).toContain(plain(text('reward.code.validFor', { time: '10:00' })));
  });

  it('while the first request is on its way, the earlier code is not recommended either', async () => {
    freeze();
    const { api } = await open(page(), locale);
    await press(text('pickup.code.show'));
    api.answers[CODE] = issued({ code: 'FGHJK3' });
    const answer = api.hold(CODE);
    await press(text('reward.code.refresh'));
    title(text('pickup.code.replacing.title'));
    promises();
    expect(screen.getByText('ABCDE2')).toBeTruthy();
    expect(screen.getByText(text('pickup.code.replacing.label'))).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => answer());
    title(text('pickup.code.title'));
    expect(screen.queryByText('ABCDE2')).toBeNull();
    expect(screen.getByText('FGHJK3')).toBeTruthy();
  });

  it('a failed refresh alone doubts nothing; together with it there is still one warning', async () => {
    const { api } = await doubt();
    api.answers[PAGE] = { fail: { code: 'network' } };
    await awayAndBack();
    expect(screen.queryByText(text('pickup.stale.offline'))).toBeNull();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    api.answers[CODE] = issued({ code: 'FGHJK3' });
    await press(text('signIn.retry'));
    // The new code is certain; that the page is old is said again.
    title(text('pickup.code.title'));
    expect(screen.getByText(text('pickup.stale.offline'))).toBeTruthy();
    expect(screen.getByText('FGHJK3')).toBeTruthy();
  });

  it.each([
    ['paused', { state: 'paused', balance: 9 }],
    ['collected', { state: 'collected', collectedAt: NOW, collectedShop: 'Hamra' }],
    ['expired', { state: 'expired', deadline: later(-60) }],
  ] as const)('the reward is %s meanwhile: only that is said', async (state, over) => {
    const { api } = await doubt();
    api.answers[PAGE] = page(over);
    await awayAndBack();
    title(text(`pickup.${state}.title`));
    expect(screen.queryByText('ABCDE2')).toBeNull();
    expect(screen.queryByRole('button', { name: text('signIn.retry') })).toBeNull();
    expect(texts()).not.toContain(plain(text('collect.uncertain')));
  });
});

describe('the states Astra did not draw', () => {
  it('a reward that is gone is explained, with a way back and no useless Try again', async () => {
    await open({ fail: { code: 'reward_not_found', status: 404 } });
    title('Reward unavailable');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Back' }).length).toBeGreaterThan(0);
  });

  it('a reward that could not be read can be tried again', async () => {
    const { api } = await open({ fail: { code: 'network' } });
    api.answers[PAGE] = page();
    await press('Try again');
    title('You earned a reward');
  });

  it('a reported handover asks first: no code until it is answered', async () => {
    await open(
      page({
        handoverPending: true,
        handover: { reviewId: 'v1', reportedAt: NOW, shop: 'Hamra' },
      }),
    );
    title('Did you receive this reward?');
    expect(texts()).toContain('Reported by Hamra on 10 Dec 2026, 12:00.');
    expect(screen.getByRole('button', { name: 'Yes, I received it' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'No, I did not receive it' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show pickup code' })).toBeNull();
  });

  it.each([
    ['open', null, 'A return after collection is being reviewed by the shop.'],
    ['resolved', 'kept_by_customer', 'Return reviewed by the shop: the reward was kept. Goodwill'],
  ])('a return after collection: %s', async (status, outcome, expected) => {
    await open(
      page({
        state: 'collected',
        collectedAt: NOW,
        collectedShop: 'Hamra',
        cases: [
          { id: 'k1', kind: 'post_collection_return', status, outcome, reason: outcome && 'Goodwill' },
        ] as never,
      }),
    );
    expect(texts()).toContain(expected);
  });

  it.each([
    ['open', false],
    ['rejected', false],
    ['upheld', true],
  ])('a report that is %s is one step away', async (status, again) => {
    await open(page({ complaint: { id: 'c1', status, reference: 'R-7' } }));
    expect(screen.getByRole('button', { name: /^Your report, Report R-7/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Report refusal' }) !== null).toBe(again);
  });
});
