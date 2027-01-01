import { describe, expect, it } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { LOCALES, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { CustomerHome } from '../../src/CustomerHome';
import type { CheckoutCall } from '../../src/checkout-flow';
import { BackProvider } from '../../src/ui';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { CURRENT, cardsApi, earned, rewardPage, walletOf } from '../support/cards';
import {
  GEMMAYZEH,
  HAMRA,
  REPORTS,
  REWARD,
  report,
  reportPath,
  reportRows,
  reportsPage,
  standing,
} from '../support/reports';

/** The reports of a refused pickup as rendered (owner decision 85, Stage C7.2), in both languages. Synthetic data only. */
const plain = (text: string) =>
  text.replace(/[\u2060\u2066-\u2069\u200e\u200f]/g, '').replace(/[\u00a0\u202f]/g, ' ');
/** The texts of the front screen. */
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
const press = async (name: string | RegExp) => {
  await fireEvent.press(await screen.findByRole('button', { name }));
  await act(async () => {});
};
/** Longer than the time in which a press belongs to the one before it. */
const aMoment = () => act(async () => new Promise((resolve) => setTimeout(resolve, BACK_REPEAT_MS + 20)));

const REWARD_PATH = `/v1/me/rewards/${REWARD}`;
const FILE = `POST ${REWARD_PATH}/complaints`;
const ONE = reportPath(90);
const ESCALATE = `POST ${ONE}/escalation`;
const NETWORK = { fail: { code: 'network' } };
const shops = [
  { id: HAMRA, name: 'Hamra' },
  { id: GEMMAYZEH, name: 'Gemmayzeh' },
];
const mine = earned('coffee', { id: REWARD });

async function open(answers: Record<string, unknown>, locale: Locale = 'en') {
  const api = cardsApi({
    [CURRENT]: walletOf([mine]),
    [REWARD_PATH]: rewardPage({ ...mine, shops }),
    [REPORTS]: reportsPage([report(90)]),
    [ONE]: report(90),
    [ESCALATE]: standing('support'),
    ...answers,
  });
  const posts: unknown[] = [];
  const call = (async (method: string, path: string, _headers?: object, body?: unknown) => {
    if (method === 'GET') return api.call(method, path);
    posts.push(body);
    return api.call('GET', `${method} ${path}`);
  }) as CheckoutCall;
  const view = (language: Locale) => (
    <BackProvider>
      <CustomerHome locale={language} call={call} />
    </BackProvider>
  );
  const { rerender } = await render(view(locale));
  await act(async () => {});
  return { ...api, posts, speak: (language: Locale) => rerender(view(language)) };
}
const openList = async (locale: Locale) => {
  await fireEvent.press(await screen.findByRole('tab', { name: t(locale, 'customer.tab.profile') }));
  await press(t(locale, 'report.list.title'));
};
const row = /Coffee card/;
const openForm = async (locale: Locale) => {
  await fireEvent.press(await screen.findByText(/Free coffee/));
  await act(async () => {});
  await press(t(locale, 'pickup.refusal'));
};
/** A shop of the form: its name stands between marks of its direction. */
const choose = (name: string) => press(new RegExp(name));
const stateOf = (name: string) =>
  screen.getByRole('button', { name: new RegExp(name) }).props.accessibilityState;
const field = (locale: Locale) => screen.getByLabelText(t(locale, 'report.form.text'));

describe.each(LOCALES)('the reports (%s)', (locale) => {
  const text = (key: MessageKey, params = {}) => plain(t(locale, key, params));
  const named = (key: MessageKey) => screen.queryByRole('button', { name: t(locale, key) });

  it('a row tells the program, the shop, the reference, when it was filed and where it stands', async () => {
    await open({ [REPORTS]: reportsPage([report(90), standing('final', 91)]) }, locale);
    await openList(locale);
    const rows = screen
      .getAllByRole('button', { name: row })
      .map((one) => plain(one.props.accessibilityLabel));
    const date = locale === 'en' ? '14 Dec 2026, 08:50' : '14 كانون الأول 2026 في 08:50 ص';
    expect(rows[0]).toBe(
      [
        'Coffee card',
        `Hamra · ${text('complaint.reference', { reference: '4D69X9YJ' })}`,
        text('report.filed', { date }),
        text('report.waiting.title'),
      ].join(', '),
    );
    expect(rows[1]).toContain(text('report.final.title'));
  });

  it('no reports yet says where one starts; a first failure can be tried again', async () => {
    const api = await open({ [REPORTS]: NETWORK }, locale);
    await openList(locale);
    api.answers[REPORTS] = reportsPage([]);
    await press(t(locale, 'signIn.retry'));
    expect(texts()).toContain(text('report.list.empty.title'));
    expect(texts()).toContain(text('report.list.empty.body'));
  });

  it.each<[string, MessageKey, MessageKey, MessageKey[]]>([
    ['waiting', 'report.waiting.title', 'report.waiting.body', ['report.due']],
    ['replied', 'report.replied.title', 'report.replied.body', ['report.replied']],
    ['missed', 'report.missed.title', 'report.missed.body', []],
    ['support', 'report.support.title', 'report.support.body', ['report.replied']],
    ['transfer', 'report.transfer.title', 'report.transfer.body', []],
    ['rejectedEnded', 'report.rejected.title', 'report.rejected.ended', ['report.reason.manager']],
    ['final', 'report.final.title', 'report.final.body', ['report.reason.support']],
    ['upheld', 'report.upheld.title', 'report.upheld.soon', ['report.reason.support']],
    ['upheldCollected', 'report.upheld.title', 'report.upheld.collected', ['report.reason.support']],
    ['closed', 'report.closed.title', 'report.closed.body', []],
  ])('%s: its title, what it means and its facts, and no others', async (name, title, body, facts) => {
    const view = standing(name);
    await open({ [REPORTS]: reportsPage([view]), [ONE]: view }, locale);
    await openList(locale);
    await press(row);
    const shown = texts();
    for (const key of [title, body, ...facts]) expect(shown).toContain(text(key));
    for (const key of ['report.due', 'report.reason.support', 'report.reason.manager'] as const)
      if (!facts.includes(key)) expect(shown).not.toContain(text(key));
    expect(shown).toContain(text('report.zone', { zone: 'Asia/Beirut' }));
    // An unfavorable state is no error.
    expect(screen.queryByRole('alert')).toBeNull();
    // Only what the server allows is offered.
    expect(named('report.escalate') !== null).toBe(view.canEscalate);
    expect(named('report.reward')).not.toBeNull();
  });

  it('a deadline is told in the program’s zone: to escalate, and to collect', async () => {
    const until = locale === 'en' ? '31 Dec 2026, 22:00' : '31 كانون الأول 2026 في 10:00 م';
    const api = await open({ [ONE]: standing('rejected') }, locale);
    await openList(locale);
    await press(row);
    expect(texts()).toContain(text('report.rejected.until', { date: until }));
    const view = standing('arranged');
    api.answers[ONE] = { ...view, reward: { ...view.reward, deadline: '2026-12-31T20:00:00.000Z' } };
    await aMoment();
    await fireEvent.press(screen.getAllByRole('button', { name: t(locale, 'common.back') })[0] as never);
    await press(row);
    expect(texts()).toContain(text('report.arranged.title'));
    expect(texts()).toContain(text('report.arranged.body', { date: until }));
  });

  it('times without a known zone are said to be the phone’s', async () => {
    const view = { ...report(90), reward: { ...report(90).reward, timeZone: 'Mars/Olympus' } };
    await open({ [REPORTS]: reportsPage([view]), [ONE]: view }, locale);
    await openList(locale);
    expect(texts()).toContain(text('notified.phoneTime', { date: '' }).trim());
    await press(row);
    expect(texts()).toContain(text('report.phoneZone'));
  });

  it('the form counts down, keeps a pasted text whole, marks it, and sends only what fits', async () => {
    const view = report(90, { serverTime: report(90).filedAt, description: 'x' });
    const api = await open({ [FILE]: view, [ONE]: view }, locale);
    await openForm(locale);
    const send = () => screen.getByRole('button', { name: t(locale, 'report.form.send') });
    const left = (count: number) => text('report.form.left', { left: count, limit: 1000 });
    expect(texts()).toContain(left(1000));
    expect(send().props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(field(locale), 'م'.repeat(1007));
    expect(field(locale).props.value).toHaveLength(1007);
    expect(texts()).toContain(text('report.form.over', { over: 7 }));
    expect(send().props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(field(locale), 'x');
    expect(texts()).toContain(left(999));
    // Two shops: none is chosen for the customer, and nothing is sent without one (C7-R02).
    const chosen = () => shops.map(({ name }) => stateOf(name).selected);
    expect(chosen()).toEqual([false, false]);
    expect(send().props.accessibilityState).toMatchObject({ disabled: true });
    await choose('Hamra');
    expect(chosen()).toEqual([true, false]);
    expect(send().props.accessibilityState).toMatchObject({ disabled: false });
    await press(t(locale, 'report.form.send'));
    expect(api.posts).toEqual([{ shopId: HAMRA, description: 'x' }]);
    expect(texts()).toContain(text('report.sent', { reference: '4D69X9YJ' }));
  });

  it('a report that exists at another shop is opened, with that shop, and nothing is said to be sent', async () => {
    const view = report(90, { shop: { id: GEMMAYZEH, name: 'Gemmayzeh' } });
    await open({ [FILE]: view, [ONE]: view }, locale);
    await openForm(locale);
    await fireEvent.changeText(field(locale), 'Refused again');
    await choose('Hamra');
    await press(t(locale, 'report.form.send'));
    const shown = texts();
    expect(shown).toContain(text('report.existing', { shop: 'Gemmayzeh' }));
    expect(shown).not.toContain(text('report.sent', { reference: '4D69X9YJ' }));
    expect(shown).toContain('They refused my coffee');
  });

  it('on its way the button says so; without an answer the report is held as sent', async () => {
    const api = await open({ [FILE]: NETWORK }, locale);
    await openForm(locale);
    await fireEvent.changeText(field(locale), 'Refused');
    await choose('Gemmayzeh');
    const release = api.hold(FILE);
    await press(t(locale, 'report.form.send'));
    const send = screen.getByRole('button', { name: t(locale, 'report.form.send') });
    expect(send.props.accessibilityState).toMatchObject({ busy: true });
    expect(texts()).not.toContain(text('report.form.held'));
    await act(async () => release());
    expect(texts()).toContain(text('report.form.held'));
    // It names the button that stands on the page.
    expect(text('report.form.held')).toContain(text('signIn.retry'));
    expect(texts()).toContain(text('collect.uncertain'));
    expect(field(locale).props.editable).toBe(false);
    expect(named('report.form.send')).toBeNull();
    expect(api.posts).toHaveLength(1);
    // The same request again, and an older report: on file, and not said to be sent, nor to be someone else's.
    const view = report(90, { shop: { id: GEMMAYZEH, name: 'Gemmayzeh' }, description: 'Refused' });
    api.answers[FILE] = view;
    api.answers[ONE] = view;
    await press(t(locale, 'signIn.retry'));
    expect(api.posts).toEqual(Array(2).fill({ shopId: GEMMAYZEH, description: 'Refused' }));
    expect(texts()).toContain(text('report.onFile', { reference: '4D69X9YJ' }));
    expect(texts()).not.toContain(text('report.sent', { reference: '4D69X9YJ' }));
    expect(texts()).not.toContain(text('report.existing', { shop: 'Gemmayzeh' }));
  });

  // C7.2-04: what became of the first sending is not known, whatever state the other report is in.
  it.each([
    ['at another shop', report(90, { shop: { id: HAMRA, name: 'Hamra' } }), 'report.waiting.title'],
    [
      'that the shop rejected',
      { ...standing('rejected'), description: 'Last week' },
      'report.rejected.title',
    ],
  ] as const)(
    'after a lost answer, a different report %s is shown, and nothing said of the first',
    async (_what, view, title) => {
      const api = await open({ [FILE]: NETWORK }, locale);
      await openForm(locale);
      await fireEvent.changeText(field(locale), 'Refused');
      await choose('Gemmayzeh');
      await press(t(locale, 'report.form.send'));
      api.answers[FILE] = view;
      api.answers[ONE] = view;
      await press(t(locale, 'signIn.retry'));
      expect(api.posts).toEqual(Array(2).fill({ shopId: GEMMAYZEH, description: 'Refused' }));
      const shown = texts();
      expect(shown).toContain(
        locale === 'en'
          ? 'Another report about this reward is shown here. We couldn’t confirm the outcome of your previous request.'
          : 'يظهر هنا بلاغ آخر بشأن هذه المكافأة. تعذّر علينا تأكيد نتيجة طلبك السابق.',
      );
      for (const claim of [
        text('report.existing', { shop: view.shop.name }),
        text('report.onFile', { reference: view.reference }),
        text('report.sent', { reference: view.reference }),
      ])
        expect(shown).not.toContain(claim);
      // The report is told as the server has it: its state, shop, reference and words.
      for (const fact of [text(title), view.shop.name, view.reference]) expect(shown).toContain(fact);
      expect(shown).toContain(view.actions[0]?.message);
    },
  );

  it('the only shop is chosen already; without one the form says why nothing can be sent', async () => {
    await open({ [REWARD_PATH]: rewardPage({ ...mine, shops: shops.slice(0, 1) }) }, locale);
    await openForm(locale);
    await fireEvent.changeText(field(locale), 'Refused');
    expect(stateOf('Hamra')).toMatchObject({ selected: true });
    expect(stateOf(t(locale, 'report.form.send'))).toMatchObject({ disabled: false });
    expect(texts()).not.toContain(text('report.form.noShop'));
    await screen.unmount();
    await open({ [REWARD_PATH]: rewardPage({ ...mine, shops: [] }) }, locale);
    await openForm(locale);
    await fireEvent.changeText(field(locale), 'Refused');
    expect(texts()).toContain(text('report.form.noShop'));
    expect(stateOf(t(locale, 'report.form.send'))).toMatchObject({ disabled: true });
  });

  it('escalating asks first, says what follows, and Cancel sends nothing', async () => {
    const api = await open({}, locale);
    await openList(locale);
    await press(row);
    await press(t(locale, 'report.escalate'));
    expect(texts()).toContain(text('report.question.title'));
    expect(texts()).toContain(text('report.question.open'));
    expect(texts()).toContain(text('report.question.once'));
    await press(t(locale, 'common.cancel'));
    expect(texts()).toContain(text('report.waiting.title'));
    expect(api.posts).toEqual([]);
    await press(t(locale, 'report.escalate'));
    await aMoment();
    await press(t(locale, 'report.question.confirm'));
    expect(api.posts).toHaveLength(1);
    expect(texts()).toContain(text('report.support.title'));
    expect(texts()).toContain(text('report.escalated'));
  });
});

it('the list stays in place behind a report, with its rows', async () => {
  await open({ [REPORTS]: reportsPage(reportRows(85, 92)), [ONE]: reportRows(90, 90)[0] });
  await openList('en');
  await fireEvent.press(screen.getAllByRole('button', { name: row })[5] as never);
  await act(async () => {});
  expect(texts()).toContain('Waiting for manager');
  const rows = screen.getAllByRole('button', { name: /^Coffee card, /, includeHiddenElements: true });
  expect(rows).toHaveLength(8);
});

it('a report that cannot be read again stays in sight, under a warning with a way out', async () => {
  const api = await open({});
  await openList('en');
  await press(row);
  await press('View reward');
  api.answers[ONE] = NETWORK;
  await aMoment();
  await press('Back');
  expect(texts()).toContain('Waiting for manager');
  expect(texts()).toContain('Last saved progress');
  api.answers[ONE] = standing('replied');
  await press('Try again');
  expect(texts()).toContain('Manager replied');
  expect(texts()).not.toContain('Last saved progress');
});

it('a change of language keeps the chosen shop and the words of a draft', async () => {
  const api = await open({});
  await openForm('en');
  await choose('Gemmayzeh');
  await fireEvent.changeText(field('en'), 'Refused');
  await api.speak('ar');
  expect(stateOf('Gemmayzeh')).toMatchObject({ selected: true });
  expect(stateOf('Hamra')).toMatchObject({ selected: false });
  expect(field('ar').props.value).toBe('Refused');
  expect(stateOf(t('ar', 'report.form.send'))).toMatchObject({ disabled: false });
  expect(api.posts).toEqual([]);
});

it('a change of language while a report is sent changes the words, not the sending', async () => {
  const view = report(90, { serverTime: report(90).filedAt, description: 'Refused' });
  const api = await open({ [FILE]: view, [ONE]: view });
  await openForm('en');
  await fireEvent.changeText(field('en'), 'Refused');
  await choose('Hamra');
  const release = api.hold(FILE);
  await press('Send report');
  await api.speak('ar');
  expect(field('ar').props.value).toBe('Refused');
  await act(async () => release());
  expect(texts()).toContain(plain(t('ar', 'report.sent', { reference: '4D69X9YJ' })));
  expect(api.posts).toHaveLength(1);
});

it('one that is gone offers the way back, and nothing to try again', async () => {
  await open({ [ONE]: { fail: { code: 'complaint_not_found', status: 404 } } });
  await openList('en');
  await press(row);
  expect(texts()).toContain('Report unavailable');
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});
