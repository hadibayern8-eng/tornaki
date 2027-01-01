import { describe, expect, it } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { LOCALES, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { CustomerHome } from '../../src/CustomerHome';
import { BackProvider } from '../../src/ui';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { CURRENT, card, cardsApi, detail, earned as reward, rewardPage, wallet } from '../support/cards';
import {
  COFFEE,
  HISTORY,
  PAUSING,
  TERMS,
  VISITS,
  cancelled,
  change,
  changed,
  collected,
  earned,
  historyPage,
  line,
  minutesAgo,
  outage,
  program,
  purchase,
  purchasePath,
  report,
  row,
  uuid,
  waiting,
} from '../support/history';

/**
 * The history as rendered (owner decision 82; CUS-05-057, 058, 059, 062 and 091), in both languages. Synthetic
 * data only.
 */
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
/** The header's Back, later than the 300 ms in which a second press counts as the same. */
const back = async (name: string) => {
  await act(async () => new Promise((resolve) => setTimeout(resolve, BACK_REPEAT_MS)));
  await press(name);
};
const A = uuid(5);

async function open(answers: Record<string, unknown>, locale: Locale = 'en') {
  const api = cardsApi({
    [CURRENT]: wallet([]),
    [`/v1/me/rewards/${A}`]: rewardPage(reward('coffee', { id: A })),
    '/v1/me/programs/coffee': detail(card('coffee')),
    ...answers,
  });
  const { unmount } = await render(
    <BackProvider>
      <CustomerHome locale={locale} call={api.call} />
    </BackProvider>,
  );
  await act(async () => {});
  await press(t(locale, 'customer.tab.history'));
  return { api, unmount };
}
const LATER = minutesAgo(-60);
const ALL = historyPage([
  change(20, 1, { at: LATER }),
  row(1),
  row(2, { state: 'waiting' }),
  row(3, { state: 'cancelled' }),
  outage(4, { purchasedAt: minutesAgo(3000) }),
  earned(5),
  collected(6, 5),
  report(7),
  change(8, 1, { kind: 'correction', fullReturn: null }),
  change(9, 1, { kind: 'return_correction', fullReturn: null }),
  row(10, { kind: 'gift_card', detail: 'RAW' }),
]);

describe.each(LOCALES)('Your history (%s)', (locale) => {
  const text = (key: MessageKey, params = {}) => t(locale, key, params);

  it('every kind by its name, each purchase with where it stands, and no raw word of the server', async () => {
    await open({ [HISTORY]: ALL }, locale);
    expect(screen.getByRole('header', { name: text('record.list.title') })).toBeTruthy();
    const shown = texts();
    for (const key of [
      'record.list.body',
      'record.purchase',
      'record.outage_purchase',
      'record.return.partial',
      'record.correction',
      'record.return_correction',
      'record.reward_earned',
      'record.reward_collected',
      'record.complaint',
      'record.other',
      'record.state.waiting',
      'record.state.complete',
      'record.state.cancelled',
    ] as const)
      expect(shown).toContain(text(key));
    for (const raw of ['RAW', 'ordinary', 'approved', 'gift_card', 'undefined', 'null'])
      expect(shown).not.toContain(raw);
    // The row of a kind the app does not know is no button.
    expect(screen.queryByRole('button', { name: new RegExp(`^${text('record.other')}`) })).toBeNull();
  });

  it('empty', async () => {
    await open({ [HISTORY]: historyPage([]) }, locale);
    expect(texts()).toContain(text('record.list.empty'));
  });

  it('a purchase: its receipt, amount, movement, original terms and way back', async () => {
    await open(
      { [HISTORY]: ALL, [purchasePath(1)]: purchase(1, { shopName: 'Cedar', receiptReference: 'G-042' }) },
      locale,
    );
    await press(new RegExp(`^${text('record.purchase')}.*${text('record.state.complete')}$`, 's'));
    const shown = texts();
    for (const said of [
      text('record.renamed', { name: 'Cedar Cup' }),
      text('record.amount'),
      locale === 'ar' ? '9,00' : '9.00',
      text('record.completed'),
      text('record.moved', { before: 7, after: 10, unit: text('card.unit.stamps.few') }),
    ])
      expect(shown).toContain(plain(said));
    expect(screen.queryByRole('button', { name: text('record.changes') })).toBeNull();
    await press(text('record.terms'));
    expect(texts()).toContain(text('record.terms.body'));
    expect(texts()).toContain('Free coffee');
    await press(text('record.toReceipt'));
    expect(texts()).toContain(text('record.amount'));
    await back(text('signIn.cancel'));
    expect(texts()).toContain(text('record.list.body'));
  });

  it.each([
    ['waiting', 2, waiting(2)],
    ['cancelled', 3, cancelled(3)],
  ] as const)('a %s purchase says that nothing was counted', async (state, n, answer) => {
    await open({ [HISTORY]: ALL, [purchasePath(n)]: answer }, locale);
    await press(new RegExp(`${text(`record.state.${state}`)}$`));
    expect(texts()).toContain(text(`record.lead.${state}`));
    expect(texts()).not.toContain(text('record.completed'));
    expect(texts()).not.toContain('→');
  });

  it('a return in two programs, with its reason, its reward and the receipt', async () => {
    const visits = program({
      programId: VISITS,
      name: 'Visits',
      currentName: 'Visits',
      quantity: 1,
      counted: 900,
      balanceBefore: 1,
      balanceAfter: 2,
      completedNow: false,
      terms: null,
    });
    const reason = 'الكوب كان باردًا / the cup was cold, and the customer asked for a hot one instead of it';
    const lines = [
      line({ rewardEffect: 'paused', rewardId: A }),
      line({
        programId: VISITS,
        outcome: 'program_ended',
        quantityBefore: 1,
        quantityAfter: 1,
        balanceBefore: null,
        balanceAfter: null,
      }),
    ];
    const answer = purchase(
      1,
      {},
      {
        programs: [program({ rewardId: A, terms: PAUSING }), visits],
        changes: [changed(20, { reason, lines })],
      },
    );
    await open({ [HISTORY]: ALL, [purchasePath(1)]: answer }, locale);
    await press(new RegExp(`^${text('record.return.partial')}`));
    for (const said of [reason, text('record.effect.paused'), text('record.balance.ended')])
      expect(texts()).toContain(plain(said));
    // Its reward opens over it, and Back returns to it.
    await press(text('record.reward'));
    expect(screen.getByRole('header', { name: text('pickup.ready.title') })).toBeTruthy();
    await back(text('signIn.cancel'));
    expect(texts()).toContain(text('record.effect.paused'));
    await press(text('record.list.title'));
    expect(texts()).toContain(text('record.list.body'));
  });

  describe('decision 82C, C6-06: a change that touched several rewards', () => {
    const B = uuid(7);
    const C = uuid(8);
    const THIRD = uuid(9003);
    const OPEN = { status: 'open', outcome: null, reason: null, resolvedAt: null };
    const CLOSED = { status: 'resolved', outcome: 'kept_by_customer', reason: 'x', resolvedAt: LATER };
    const named = (programId: string, name: string, over = {}) =>
      program({ programId, name, currentName: name, rewardId: null, completedNow: false, ...over });
    const PROGRAMS = [
      named(COFFEE, 'Coffee stamps', { terms: PAUSING }),
      named(VISITS, 'Customer visits'),
      named(THIRD, 'Bakery'),
    ];
    const paused = line({ rewardEffect: 'paused', rewardId: A });
    const reviewed = (programId: string, rewardId: string, review: object) =>
      line({ programId, rewardEffect: 'review_opened', rewardId, review });
    // Each is the reward of another program, and says so.
    const REWARDS = Object.fromEntries(
      [
        ['coffee', A],
        ['visits', B],
        ['bakery', C],
      ].map(([of, id]) => [
        `/v1/me/rewards/${id}`,
        rewardPage(reward(of as string, { id, description: `Reward of ${of}` })),
      ]),
    );
    const show = async (
      lines: unknown[],
      told: Record<string, unknown> = {},
      programs: unknown[] = PROGRAMS,
      earlier: unknown[] = [],
    ) => {
      const changes = [...earlier, changed(20, { lines, ...told })];
      const answer = purchase(1, {}, { programs, changes });
      const { kind = 'return', fullReturn = false } = told;
      const list = historyPage([change(20, 1, { at: LATER, kind, fullReturn } as never), row(1)]);
      const view = await open({ [HISTORY]: list, ...REWARDS, [purchasePath(1)]: answer }, locale);
      const title = kind !== 'return' ? kind : fullReturn ? 'return.full' : 'return.partial';
      await press(new RegExp(`^${text(`record.${title}` as MessageKey)}`));
      view.api.sent.length = 0;
      return view;
    };
    // Arabic text isolates a name written in Latin letters.
    const actionOf = (name: string) =>
      new RegExp(`^${text('record.reward')}, [\u2066-\u2068]?${name}\u2069?$`);

    it.each([
      ['in this order', (lines: unknown[]) => lines],
      ['the other way round', (lines: unknown[]) => [...lines].reverse()],
    ])('each opens its own, %s, and Back returns to the change', async (_, order) => {
      const { api } = await show(order([paused, reviewed(VISITS, B, OPEN), reviewed(THIRD, C, CLOSED)]));
      expect(screen.getByRole('header', { name: text('record.review.open') })).toBeTruthy();
      // No action that does not say which reward it means.
      expect(screen.queryByRole('button', { name: text('record.reward') })).toBeNull();
      // Nothing was asked for to find out what can be opened.
      expect(api.sent).toEqual([]);
      for (const [name, id, of] of [
        ['Customer visits', B, 'visits'],
        ['Coffee stamps', A, 'coffee'],
        ['Bakery', C, 'bakery'],
      ] as const) {
        api.sent.length = 0;
        await press(actionOf(name));
        expect(api.sent).toEqual([`/v1/me/rewards/${id}`]);
        expect(texts()).toContain(`Reward of ${of}`);
        await back(text('signIn.cancel'));
        expect(texts()).toContain(text('record.effect.paused'));
      }
      expect(api.sent).toHaveLength(1);
      await press(text('record.list.title'));
      expect(texts()).toContain(text('record.list.body'));
    });

    const both = (over: object) => [
      line({ rewardId: A, ...over }),
      line({ programId: VISITS, rewardId: B, ...over }),
    ];
    const more = { quantityAfter: 4, balanceBefore: 9, balanceAfter: 10, rewardEffect: 'resumed' };
    const less = { delta: 3, quantityAfter: 0, balanceAfter: 7 };
    const kept = [named(COFFEE, 'Coffee stamps'), named(VISITS, 'Customer visits')];
    const pausing = kept.map((entry) => ({ ...entry, terms: PAUSING }));
    const first = changed(19, {
      recordedAt: minutesAgo(-50),
      lines: [COFFEE, VISITS].map((programId) =>
        line({ programId, quantityAfter: 3, outcome: 'unchanged', balanceBefore: null, balanceAfter: null }),
      ),
    });
    it.each<[string, unknown[], Record<string, unknown>, unknown[], unknown[]]>([
      ['a full return, honored', both({ ...less, rewardEffect: 'honored' }), { fullReturn: true }, kept, []],
      ['a correction, resumed', both(more), { kind: 'correction', fullReturn: null }, pausing, []],
      [
        'a corrected return, resumed',
        both({ ...more, delta: -1 }),
        { kind: 'return_correction', fullReturn: null, corrects: uuid(19) },
        pausing,
        [first],
      ],
      ['two open reviews', both({ rewardEffect: 'review_opened', review: OPEN }), {}, kept, []],
    ])('%s: one action for each of the two', async (_, lines, told, programs, earlier) => {
      const { api } = await show(lines, told, programs, earlier);
      expect(screen.queryByRole('button', { name: text('record.reward') })).toBeNull();
      expect(screen.getByRole('button', { name: actionOf('Coffee stamps') })).toBeTruthy();
      await press(actionOf('Customer visits'));
      expect(api.sent).toEqual([`/v1/me/rewards/${B}`]);
    });

    it('only the programs whose reward was touched have one', async () => {
      await show([paused, reviewed(VISITS, B, CLOSED), line({ programId: THIRD })]);
      expect(screen.getByRole('header', { name: text('record.review.closed') })).toBeTruthy();
      expect(screen.getAllByRole('button', { name: new RegExp(`^${text('record.reward')}`) })).toHaveLength(
        2,
      );
      expect(screen.queryByRole('button', { name: actionOf('Bakery') })).toBeNull();
    });

    it.each([
      ['one reward keeps its button below', [paused, line({ programId: VISITS })], 1],
      ['none has no action', [line(), line({ programId: VISITS })], 0],
    ])('%s', async (_, lines, count) => {
      await show(lines);
      expect(screen.queryAllByRole('button', { name: text('record.reward') })).toHaveLength(count);
      expect(
        screen.queryAllByRole('button', { name: new RegExp(`^${text('record.reward')},`) }),
      ).toHaveLength(0);
    });
  });

  it('decision 82A: the two corrected texts, in place, with their numbers left to right', async () => {
    const spend = { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 };
    const points = program({ terms: { ...TERMS, earning: spend } });
    const less = { recordedAt: minutesAgo(-61), kind: 'return_correction', fullReturn: null };
    const fixed = changed(21, {
      ...less,
      corrects: uuid(20),
      lines: [line({ delta: -50, quantityBefore: 2, quantityAfter: 3, balanceBefore: 9, balanceAfter: 10 })],
    });
    const answer = purchase(
      1,
      { businessDate: '2026-12-13' },
      { programs: [points], changes: [changed(20), fixed] },
    );
    await open(
      {
        [HISTORY]: historyPage([change(21, 1, { ...less, at: minutesAgo(-61) }), row(1)]),
        [purchasePath(1)]: answer,
      },
      locale,
    );
    await press(new RegExp(`^${text('record.return_correction')}`));
    const ar = locale === 'ar';
    // Arabic text isolates a number, its sign included; English needs no marks.
    const amount = ar ? '\u2066−\u20660,50 US$\u2069\u2069' : '−$0.50';
    const label = ar ? 'التعديل على قيمة الإنفاق المؤهّل المُرجع' : 'Adjustment to returned eligible spend';
    const shown = screen.getByText(new RegExp(`^${label}: `)).props.children as string;
    expect(shown.replace(/\u00a0/g, ' ').replace(/\u200f/g, '')).toBe(`${label}: ${amount}`);
    await press(new RegExp(`^${text('record.purchase')}, .*G-042`));
    const day = ar ? 'تاريخ يوم العمل لدى المتجر: 13' : 'Shop business date: 13 Dec 2026';
    expect(texts()).toContain(day);
  });

  it('a purchase that is not the customer’s: said once, without a way to try again', async () => {
    const gone = { fail: { code: 'purchase_not_found', status: 404 } };
    await open({ [HISTORY]: ALL, [purchasePath(1)]: gone }, locale);
    await press(new RegExp(`^${text('record.purchase')}.*${text('record.state.complete')}$`, 's'));
    expect(texts()).toContain(text('record.gone.body'));
    expect(screen.queryByRole('button', { name: text('signIn.retry') })).toBeNull();
    await press(text('record.list.title'));
    expect(texts()).toContain(text('record.list.body'));
  });
});

it('a list that could not be read again keeps its rows under a warning', async () => {
  const { api } = await open({ [HISTORY]: ALL });
  api.answers[HISTORY] = { fail: { code: 'network' } };
  // To a purchase whose read fails for a passing reason, and back: the list is read again only on demand.
  await press(new RegExp(`^${t('en', 'record.return_correction')}`));
  expect(screen.getByRole('button', { name: t('en', 'signIn.retry') })).toBeTruthy();
  await back(t('en', 'signIn.cancel'));
  await back(t('en', 'signIn.cancel'));
  await press(t('en', 'customer.tab.history'));
  expect(texts()).toContain(t('en', 'card.stale.offline'));
  expect(texts()).toContain(t('en', 'record.state.waiting'));
});

it('the clock on Profile opens the history, and Back returns to Profile', async () => {
  await open({ [HISTORY]: ALL });
  await back(t('en', 'signIn.cancel'));
  await fireEvent.press(screen.getByRole('tab', { name: t('en', 'customer.tab.profile') }));
  await act(async () => {});
  await press(t('en', 'record.list.title'));
  expect(texts()).toContain(t('en', 'record.list.body'));
  await back(t('en', 'signIn.cancel'));
  expect(screen.getByRole('header', { name: t('en', 'profile.title') })).toBeTruthy();
});
