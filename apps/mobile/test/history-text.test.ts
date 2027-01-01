import { afterEach, describe, expect, it } from 'vitest';
import { readHistoryPage, readPurchaseRecord, type HistoryRecord } from '@tornaki/domain/history';
import { LOCALES, type Locale } from '@tornaki/i18n';
import { customerUi } from '../src/customer-ui';
import {
  canOpen,
  changeLines,
  changeTitle,
  programLines,
  purchaseLead,
  purchaseTimes,
  recordLines,
  recordTitle,
} from '../src/history/history-text';
import { publishedTerms } from '../src/wallet/program-text';
import {
  PAUSING,
  TERMS,
  changed,
  collected,
  earned,
  historyPage,
  line,
  outage,
  program,
  purchase,
  row,
  uuid,
  waiting,
} from './support/history';

/**
 * What the history says (owner decision 82): above all when. Every time is the shop's or the program's, whatever
 * zone the phone is in, at midnight and on both changes of the clock.
 */
const plain = (text: string) =>
  text.replace(/[\u2060\u2066-\u2069\u200e\u200f]/g, '').replace(/[\u00a0\u202f]/g, ' ');
const ui = (locale: Locale = 'en') => customerUi(locale);
const record = (item: ReturnType<typeof row>): HistoryRecord => {
  const read = readHistoryPage(historyPage([item]));
  if (!read?.records[0]) throw new Error('refused');
  return read.records[0];
};
const of = (answer: unknown, kind: 'sale' | 'outage_claim' = 'sale') => {
  const read = readPurchaseRecord(answer, { kind, id: uuid(1) });
  if (!read) throw new Error('refused');
  return read;
};
const lines = (item: ReturnType<typeof row>, locale: Locale = 'en') =>
  recordLines(record(item), ui(locale)).map(plain);

const PHONE = process.env.TZ;
afterEach(() => {
  if (PHONE === undefined) delete process.env.TZ;
  else process.env.TZ = PHONE;
});

describe.each([
  ['Asia/Beirut', -120],
  ['America/New_York', 300],
  ['Asia/Tokyo', -540],
])('F03: on a phone in %s', (zone, offset) => {
  const onPhone = () => {
    process.env.TZ = zone;
    // The phone really is there: its own clock says so.
    expect(new Date('2026-12-14T12:00:00Z').getTimezoneOffset()).toBe(offset);
  };

  it.each([
    ['just before midnight', '2026-12-14T21:59:00.000Z', '14 Dec 2026, 23:59'],
    ['just after midnight', '2026-12-14T22:00:00.000Z', '15 Dec 2026, 00:00'],
    // Beirut's clocks go from 00:00 to 01:00 on 28 March 2027, and from 24:00 back to 23:00 on 30 October 2027.
    ['the minute before the clocks go forward', '2027-03-27T21:59:00.000Z', '27 Mar 2027, 23:59'],
    ['the minute after it', '2027-03-27T22:00:00.000Z', '28 Mar 2027, 01:00'],
    ['the hour before the clocks go back', '2027-10-30T20:30:00.000Z', '30 Oct 2027, 23:30'],
    ['the same hour again', '2027-10-30T21:30:00.000Z', '30 Oct 2027, 23:30'],
    ['the day after', '2027-10-30T22:00:00.000Z', '31 Oct 2027, 00:00'],
  ])('%s, a purchase in Beirut is dated by the shop', (_, at, shown) => {
    onPhone();
    expect(lines(row(1, { at, purchasedAt: at }))).toEqual([`Cedar Cup · ${shown}`]);
    const over = { purchasedAt: at, claimedAt: at, businessDate: '2020-01-01' };
    expect(purchaseTimes(of(purchase(1, over)), ui()).map(plain)[0]).toBe(`Bought: ${shown}`);
  });

  it('a reward is dated by its program, and its collection by the shop', () => {
    onPhone();
    const at = '2026-12-14T22:30:00.000Z';
    expect(lines(earned(1, { at, timeZone: 'Asia/Dubai' }))).toEqual(['Coffee card · 15 Dec 2026, 02:30']);
    expect(lines(collected(1, 2, { at }))).toEqual(['Coffee card · Cedar Cup · 15 Dec 2026, 00:30']);
  });
});

describe('R07: which time it is', () => {
  it('bought before midnight and claimed after it: both days are told', () => {
    const item = row(1, { purchasedAt: '2026-12-14T21:57:00.000Z', at: '2026-12-14T22:10:00.000Z' });
    expect(lines(item)).toEqual([
      'Cedar Cup · 14 Dec 2026, 23:57',
      'Added to your account: 15 Dec 2026, 00:10',
    ]);
    const answer = purchase(1, { purchasedAt: item.purchasedAt, claimedAt: item.at });
    expect(purchaseTimes(of(answer), ui()).map(plain)).toEqual([
      'Bought: 14 Dec 2026, 23:57',
      'Added to your account: 15 Dec 2026, 00:10',
      'All times are in Asia/Beirut.',
    ]);
  });

  it('F06: an outage purchase shows when it was bought, and the approval as such', () => {
    const at = '2026-12-16T09:00:00.000Z';
    expect(lines(outage(1, { at }))).toEqual([
      'Cedar Cup · 14 Dec 2026, 10:19',
      'Approved by the shop: 16 Dec 2026, 11:00',
    ]);
    const answer = purchase(1, {
      kind: 'outage_claim',
      approvedAt: at,
      shopName: null,
      claimedAt: '2026-12-14T08:22:00.000Z',
    });
    expect(purchaseTimes(of(answer, 'outage_claim'), ui()).map(plain)).toEqual([
      'Bought: 14 Dec 2026, 10:19',
      'Receipt sent: 14 Dec 2026, 10:22',
      'Approved by the shop: 16 Dec 2026, 11:00',
      'All times are in Asia/Beirut.',
    ]);
  });

  it('a payment is confirmed only when the server says when; a business day of its own is told', () => {
    const times = (over: Record<string, unknown>) =>
      purchaseTimes(of(purchase(1, over)), ui())
        .map(plain)
        .join('\n');
    expect(times({})).not.toContain('Payment');
    expect(times({ settledAt: '2026-12-14T08:40:00.000Z' })).toContain(
      'Payment confirmed: 14 Dec 2026, 10:40',
    );
    expect(times({ businessDate: '2026-12-13' })).toContain('Shop business date: 13 Dec 2026');
  });

  it('from an API that names no zone, no date is guessed', () => {
    const { kind, id, at, shop, program: name, detail, reference } = row(1);
    expect(lines({ kind, id, at, shop, program: name, detail, reference })).toEqual(['Cedar Cup']);
  });
});

describe('titles and what opens', () => {
  it('a return is partial, full, or only a return when that is not known', () => {
    const titled = (fullReturn: boolean | null) => recordTitle({ kind: 'return', fullReturn }, ui());
    expect([false, true, null].map(titled)).toEqual([
      'Partial return',
      'Full return recorded',
      'Return recorded',
    ]);
  });

  it('a kind of the future is named plainly and leads nowhere', () => {
    const future = record(row(1, { kind: 'gift_card' }));
    expect(recordTitle(future, ui())).toBe('Activity recorded');
    expect(canOpen(future)).toBe(false);
  });

  it('every other kind leads somewhere', () => {
    for (const item of [row(1), outage(1), earned(1), collected(1, 2)])
      expect(canOpen(record(item))).toBe(true);
  });
});

describe('amounts and balances are what was recorded', () => {
  const counted = (over: Record<string, unknown>, locale: Locale = 'en') => {
    const read = of(purchase(1, {}, { programs: [program(over)] })).programs[0];
    return read ? programLines(read, ui(locale)).map(plain) : [];
  };
  it('a completed card, in English and Arabic', () => {
    expect(counted({})).toEqual([
      'Items counted: 3',
      '7 → 10 stamps',
      'This purchase completed your card.',
      'Terms version 2',
    ]);
    expect(counted({}, 'ar')).toEqual([
      'العناصر المحتسبة: 3',
      'من 7 إلى 10 أختام',
      'اكتملت بطاقتك بهذا الشراء.',
      'إصدار الشروط 2',
    ]);
  });

  it('what it counts now stands beside what it counted then', () => {
    const since = (...changes: unknown[]) => {
      const read = of(purchase(1, {}, { changes })).programs[0];
      return read ? programLines(read, ui()).map(plain) : [];
    };
    const two = line({ delta: 2, quantityAfter: 1, balanceAfter: 8 });
    expect(since(changed(20, { lines: [two] }))).toContain('Counts now, after changes: 1 stamp');
    const none = { outcome: 'unchanged', quantityAfter: 3, balanceBefore: null, balanceAfter: null };
    expect(since(changed(20, { lines: [line(none)] })).join()).not.toContain('Counts now');
  });

  it('spend is money of its own currency; without the terms a number says nothing', () => {
    const spend = { mechanic: 'points', threshold: 100, currency: 'LBP', unitMinor: 1000, pointsPerUnit: 1 };
    const terms = { ...program().terms, earning: spend };
    expect(counted({ terms, counted: 90_000 })[0]).toContain('90,000');
    expect(counted({ terms: null })).toEqual(['Terms version 2']);
  });

  it('nothing is counted before the payment, and the words say so', () => {
    const read = of(waiting(1));
    expect(purchaseLead(read, ui())).toContain('has not confirmed the payment');
    expect(read.programs.flatMap((entry) => programLines(entry, ui())).map(plain)).toEqual([
      'Once the payment is confirmed: 3 stamps',
      'Terms version 2',
    ]);
  });

  it('a name of then is shown with the one of now', () => {
    expect(counted({ currentName: 'Royal' })[0]).toBe('Now called Royal');
  });
});

describe('returns and corrections', () => {
  const told = (
    change: Record<string, unknown>,
    over: Record<string, unknown>,
    locale: Locale = 'en',
    terms: unknown = TERMS,
  ) => {
    const changes = [changed(20, { ...change, lines: [line(over)] })];
    const read = of(purchase(1, {}, { programs: [program({ terms })], changes }));
    const [first] = read.changes;
    if (!first?.lines[0]) throw new Error('no change');
    const rule = read.programs[0]?.terms?.earning ?? null;
    return {
      title: changeTitle(first, ui(locale)),
      lines: changeLines(first, first.lines[0], rule, ui(locale)).map(plain),
    };
  };

  it('what came back, the balance around it, and the reward', () => {
    expect(told({}, { rewardEffect: 'paused', rewardId: uuid(9100) }, 'en', PAUSING)).toEqual({
      title: 'Partial return',
      lines: [
        'Items returned: 1',
        'Your balance moved from 10 to 9 stamps.',
        'After this, the purchase counted for: 2 stamps',
        'Your reward was paused until you qualify again.',
      ],
    });
    expect(told({}, {}, 'ar').lines[1]).toBe('انتقل رصيدك من 10 إلى 9 أختام.');
  });

  it('a balance below nothing keeps its sign', () => {
    expect(told({}, { balanceBefore: 0, balanceAfter: -1 }).lines[1]).toBe(
      'Your balance moved from 0 to -1 stamp.',
    );
  });

  it('a correction is a difference, with its direction', () => {
    const over = { delta: -1 };
    expect(told({ kind: 'correction' }, over).lines[0]).toBe('Items corrected by: −1');
    expect(
      told({ kind: 'correction' }, { delta: 2, quantityBefore: 3, quantityAfter: 5, balanceAfter: 12 })
        .lines[0],
    ).toBe('Items corrected by: +2');
  });

  it('decision 82A, C6-02: an unchanged balance is only said when it is known', () => {
    const SAME = { en: 'Your balance did not change.', ar: 'لم يتغيّر رصيدك.' };
    const unchanged = { outcome: 'unchanged', quantityAfter: 3, balanceBefore: null, balanceAfter: null };
    const unknown = { balanceBefore: null, balanceAfter: null };
    for (const locale of LOCALES) {
      expect(told({}, unchanged, locale).lines[1]).toBe(SAME[locale]);
      expect(told({}, unknown, locale).lines).not.toContain(SAME[locale]);
      expect(told({}, {}, locale, null).lines).not.toContain(SAME[locale]);
    }
    expect(told({}, unknown).lines).toEqual([
      'Items returned: 1',
      'The balance after this change is not available.',
      'After this, the purchase counted for: 2 stamps',
    ]);
    expect(told({}, unknown, 'ar').lines[1]).toBe('الرصيد بعد هذا التعديل غير متوفّر.');
    // Without the terms a number has no unit; the numbers themselves were recorded.
    expect(told({}, {}, 'en', null).lines).toEqual(['Your balance moved from 10 to 9.']);
    expect(told({}, { balanceBefore: 0, balanceAfter: -1 }, 'en', null).lines).toEqual([
      'Your balance moved from 0 to -1.',
    ]);
    expect(told({}, {}, 'ar', null).lines).toEqual(['انتقل رصيدك من 10 إلى 9.']);
    expect(told({}, unchanged, 'en', null).lines).toEqual([SAME.en]);
  });

  it('an ended program says that nothing changed in it', () => {
    const over = { outcome: 'program_ended', quantityAfter: 3, balanceBefore: null, balanceAfter: null };
    expect(told({}, over).lines).toEqual([
      'Items returned: 1',
      'This program had already ended. Nothing changed in it.',
    ]);
  });

  it('the review of a collected reward is the title, open and closed, with the shop’s own words', () => {
    const open = { status: 'open', outcome: null, reason: null, resolvedAt: null };
    const effect = { rewardEffect: 'review_opened', rewardId: uuid(9100) };
    expect(told({}, { ...effect, review: open })).toMatchObject({
      title: 'Collected reward in review',
    });
    const closed = {
      status: 'resolved',
      outcome: 'new_outcome',
      reason: 'أبقي عليها',
      resolvedAt: '2026-12-15T08:00:00.000Z',
    };
    const read = told({}, { ...effect, review: closed });
    expect(read.title).toBe('Manager review closed');
    expect(read.lines.at(-1)).toBe('Return reviewed by the shop. أبقي عليها');
  });
});

describe.each(LOCALES)('the original terms (%s)', (locale) => {
  it('are those of the version, to its own end', () => {
    const { terms } = of(purchase(1)).programs[0] ?? {};
    if (!terms) throw new Error('no terms');
    const said = publishedTerms(terms, ui(locale)).map(plain).join('\n');
    expect(said).toContain('Coffee cup');
    expect(said).toContain('2026');
    expect(said).toMatch(/22:00|10:00/);
  });
});
