import { describe, expect, it } from 'vitest';
import { noticeTarget, readNoticesPage, type NoticeRecord } from '../src/notices/index.js';
import { minutesAgo, uuid } from '../../../apps/mobile/test/support/history.js';
import {
  changeNotice,
  deletionNotice,
  notice,
  noticeRows,
  noticesPage,
  older,
  reportNotice,
} from '../../../apps/mobile/test/support/notices.js';

/** The checks of the notices' answers (owner decision 84, C7-F08), and what each notice opens (C7-D01). */
const REWARD = uuid(9100);
const read = (...notices: ReturnType<typeof notice>[]) => readNoticesPage(noticesPage(notices));
const one = (value: ReturnType<typeof notice>) => read(value)?.records[0] as NoticeRecord;

describe('the eleven kinds, each with its own record', () => {
  it.each([
    'reward_ready',
    'reward_resumed',
    'pickup_available',
    'reward_paused',
    'review_resolved',
    'handover_reported',
  ])('%s opens its reward', (kind) => {
    expect(noticeTarget(one(notice(1, { kind })))).toEqual({ kind: 'reward', rewardId: REWARD });
    // The report that led to a pickup does not change where its notice leads.
    const both = one(notice(1, { kind, complaintId: uuid(5) }));
    expect(noticeTarget(both)).toEqual({ kind: 'reward', rewardId: REWARD });
  });

  it.each(['complaint_response', 'complaint_escalated', 'complaint_rejected'])(
    '%s opens its report, never the reward the report is about',
    (kind) =>
      expect(noticeTarget(one(reportNotice(1, 7, { kind })))).toEqual({
        kind: 'report',
        complaintId: uuid(7),
      }),
  );

  it.each([
    ['return', true],
    ['return', false],
    ['return', null],
    ['correction', null],
    ['return_correction', null],
  ])('return_recorded opens its %s (all of it: %s), dated by the change', (kind, fullReturn) => {
    const target = noticeTarget(one(changeNotice(1, { change: 2, of: 3, kind, fullReturn })));
    expect(target).toEqual({
      kind: 'change',
      change: {
        id: uuid(2),
        kind,
        fullReturn,
        recordedAt: minutesAgo(4),
        purchase: { kind: 'sale', id: uuid(3) },
      },
    });
  });

  it('a purchase made during an outage stays one', () => {
    const purchase = { kind: 'outage_claim', id: uuid(3) };
    expect(one(changeNotice(1, { change: 2, of: 3, purchase })).change?.purchase).toEqual(purchase);
  });

  it('deletion_received opens the request', () =>
    expect(noticeTarget(one(deletionNotice(1)))).toEqual({ kind: 'deletion' }));
});

describe('what is not known is not claimed', () => {
  it('an answer from before decision 84 names no change: a row that opens nothing', () => {
    const row = one(older(changeNotice(1, { change: 2, of: 3 })));
    expect(row).toMatchObject({ kind: 'return_recorded', change: null, shop: null, timeZone: null });
    expect(noticeTarget(row)).toBeNull();
    // Its rewards and reports open as before.
    expect(noticeTarget(one(older(notice(1))))).toEqual({ kind: 'reward', rewardId: REWARD });
    expect(noticeTarget(one(older(reportNotice(1, 7))))).toEqual({ kind: 'report', complaintId: uuid(7) });
  });

  it('a kind of the future is a plain row, whatever else it says', () => {
    const row = one(notice(1, { kind: 'reward_gifted', shop: 7, change: 'x', program: '' }));
    expect(row).toMatchObject({ kind: 'other', rewardId: null, program: null, change: null });
    expect(noticeTarget(row)).toBeNull();
  });

  it('a kind of change of the future is a change nobody names', () => {
    const row = one(changeNotice(1, { change: 2, of: 3, kind: 'exchange' }));
    expect(row).toMatchObject({ kind: 'return_recorded', change: null, shop: 'Cedar Cup' });
    expect(noticeTarget(row)).toBeNull();
  });

  it.each(['reward_paused', 'complaint_response'])('%s without its record opens nothing', (kind) => {
    for (const nothing of [null, undefined])
      expect(noticeTarget(one(notice(1, { kind, rewardId: nothing, complaintId: nothing })))).toBeNull();
  });

  it('the times of a notice and of its change are two times, and neither judges the other', () => {
    // The clocks of two processes: a notice may even seem older than its change.
    const row = one(changeNotice(10, { change: 2, of: 3, recordedAt: minutesAgo(9) }));
    expect(row).toMatchObject({ deliveredAt: minutesAgo(10), change: { recordedAt: minutesAgo(9) } });
  });
});

describe('a damaged or contradictory page is refused whole', () => {
  const change = (over: object) => changeNotice(1, { change: 2, of: 3, ...over });
  it.each<[string, Record<string, unknown>]>([
    ['no ID', { ...notice(1), id: undefined }],
    ['an ID that is none', notice(1, { id: '../wallet' })],
    ['no kind', { ...notice(1), kind: undefined }],
    ['an unreadable date', notice(1, { deliveredAt: 'yesterday' })],
    ['a day that does not exist', notice(1, { deliveredAt: '2026-02-30T10:00:00.000Z' })],
    ['a zone that does not exist', notice(1, { timeZone: 'Asia/Nowhere' })],
    ['a reward that is no ID', notice(1, { rewardId: 7 })],
    ['a path for a reward', notice(1, { rewardId: '../wallet' })],
    ['a report that is no ID', reportNotice(1, 7, { complaintId: 'x' })],
    ['a program without a name', notice(1, { program: ' ' })],
    ['a deadline on another kind', notice(1, { pickupUntil: minutesAgo(0) })],
    [
      'a deadline without its zone',
      notice(1, { kind: 'pickup_available', pickupUntil: minutesAgo(0), timeZone: null }),
    ],
    ['a deadline that is no time', notice(1, { kind: 'pickup_available', pickupUntil: 'soon' })],
    ['a change that is no object', { ...change({}), change: 'return' }],
    ['a change without an ID', change({ id: undefined })],
    ['a change without its time', change({ recordedAt: undefined })],
    ['a change without its purchase', change({ purchase: null })],
    ['a purchase of no kind', change({ purchase: { kind: 'gift', id: uuid(3) } })],
    ['an extent that is no answer', change({ fullReturn: 'all' })],
    ['a correction with an extent', change({ kind: 'correction', fullReturn: true })],
    ['a change without its shop', { ...change({}), shop: null }],
    ['a change without its zone', { ...change({}), timeZone: null }],
  ])('%s', (_name, broken) => {
    expect(read(broken as never)).toBeNull();
    // One bad notice never leaves a shorter list that looks whole.
    expect(readNoticesPage({ notices: [notice(0), broken], nextCursor: null })).toBeNull();
  });

  it.each([null, 'x', [], {}, { notices: null }, { notices: [null], nextCursor: null }])(
    'no page: %j',
    (answer) => expect(readNoticesPage(answer)).toBeNull(),
  );
});

describe('the order and the next page', () => {
  it('newest first; notices of one instant stay as the server ordered them', () => {
    const same = [3, 9, 1].map((n) => notice(n, { deliveredAt: minutesAgo(5) }));
    expect(read(...same)?.records.map(({ id }) => id)).toEqual(same.map(({ id }) => id));
    expect(read(notice(2), notice(1))).toBeNull();
  });

  it('a notice told twice is shown once; told in two ways it refuses the page', () => {
    expect(read(notice(1), notice(1), notice(2))?.records).toHaveLength(2);
    expect(read(notice(1), notice(1, { kind: 'reward_paused' }))).toBeNull();
  });

  it.each([
    ['another list', `history-purchase.${uuid(2)}`],
    ['another notice', `notices.${uuid(1)}`],
    ['no ID', 'notices.2'],
    ['not text', 7],
  ])('a place of %s is refused', (_name, nextCursor) => {
    const notices = [notice(1), notice(2)];
    expect(readNoticesPage({ notices, nextCursor })).toBeNull();
    expect(readNoticesPage(noticesPage(notices, true))?.nextCursor).toBe(`notices.${uuid(2)}`);
  });

  /** The page of the notices `from` to `to`, with the numbers that came with it. */
  const counted = (from: number, to: number, more: boolean, numbers: object) => ({
    ...noticesPage(noticeRows(from, to), more),
    ...numbers,
  });
  it.each([
    ['an account without notices', 1, 0, false, { arrived: 0, seen: 0 }],
    ['all of them on one page', 1, 2, false, { arrived: 2, seen: 1 }],
    ['the first 20 of 30', 1, 20, true, { arrived: 30, seen: 0 }],
    ['the first 20 of 21', 1, 20, true, { arrived: 21, seen: 21 }],
    ['an API without the numbers', 1, 2, false, {}],
    ['the same, its list empty', 1, 0, false, {}],
  ])('a first page can be %s', (_name, from, to, more, numbers) =>
    expect(readNoticesPage(counted(from, to, more, numbers))?.records).toHaveLength(to - from + 1),
  );

  it.each([
    ['empty, although some arrived', 1, 0, false, { arrived: 3, seen: 0 }],
    ['empty, although all were seen', 1, 0, false, { arrived: 3, seen: 3 }],
    ['more than arrived', 1, 2, false, { arrived: 1, seen: 0 }],
    ['the last one with fewer than arrived', 1, 2, false, { arrived: 3, seen: 0 }],
    ['followed by another when all are here', 1, 2, true, { arrived: 2, seen: 0 }],
    ['one number only', 1, 2, false, { arrived: 2 }],
    ['the other number only', 1, 2, false, { seen: 0 }],
    ['more seen than arrived', 1, 2, false, { arrived: 2, seen: 3 }],
    ['a number below zero', 1, 2, false, { arrived: 2, seen: -1 }],
    ['a number that is text', 1, 2, false, { arrived: '2', seen: 0 }],
    ['a broken number', 1, 2, false, { arrived: 2.5, seen: 0 }],
  ])('a first page cannot be %s (decision 87A, C8-02)', (_name, from, to, more, numbers) =>
    expect(readNoticesPage(counted(from, to, more, numbers))).toBeNull(),
  );

  it.each([
    [false, 22, true],
    [false, 25, true],
    [false, 21, false],
    [true, 23, true],
    [true, 22, false],
  ])('below 20 others, two more (another page: %s) with %i arrived: %s', (more, arrived, good) =>
    expect(readNoticesPage(counted(21, 22, more, { arrived, seen: 0 }), { above: 20 }) !== null).toBe(good),
  );

  it('fewer arrived than the app already shows cannot be; a notice told twice counts once', () => {
    const page = counted(1, 2, false, { arrived: 2, seen: 0 });
    expect(readNoticesPage(page, { shown: 2 })).not.toBeNull();
    expect(readNoticesPage(page, { shown: 3 })).toBeNull();
    const twice = { ...noticesPage([notice(1), notice(1)]), arrived: 1, seen: 0 };
    expect(readNoticesPage(twice)?.records).toHaveLength(1);
  });

  it('an empty page promises nothing', () => {
    expect(read()).toEqual({ records: [], nextCursor: null });
    expect(readNoticesPage({ notices: [], nextCursor: `notices.${uuid(1)}` })).toBeNull();
  });
});
