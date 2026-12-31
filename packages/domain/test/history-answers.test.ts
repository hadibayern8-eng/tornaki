import { describe, expect, it } from 'vitest';
import { readHistoryPage, readPurchaseRecord } from '../src/history/index.js';
import {
  COFFEE,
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
  report,
  row,
  rows,
  uuid,
  waiting,
} from '../../../apps/mobile/test/support/history.js';

/** The checks of the history's answers (owner decision 82, F05): what is refused, and what is kept. */
const ref = (n = 1, kind: 'sale' | 'outage_claim' = 'sale') => ({ kind, id: uuid(n) });
const page = (...items: ReturnType<typeof row>[]) => readHistoryPage(historyPage(items));

describe('a page of the history', () => {
  it('keeps the eight known kinds, each with what it opens', () => {
    const read = page(
      row(1, { state: 'waiting' }),
      outage(2),
      change(3, 1),
      change(4, 1, { kind: 'correction', fullReturn: null }),
      change(5, 1, { kind: 'return_correction', fullReturn: null }),
      earned(6),
      collected(7, 6),
      report(8),
    );
    expect(read?.records.map(({ kind }) => kind)).toEqual([
      'purchase',
      'outage_purchase',
      'return',
      'correction',
      'return_correction',
      'reward_earned',
      'reward_collected',
      'complaint',
    ]);
    expect(read?.records[6]).toMatchObject({ identity: `reward_collected:${uuid(7)}`, rewardId: uuid(6) });
    // The server's own words about a claim are not the customer's.
    expect(read?.records[0]?.detail).toBeNull();
  });

  it('a kind of the future is a plain row that names no reward, purchase or raw value', () => {
    const future = row(1, {
      kind: 'gift_card',
      detail: 'RAW',
      reference: 'RAW',
      rewardId: uuid(5),
      state: 'RAW',
    });
    expect(page(future)?.records[0]).toEqual({
      kind: 'other',
      id: uuid(1),
      identity: `gift_card:${uuid(1)}`,
      at: minutesAgo(1),
      shop: 'Cedar Cup',
      program: null,
      detail: null,
      reference: null,
      state: null,
      purchase: null,
      rewardId: null,
      timeZone: 'Asia/Beirut',
      purchasedAt: null,
      fullReturn: null,
    });
  });

  it('an answer from before the decision says less, and nothing is made up for it', () => {
    const { kind, id, at, shop, program: name, detail, reference } = row(1);
    const read = readHistoryPage({
      items: [{ kind, id, at, shop, program: name, detail, reference }],
      nextCursor: null,
    });
    expect(read?.records[0]).toMatchObject({
      state: null,
      purchase: null,
      timeZone: null,
      purchasedAt: null,
    });
  });

  it.each<[string, Record<string, unknown>]>([
    ['a malformed ID', { id: 'not-an-id' }],
    ['a date that does not exist', { at: '2026-02-30T10:00:00.000Z' }],
    ['no date', { at: null }],
    ['an unknown zone', { timeZone: 'Mars/Olympus' }],
    ['an unknown state', { state: 'maybe' }],
    ['an empty shop name', { shop: ' ' }],
    ['a purchase of another ID', { purchase: { kind: 'sale', id: uuid(9) } }],
    ['a purchase of the other kind', { purchase: { kind: 'outage_claim', id: uuid(1) } }],
    ['a purchase made after it was claimed', { purchasedAt: minutesAgo(-1) }],
    ['a purchase that names a reward', { rewardId: uuid(4) }],
    ['a purchase that is a full return', { fullReturn: true }],
  ])('refuses the whole page for %s', (_, over) => {
    expect(page(row(0), row(1, over))).toBeNull();
  });

  it.each([
    ['a waiting outage purchase', outage(1, { state: 'waiting' })],
    ['a return with a state', change(1, 2, { state: 'complete' })],
    ['a reward without its program', earned(1, { program: null })],
    ['a reward earned under another ID', earned(1, { rewardId: uuid(2) })],
    ['a report that names a purchase', report(1, { purchase: { kind: 'sale', id: uuid(2) } })],
  ])('refuses %s', (_, item) => {
    expect(page(item)).toBeNull();
  });

  it('refuses rows out of order and one record told two ways; the same row twice is one', () => {
    expect(page(row(2), row(1))).toBeNull();
    expect(page(row(1), row(1, { state: 'cancelled' }))).toBeNull();
    expect(page(row(1), row(1))?.records).toHaveLength(1);
    // One ID under two kinds is two records.
    expect(page(row(1), change(1, 1))?.records).toHaveLength(2);
  });

  it('a next page continues from the last record of this one, and from nothing else', () => {
    const items = rows(1, 3);
    expect(readHistoryPage(historyPage(items, true))?.nextCursor).toBe(`history-purchase.${uuid(3)}`);
    for (const nextCursor of [
      undefined,
      7,
      'garbage',
      `history-purchase.${uuid(2)}`,
      `history-return.${uuid(3)}`,
      `shop-history-purchase.${uuid(3)}`,
    ])
      expect(readHistoryPage({ items, nextCursor }), String(nextCursor)).toBeNull();
    expect(readHistoryPage({ items: [], nextCursor: `history-purchase.${uuid(3)}` })).toBeNull();
    for (const answer of [
      null,
      'text',
      [],
      {},
      { items: null, nextCursor: null },
      { items: [null], nextCursor: null },
    ])
      expect(readHistoryPage(answer)).toBeNull();
  });
});

describe('one purchase', () => {
  const read = (answer: unknown, asked = ref()) => readPurchaseRecord(answer, asked);

  it('reads a completed, a waiting and a cancelled one', () => {
    expect(read(purchase(1))?.programs[0]).toMatchObject({ programId: COFFEE, balanceBefore: 7 });
    expect(read(waiting(1))?.state).toBe('waiting');
    expect(read(cancelled(1))?.state).toBe('cancelled');
    expect(read(purchase(1, {}, { programs: [] }))?.programs).toEqual([]);
    // A version that can no longer be read leaves its program without terms.
    expect(read(purchase(1, {}, { programs: [program({ terms: null })] }))?.programs[0]?.terms).toBeNull();
  });

  it('reads an outage purchase with its three times', () => {
    const over = {
      kind: 'outage_claim',
      approvedAt: '2026-12-14T12:00:00.000Z',
      reference: null,
      shopName: null,
    };
    expect(read(purchase(1, over), ref(1, 'outage_claim'))?.approvedAt).toBe('2026-12-14T12:00:00.000Z');
    expect(read(purchase(1, { ...over, approvedAt: null }), ref(1, 'outage_claim'))).toBeNull();
    expect(read(purchase(1, { ...over, approvedAt: minutesAgo(5) }), ref(1, 'outage_claim'))).toBeNull();
  });

  it.each<[string, Record<string, unknown>]>([
    ['another purchase', { id: uuid(2) }],
    ['the other kind', { kind: 'outage_claim' }],
    ['a payment confirmed while it waits', { state: 'waiting', settledAt: '2026-12-14T08:40:00.000Z' }],
    ['a cancelled one without its time', { state: 'cancelled' }],
    ['a completed one with a cancellation', { cancelledAt: '2026-12-14T08:40:00.000Z' }],
    ['claimed before it was bought', { claimedAt: '2026-12-14T08:19:00.000Z' }],
    ['a day that does not exist', { businessDate: '2026-02-30' }],
    ['an amount without its currency', { amount: { minor: 900 } }],
    ['a currency nobody knows', { amount: { minor: 900, currency: 'EUR' } }],
    ['a negative amount', { amount: { minor: -1, currency: 'USD' } }],
    ['a fraction of a cent', { amount: { minor: 9.5, currency: 'USD' } }],
  ])('refuses %s', (_, over) => {
    expect(read(purchase(1, over))).toBeNull();
  });

  it.each<[string, Record<string, unknown>]>([
    ['balances that do not add up', { balanceAfter: 11 }],
    ['half a movement', { balanceBefore: null }],
    ['a credit that waits, of a completed purchase', { status: 'provisional' }],
    ['a rule that is not whole', { terms: { earning: { mechanic: 'stamps' } } }],
  ])('refuses a program with %s', (_, over) => {
    expect(read(purchase(1, {}, { programs: [program(over)] }))).toBeNull();
  });

  const withChanges = (...changes: unknown[]) => read(purchase(1, {}, { changes }));
  it('reads returns, corrections and corrected returns in their order', () => {
    const fixed = changed(21, {
      kind: 'return_correction',
      corrects: uuid(20),
      recordedAt: minutesAgo(-61),
      lines: [line({ delta: -1, quantityBefore: 2, quantityAfter: 3, balanceBefore: 9, balanceAfter: 10 })],
    });
    expect(withChanges(changed(20), fixed)?.changes).toHaveLength(2);
    // Below nothing after a return is possible, and shown as it is.
    const below = line({ balanceBefore: 0, balanceAfter: -1 });
    expect(withChanges(changed(20, { lines: [below] }))?.changes[0]?.lines[0]?.balanceAfter).toBe(-1);
    // The return it corrects is not there, or comes later.
    expect(withChanges(fixed)).toBeNull();
    expect(withChanges(fixed, changed(20))).toBeNull();
  });

  it.each<[string, Record<string, unknown>]>([
    ['a program the purchase never counted for', { lines: [line({ programId: uuid(9) })] }],
    ['a movement that does not add up', { lines: [line({ balanceAfter: 8 })] }],
    ['an ended program that moved', { lines: [line({ outcome: 'program_ended' })] }],
    ['an effect nobody knows', { lines: [line({ rewardEffect: 'doubled' })] }],
    ['a full correction', { kind: 'correction', fullReturn: true }],
    ['no reason', { reason: '' }],
    [
      'an open review that ended',
      {
        lines: [line({ review: { status: 'open', outcome: null, reason: null, resolvedAt: minutesAgo(0) } })],
      },
    ],
  ])('refuses a change with %s', (_, over) => {
    expect(withChanges(changed(20, over))).toBeNull();
  });

  it('refuses a change of a purchase that never became final', () => {
    expect(read({ ...waiting(1), changes: [changed(20)] })).toBeNull();
  });
});
