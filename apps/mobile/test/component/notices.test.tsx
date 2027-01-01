import { describe, expect, it } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { LOCALES, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { CustomerHome } from '../../src/CustomerHome';
import { BackProvider } from '../../src/ui';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { CURRENT, cardsApi, earned as reward, rewardPage, wallet } from '../support/cards';
import { customerComplaintView } from '../support/complaint-view';
import { plain as account, receipt, REFERENCE } from '../support/deletion-server';
import {
  PAUSING,
  changed,
  line,
  minutesAgo,
  program,
  purchase,
  purchasePath,
  uuid,
} from '../support/history';
import {
  NOTICES,
  changeNotice,
  deletionNotice,
  notice,
  noticesAfter,
  noticesPage,
  older,
  reportNotice,
} from '../support/notices';

/** The notices as rendered (owner decisions 84 and 84A, Stage C7.1), in both languages. Synthetic data only. */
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
  // A page about something gone has a second one at its end.
  const [header] = await screen.findAllByRole('button', { name });
  if (header) await fireEvent.press(header);
  await act(async () => {});
};
const A = uuid(9100);
const REPORT = uuid(30);
const DELETION = '/v1/me/deletion-request';
const RETURNED = purchase(
  1,
  {},
  {
    programs: [program({ rewardId: A, terms: PAUSING })],
    changes: [
      changed(20, { recordedAt: minutesAgo(-5), lines: [line({ rewardEffect: 'paused', rewardId: A })] }),
    ],
  },
);
/** The approved sentences, as the customer reads them (owner decision 84A). */
const PAST = {
  en: [
    'A reward became available for pickup.',
    'A paused reward became available again.',
    'Your reward’s pickup deadline: 30 Nov 2026, 22:00.',
    'Your reward became available after your report.',
  ],
  ar: [
    'أصبحت مكافأة متاحة للاستلام.',
    'أصبحت مكافأة كانت معلّقة متاحة مجددًا.',
    'الموعد النهائي لاستلام مكافأتك: 30 تشرين الثاني 2026 في 10:00 م.',
    'أصبحت مكافأتك متاحة للاستلام بعد بلاغك.',
  ],
};
const OPENING = {
  en: {
    handover_reported: {
      said: 'A cashier reported handing you a reward.',
      open: 'Open it to see if your answer is still needed.',
    },
    complaint_rejected: { said: 'Your report was rejected.', open: 'Open it to see the reason.' },
  },
  ar: {
    handover_reported: {
      said: 'أفاد أمين صندوق بأنه سلّمك مكافأة.',
      open: 'افتحها لمعرفة ما إذا كان جوابك لا يزال مطلوبًا.',
    },
    complaint_rejected: { said: 'رُفض بلاغك.', open: 'افتحه لمعرفة السبب.' },
  },
};
const gone = (code: string) => ({ fail: { code, status: 404 } });

async function open(answers: Record<string, unknown>, locale: Locale = 'en') {
  const api = cardsApi({
    [CURRENT]: wallet([]),
    [`/v1/me/rewards/${A}`]: rewardPage(reward('coffee', { id: A })),
    [`/v1/me/complaints/${REPORT}`]: customerComplaintView({ id: REPORT, rewardId: A, shopId: uuid(40) }),
    [DELETION]: { ...account(), request: receipt() },
    [purchasePath(1)]: RETURNED,
    ...answers,
  });
  await render(
    <BackProvider>
      <CustomerHome locale={locale} call={api.call} />
    </BackProvider>,
  );
  await act(async () => {});
  await fireEvent.press(await screen.findByRole('tab', { name: t(locale, 'customer.tab.notices') }));
  await act(async () => {});
  return api;
}

describe.each(LOCALES)('the notices (%s)', (locale) => {
  const text = (key: MessageKey, params = {}) => plain(t(locale, key, params));
  const shop = { shop: 'Cedar Cup' };
  const report = text('notified.report', { reference: '4D69X9YJ' });
  const day = locale === 'en' ? /14 Dec 2026, \d\d:\d\d/ : /14 كانون الأول 2026 في \d\d:\d\d/;

  it('each says what happened, to what and when', async () => {
    await open(
      {
        [NOTICES]: noticesPage([
          changeNotice(1, { change: 21, of: 1 }),
          changeNotice(2, { change: 22, of: 1, fullReturn: true }),
          changeNotice(3, { change: 23, of: 1, fullReturn: null }),
          changeNotice(4, { change: 24, of: 1, kind: 'correction', fullReturn: null }),
          changeNotice(5, { change: 25, of: 1, kind: 'return_correction', fullReturn: null }),
          notice(6, { kind: 'reward_paused' }),
          reportNotice(7, 30, { kind: 'complaint_rejected' }),
          notice(8, { kind: 'pickup_available', pickupUntil: '2026-12-31T20:00:00.000Z' }),
          notice(9, { kind: 'review_resolved' }),
          notice(10, { kind: 'handover_reported' }),
        ]),
      },
      locale,
    );
    const shown = texts();
    for (const sentence of [
      text('notified.lead'),
      text('notified.return.partial', shop),
      text('notified.return.full', shop),
      text('notified.return', shop),
      text('notified.correction', shop),
      text('notified.return_correction', shop),
      text('notified.reward_paused'),
      text('notified.complaint_rejected'),
      text('notified.review_resolved'),
      text('notified.handover_reported'),
      `${report} · Coffee card · `,
      locale === 'en' ? 'pickup deadline: 31 Dec 2026, 22:00.' : 'لاستلام مكافأتك: 31 كانون الأول 2026',
    ])
      expect(shown).toContain(sentence);
    expect(shown).toMatch(day);
    // An unfavorable event is no error.
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a row that opens nothing is no button: an older API, a kind of the future, no record named', async () => {
    await open(
      {
        [NOTICES]: noticesPage([
          older(changeNotice(1, { change: 21, of: 1 })),
          notice(2, { kind: 'gift_card', program: 'RAW' }),
          notice(3, { rewardId: null }),
          deletionNotice(4),
        ]),
      },
      locale,
    );
    const shown = texts();
    for (const key of ['notified.change', 'notified.other', 'notified.reward_ready'] as const) {
      expect(shown).toContain(text(key));
      expect(screen.queryByRole('button', { name: new RegExp(text(key)) })).toBeNull();
    }
    expect(shown).not.toMatch(/RAW|gift_card/);
    expect(screen.getByRole('button', { name: new RegExp(text('notified.deletion_received')) })).toBeTruthy();
    // Without a shop or a program the time is the phone's, and says so.
    expect(shown).toContain(locale === 'en' ? 'your phone’s time' : 'بتوقيت هاتفك');
  });

  it('an old notice tells of its moment, never of what can be collected now (84A, C7.1-01)', async () => {
    await open(
      {
        [NOTICES]: noticesPage([
          notice(1),
          notice(2, { kind: 'reward_resumed' }),
          notice(3, { kind: 'pickup_available', pickupUntil: '2026-11-30T20:00:00.000Z' }),
          notice(4, { kind: 'pickup_available' }),
        ]),
      },
      locale,
    );
    const lines = texts().split('\n');
    for (const sentence of PAST[locale]) {
      expect(lines).toContain(sentence);
      expect(screen.getByRole('button', { name: new RegExp(sentence) })).toBeTruthy();
    }
  });

  it.each([
    [
      'handover_reported',
      notice(1, { kind: 'handover_reported' }),
      { rewardId: null },
      'pickup.notice.title',
    ],
    [
      'complaint_rejected',
      reportNotice(1, 30, { kind: 'complaint_rejected' }),
      { complaintId: null },
      undefined,
    ],
  ] as const)(
    '%s says to open it only when it opens something (84A, C7.1-02)',
    async (kind, named, nameless, title) => {
      const { said, open: toOpen } = OPENING[locale][kind];
      const api = await open(
        { [NOTICES]: noticesPage([named, { ...named, ...nameless, id: uuid(2) }]) },
        locale,
      );
      const lines = texts().split('\n');
      expect(lines.filter((line) => line.startsWith(said))).toEqual([`${said} ${toOpen}`, said]);
      expect(screen.getAllByRole('button', { name: new RegExp(said) })).toHaveLength(1);
      const sent = api.sent.length;
      await fireEvent.press(screen.getByText(said));
      await act(async () => {});
      expect(screen.getByRole('header', { name: text('notices.title') })).toBeTruthy();
      expect(api.sent).toHaveLength(sent);
      await press(new RegExp(toOpen));
      expect(screen.queryByRole('header', { name: text('notices.title') })).toBeNull();
      if (title) expect(screen.getByRole('header', { name: text(title) })).toBeTruthy();
      expect(api.sent.slice(sent)).toEqual([
        kind === 'handover_reported' ? `/v1/me/rewards/${A}` : `/v1/me/complaints/${REPORT}`,
      ]);
    },
  );

  it('a change recorded on an earlier day says when', async () => {
    await open(
      { [NOTICES]: noticesPage([changeNotice(1, { change: 21, of: 1, recordedAt: minutesAgo(3000) })]) },
      locale,
    );
    expect(texts()).toContain(text('record.time.recorded', { date: '' }).trim());
  });

  it('none yet, and a first read that fails and is tried again', async () => {
    const api = await open({ [NOTICES]: { fail: { code: 'network' } } }, locale);
    expect(texts()).not.toContain(text('notified.empty.title'));
    api.answers[NOTICES] = noticesPage([]);
    await press(text('signIn.retry'));
    expect(screen.getByRole('header', { name: text('notified.empty.title') })).toBeTruthy();
    expect(screen.queryByRole('button', { name: text('signIn.retry') })).toBeNull();
  });

  it('a return opens as itself, then its purchase and its reward, and Back returns step by step', async () => {
    await open({ [NOTICES]: noticesPage([changeNotice(-8, { change: 20, of: 1 })]) }, locale);
    const title = (key: MessageKey) => screen.getByRole('header', { name: text(key) });
    await press(new RegExp('Cedar Cup'));
    title('record.return.partial');
    await press(new RegExp(text('record.purchase')));
    title('record.purchase');
    await back(text('common.back'));
    title('record.return.partial');
    await press(text('record.reward'));
    title('pickup.ready.title');
    await back(text('common.back'));
    title('record.return.partial');
    await back(text('common.back'));
    title('notices.title');
  });

  it('what is gone says so once, with a way back and nothing to try again', async () => {
    await open(
      {
        [NOTICES]: noticesPage([reportNotice(1, 30), deletionNotice(2), notice(3)]),
        [`/v1/me/complaints/${REPORT}`]: gone('complaint_not_found'),
        [`/v1/me/rewards/${A}`]: gone('reward_not_found'),
        [DELETION]: account(),
      },
      locale,
    );
    for (const [row, title] of [
      ['notified.complaint_response', 'notified.gone.report.title'],
      ['notified.deletion_received', 'notified.gone.request.title'],
      ['notified.reward_ready', 'pickup.gone.title'],
    ] as const) {
      await press(new RegExp(text(row)));
      expect(screen.getByRole('header', { name: text(title) })).toBeTruthy();
      expect(screen.queryByRole('button', { name: text('signIn.retry') })).toBeNull();
      await back(text('common.back'));
      expect(screen.getByRole('header', { name: text('notices.title') })).toBeTruthy();
    }
  });

  it('the receipt of the deletion request shows the request, and leads back to the notices', async () => {
    await open({ [NOTICES]: noticesPage([deletionNotice(2)]) }, locale);
    await press(new RegExp(text('notified.deletion_received')));
    expect(screen.getByRole('header', { name: text('deletion.done.title') })).toBeTruthy();
    expect(texts()).toContain(REFERENCE);
    expect(screen.queryByRole('button', { name: text('deletion.done.back') })).toBeNull();
    await back(text('common.back'));
    expect(screen.getByRole('header', { name: text('notices.title') })).toBeTruthy();
  });

  it('a next page that fails keeps the rows, and Try again reads it', async () => {
    const api = await open(
      { [NOTICES]: noticesPage([notice(1)], true), [noticesAfter(1)]: { fail: { code: 'network' } } },
      locale,
    );
    await press(text('list.more'));
    expect(texts()).toContain(text('notified.reward_ready'));
    api.answers[noticesAfter(1)] = noticesPage([notice(2, { kind: 'reward_paused' })]);
    await press(text('signIn.retry'));
    expect(texts()).toContain(text('notified.reward_paused'));
    expect(texts()).toContain(text('list.end'));
  });
});
