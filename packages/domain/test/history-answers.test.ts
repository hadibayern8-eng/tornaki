import { describe, expect, it } from 'vitest';
import { readHistoryPage, readPurchaseRecord } from '../src/history/index.js';
import type { EarningInputs, EarningRule } from '../src/programs/terms.js';
import {
  applyCorrection,
  applyFullReturn,
  applyReturn,
  applyReturnCorrection,
  creditField,
  targetQuantity,
  type ChangeResult,
} from '../src/rewards/returns.js';
import {
  COFFEE,
  PAUSING,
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
    ['claimed before it was bought', { claimedAt: minutesAgo(2) }],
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

describe('decision 82A, C6-02: quantities and balances that contradict each other', () => {
  const read = (changes: unknown[], over: Record<string, unknown> = {}) =>
    readPurchaseRecord(purchase(1, {}, { programs: [program(over)], changes }), ref());
  const step = (n: number, from: number, to: number, over: Record<string, unknown> = {}) =>
    changed(n, {
      recordedAt: minutesAgo(-n),
      lines: [
        line({
          quantityBefore: from,
          quantityAfter: to,
          balanceBefore: 10,
          balanceAfter: 10 + to - from,
          ...(from === to && { outcome: 'unchanged', balanceBefore: null, balanceAfter: null }),
        }),
      ],
      ...over,
    });
  const correction = { kind: 'correction', fullReturn: null };

  it.each<[string, unknown[], Record<string, unknown>]>([
    ['case C: 42 now, after a change that left 2', [step(20, 3, 2)], { countsNow: 42 }],
    ['a first change that starts from another number', [step(20, 5, 4)], {}],
    ['a change that does not follow the one before it', [step(20, 3, 2), step(21, 1, 0)], {}],
    ['another number now although nothing changed it', [], { countsNow: 1 }],
    ['one program told twice in one change', [changed(20, { lines: [line(), line()] })], {}],
    ['a movement called unchanged', [changed(20, { lines: [line({ outcome: 'unchanged' })] })], {}],
    [
      'a recalculation that moved nothing',
      [changed(20, { lines: [line({ quantityAfter: 3, balanceAfter: 10 })] })],
      {},
    ],
    ['a return of less than nothing', [changed(20, { lines: [line({ delta: -1 })] })], {}],
    [
      'an effect on the reward without a movement',
      [
        changed(20, {
          lines: [
            line({
              outcome: 'unchanged',
              quantityAfter: 3,
              balanceBefore: null,
              balanceAfter: null,
              rewardEffect: 'paused',
            }),
          ],
        }),
      ],
      {},
    ],
  ])('refuses %s', (_, changes, over) => {
    expect(read(changes, over)).toBeNull();
  });

  it('refuses a changed purchase that says nothing changed it', () => {
    const answer = purchase(1, {}, { changes: [step(20, 3, 2)] });
    const programs = [{ ...answer.programs[0], countsNow: null }];
    expect(readPurchaseRecord({ ...answer, programs }, ref())).toBeNull();
  });

  it.each<[string, unknown[], number]>([
    ['a partial and then a full return', [step(20, 3, 2), step(21, 2, 0, { fullReturn: true })], 0],
    ['a correction upwards', [step(20, 3, 5, correction)], 5],
    [
      'a return and its correction',
      [
        step(20, 3, 2),
        changed(21, {
          recordedAt: minutesAgo(-21),
          kind: 'return_correction',
          fullReturn: null,
          corrects: uuid(20),
          lines: [
            line({ delta: -1, quantityBefore: 2, quantityAfter: 3, balanceBefore: 9, balanceAfter: 10 }),
          ],
        }),
      ],
      3,
    ],
    ['a return that changed nothing', [step(20, 3, 3)], 3],
    // Recorded in one instant, their order is not known.
    [
      'two changes of one instant, told the other way round',
      [step(20, 2, 1), step(21, 3, 2, { recordedAt: minutesAgo(-20) })],
      1,
    ],
  ])('keeps %s', (_, changes, now) => {
    expect(read(changes, { countsNow: now })?.programs[0]?.countsNow).toBe(now);
  });

  it('keeps an ended program between two others, and balances that other purchases moved meanwhile', () => {
    const ended = changed(21, {
      recordedAt: minutesAgo(-21),
      lines: [
        line({
          outcome: 'program_ended',
          quantityBefore: 2,
          quantityAfter: 2,
          balanceBefore: null,
          balanceAfter: null,
        }),
      ],
    });
    expect(read([step(20, 3, 2), ended])?.changes).toHaveLength(2);
    const later = changed(21, {
      recordedAt: minutesAgo(-21),
      lines: [line({ quantityBefore: 2, quantityAfter: 1, balanceBefore: 31, balanceAfter: 30 })],
    });
    expect(read([step(20, 3, 2), later])?.changes).toHaveLength(2);
  });

  it('keeps a recalculation whose balances were not recorded', () => {
    const unknown = line({ balanceBefore: null, balanceAfter: null });
    expect(read([changed(20, { lines: [unknown] })])?.changes).toHaveLength(1);
  });

  it('a program the changes do not name counts for what it did', () => {
    const answer = purchase(1, {}, { changes: [changed(20, { lines: [] })] });
    const programs = [{ ...answer.programs[0], countsNow: 3 }];
    expect(readPurchaseRecord({ ...answer, programs }, ref())?.programs[0]?.countsNow).toBe(3);
  });
});

describe('decision 82A, C6-03: times that cannot be', () => {
  const AT = '2026-12-14T09:00:00.000Z';
  const read = (over: Record<string, unknown>, changes: unknown[] = []) =>
    readPurchaseRecord(
      purchase(1, { purchasedAt: AT, claimedAt: AT, ...over }, { changes }),
      ref(1, (over.kind as 'sale' | undefined) ?? 'sale'),
    );
  const later = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000).toISOString();
  const cancel = (over: Record<string, unknown>) => {
    const answer = cancelled(1);
    return readPurchaseRecord(
      { ...answer, purchase: { ...answer.purchase, purchasedAt: AT, claimedAt: AT, ...over } },
      ref(),
    );
  };
  const outageFacts = { kind: 'outage_claim', claimedAt: later(5), approvedAt: later(10) };
  const reviewed = (resolvedAt: string) =>
    changed(20, {
      recordedAt: later(20),
      lines: [
        line({
          rewardEffect: 'review_opened',
          rewardId: uuid(9100),
          review: { status: 'resolved', outcome: 'other', reason: 'x', resolvedAt },
        }),
      ],
    });

  it.each<[string, () => unknown]>([
    ['a payment confirmed before the purchase', () => read({ settledAt: later(-1) })],
    ['a payment confirmed long before the claim', () => read({ claimedAt: later(30), settledAt: later(5) })],
    ['a cancellation before the purchase', () => cancel({ cancelledAt: later(-1) })],
    ['a cancellation long before the claim', () => cancel({ claimedAt: later(30), cancelledAt: later(5) })],
    ['an approval before the receipt was sent', () => read({ ...outageFacts, approvedAt: later(4) })],
    [
      'a return before the claim',
      () => read({ claimedAt: later(5) }, [changed(20, { recordedAt: later(4) })]),
    ],
    [
      'a return before the payment',
      () => read({ settledAt: later(5) }, [changed(20, { recordedAt: later(4) })]),
    ],
    ['a return before the approval', () => read(outageFacts, [changed(20, { recordedAt: later(9) })])],
    ['a review closed before its return', () => read({}, [reviewed(later(19))])],
  ])('refuses %s', (_, answer) => {
    expect(answer()).toBeNull();
  });

  it('keeps everything of one instant', () => {
    expect(read({ settledAt: AT }, [changed(20, { recordedAt: AT })])).not.toBeNull();
    expect(cancel({ cancelledAt: AT })).not.toBeNull();
    expect(
      read({ ...outageFacts, claimedAt: AT, approvedAt: AT }, [changed(20, { recordedAt: AT })]),
    ).not.toBeNull();
    expect(read({}, [reviewed(later(20))])).not.toBeNull();
  });

  // Decision 82B, C6-R10: a payment or cancellation needs the version that the claim's own commit made.
  it.each([-60_001, -60_000, -59_999, -400, -1, 0, 1])(
    'a payment or cancellation %i ms from the claim is kept from the claim on, never before it',
    (ms) => {
      const claimedAt = later(5);
      const ending = new Date(Date.parse(claimedAt) + ms).toISOString();
      expect(read({ claimedAt, settledAt: ending }) !== null).toBe(ms >= 0);
      expect(cancel({ claimedAt, cancelledAt: ending }) !== null).toBe(ms >= 0);
    },
  );
});

describe('decision 82B, C6-05: movements, rewards and reviews the server cannot have recorded', () => {
  const REWARD = uuid(9100);
  const OPEN = { status: 'open', outcome: null, reason: null, resolvedAt: null };
  const CLOSED = {
    status: 'resolved',
    outcome: 'kept_by_customer',
    reason: 'Nothing to give back',
    resolvedAt: minutesAgo(-90),
  };
  const CORRECTION = { kind: 'correction', fullReturn: null };
  const RESTATED = { kind: 'return_correction', fullReturn: null, corrects: uuid(19) };
  const still = { outcome: 'unchanged', balanceBefore: null, balanceAfter: null };
  /** A line from `from` to `to` around a balance of ten. */
  const moved = (from: number, to: number, delta: number | null, over: Record<string, unknown> = {}) =>
    line({
      delta,
      quantityBefore: from,
      quantityAfter: to,
      balanceBefore: 10,
      balanceAfter: 10 + to - from,
      ...(from === to && still),
      ...over,
    });
  /** The purchase with one change; a corrected return follows a return that left everything as it was. */
  const read = (
    told: Record<string, unknown>,
    only: Record<string, unknown>,
    over: Record<string, unknown> = {},
  ) => {
    const from = only.quantityBefore as number;
    const earlier = changed(19, { recordedAt: minutesAgo(-50), lines: [moved(from, from, 1)] });
    const changes = [...(told.corrects ? [earlier] : []), changed(20, { ...told, lines: [only] })];
    const first = { quantity: from, balanceBefore: 10 - from, ...over };
    return readPurchaseRecord(purchase(1, {}, { programs: [program(first)], changes }), ref());
  };

  describe('the direction of the credit', () => {
    it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
      ['scenario A: a return that adds progress', {}, moved(3, 4, 1)],
      ['such a return without its amount', {}, moved(3, 4, null)],
      ['a return of nothing that took progress', {}, moved(3, 2, 0)],
      ['a full return that leaves progress', { fullReturn: true }, moved(3, 1, 3)],
      ['a full return that changed nothing of what counted', { fullReturn: true }, moved(3, 3, 3)],
      ['a correction upwards that took progress', CORRECTION, moved(3, 2, 1)],
      ['a correction downwards that added progress', CORRECTION, moved(3, 4, -1)],
      ['a corrected return that took back more and added progress', RESTATED, moved(2, 3, 1)],
      ['a corrected return that took back less and took progress', RESTATED, moved(3, 2, -1)],
      ['a correction in an ended program', CORRECTION, moved(3, 3, 1, { outcome: 'program_ended' })],
    ])('refuses %s', (_, told, only) => {
      expect(read(told, only)).toBeNull();
    });

    it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
      ['a return that takes progress', {}, moved(3, 2, 1)],
      ['a return that leaves it', {}, moved(1, 1, 500)],
      ['a full return', { fullReturn: true }, moved(3, 0, 3)],
      ['a full return when nothing counted any more', { fullReturn: true }, moved(0, 0, 0)],
      [
        'a full return of an ended program',
        { fullReturn: true },
        moved(3, 3, 3, { outcome: 'program_ended' }),
      ],
      ['a return of an ended program', {}, moved(3, 3, 1, { outcome: 'program_ended' })],
      ['a return below nothing', {}, moved(3, 2, 1, { balanceBefore: 0, balanceAfter: -1 })],
      ['a correction upwards', CORRECTION, moved(3, 5, 2)],
      ['a correction downwards', CORRECTION, moved(3, 1, -2)],
      ['a correction that leaves progress', CORRECTION, moved(1, 1, -300)],
      ['a corrected return that took back less', RESTATED, moved(2, 3, -1)],
      ['a corrected return that took back more', RESTATED, moved(3, 2, 1)],
      ['a corrected return that leaves progress', RESTATED, moved(1, 1, 300)],
      ['a corrected return of an ended program', RESTATED, moved(3, 3, -1, { outcome: 'program_ended' })],
      ['a correction whose amount is not known', CORRECTION, moved(3, 4, null)],
    ])('keeps %s', (_, told, only) => {
      // A purchase that never counted is none: the first number is what an earlier change left.
      const answer =
        only.quantityBefore === 0
          ? readPurchaseRecord(
              purchase(
                1,
                {},
                {
                  changes: [
                    changed(18, { recordedAt: minutesAgo(-40), lines: [moved(3, 0, 3)] }),
                    changed(20, { ...told, lines: [only] }),
                  ],
                },
              ),
              ref(),
            )
          : read(told, only);
      expect(answer).not.toBeNull();
    });
  });

  /** What the domain itself works out is what the history must take: every rule, across its thresholds. */
  describe('the arithmetic of returns and corrections', () => {
    const rules: [EarningRule, number[]][] = [
      [{ mechanic: 'stamps', threshold: 10, stampsPerItem: 2 }, [0, 1, 2, 3, 5]],
      [{ mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 }, [0, 1, 499, 500, 501, 900]],
      [
        { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 3 },
        [0, 1, 99, 100, 199, 200, 750],
      ],
    ];
    it.each(rules)('of %o', (rule, values) => {
      const inputs = (value: number): EarningInputs => ({
        [creditField(rule)]: value,
        ...(rule.mechanic !== 'stamps' && { currency: rule.currency }),
      });
      const kept = (told: Record<string, unknown>, result: ChangeResult) => {
        if (!result.ok || result.quantityBefore === 0) return 0;
        const { fieldDelta, quantityBefore, quantityAfter } = result;
        const answer = read(told, moved(quantityBefore, quantityAfter, fieldDelta));
        expect(answer, JSON.stringify({ told, result })).not.toBeNull();
        return 1;
      };
      let seen = 0;
      for (const corrected of values)
        for (const returned of values.filter((value) => value <= corrected)) {
          const state = {
            rule,
            corrected: inputs(corrected),
            returned: inputs(returned),
            credited: targetQuantity(rule, inputs(corrected - returned)),
          };
          seen += kept({ fullReturn: true }, applyFullReturn(state));
          for (const value of values) {
            seen += kept({}, applyReturn(state, value));
            if (value !== corrected) seen += kept(CORRECTION, applyCorrection(state, value));
            if (value !== returned) seen += kept(RESTATED, applyReturnCorrection(state, returned, value));
          }
        }
      expect(seen).toBeGreaterThan(20);
    });
  });

  describe('the reward', () => {
    const down = (rewardEffect: string, over: Record<string, unknown> = {}) =>
      moved(3, 2, 1, { rewardEffect, rewardId: REWARD, ...over });
    /** From nine to ten, where the reward is earned. */
    const up = (over: Record<string, unknown> = {}) =>
      moved(3, 4, 1, {
        balanceBefore: 9,
        balanceAfter: 10,
        rewardEffect: 'resumed',
        rewardId: REWARD,
        ...over,
      });

    it.each<[string, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]>([
      ['scenario B: a return that made it available again', {}, down('resumed'), { terms: PAUSING }],
      ['an increase that paused it', CORRECTION, up({ rewardEffect: 'paused' }), { terms: PAUSING }],
      ['an increase that honored it', CORRECTION, up({ rewardEffect: 'honored' }), {}],
      [
        'an increase that opened a review',
        CORRECTION,
        up({ rewardEffect: 'review_opened', review: OPEN }),
        {},
      ],
      ['an effect on no reward', {}, down('honored', { rewardId: null }), {}],
      ['a reward without an effect', {}, down('none'), {}],
      ['an effect on another reward than the one earned', {}, down('honored', { rewardId: uuid(9101) }), {}],
      [
        'a reward resumed below its threshold',
        CORRECTION,
        up({ balanceBefore: 8, balanceAfter: 9 }),
        { terms: PAUSING },
      ],
      [
        'a reward honored while the card is still full',
        {},
        down('honored', { balanceBefore: 11, balanceAfter: 10 }),
        {},
      ],
      ['a pause against its own terms', {}, down('paused'), {}],
      ['a reward honored against its own terms', {}, down('honored'), { terms: PAUSING }],
      ['a reward resumed that could never pause', CORRECTION, up(), {}],
      ['scenario C: a review without its information', {}, down('review_opened'), {}],
      ['a review without its reward', {}, down('review_opened', { review: OPEN, rewardId: null }), {}],
      ['a review of a reward that was paused', {}, down('paused', { review: OPEN }), { terms: PAUSING }],
      ['a review where nothing touched the reward', {}, down('none', { review: OPEN, rewardId: null }), {}],
      [
        'an open review with an outcome',
        {},
        down('review_opened', { review: { ...OPEN, outcome: 'other' } }),
        {},
      ],
      [
        'an open review with the reason of its end',
        {},
        down('review_opened', { review: { ...OPEN, reason: 'x' } }),
        {},
      ],
      [
        'a closed review without its outcome',
        {},
        down('review_opened', { review: { ...CLOSED, outcome: null } }),
        {},
      ],
      [
        'a closed review without its reason',
        {},
        down('review_opened', { review: { ...CLOSED, reason: null } }),
        {},
      ],
    ])('refuses %s', (_, told, only, over) => {
      expect(read(told, only, over)).toBeNull();
    });

    it.each<[string, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]>([
      ['no effect', {}, moved(3, 2, 1), {}],
      ['honored', {}, down('honored'), {}],
      ['paused', {}, down('paused'), { terms: PAUSING }],
      ['paused by a correction downwards', CORRECTION, down('paused', { delta: -1 }), { terms: PAUSING }],
      ['resumed by a correction upwards', CORRECTION, up(), { terms: PAUSING }],
      ['resumed by a corrected return', RESTATED, up({ delta: -1 }), { terms: PAUSING }],
      ['a reward another purchase earned', {}, down('honored'), { rewardId: null, completedNow: false }],
      ['an open review', {}, down('review_opened', { review: OPEN }), {}],
      ['a closed review', {}, down('review_opened', { review: CLOSED }), {}],
      [
        'a closed review with an outcome of the future',
        {},
        down('review_opened', { review: { ...CLOSED, outcome: 'new' } }),
        {},
      ],
      ['a review under the other policy', {}, down('review_opened', { review: OPEN }), { terms: PAUSING }],
      ['an effect whose terms can no longer be read', {}, down('paused', { delta: null }), { terms: null }],
      [
        'an effect whose balance was not recorded',
        {},
        down('honored', { balanceBefore: null, balanceAfter: null }),
        {},
      ],
    ])('keeps %s', (_, told, only, over) => {
      expect(read(told, only, over)).not.toBeNull();
    });
  });
});

describe('decision 82C, C6-07: a reward belongs to one program', () => {
  const R1 = uuid(9100);
  const R2 = uuid(9101);
  const ELSEWHERE = { rewardId: null, completedNow: false };
  const second = (over: Record<string, unknown> = {}) =>
    program({ programId: VISITS, name: 'Visits', currentName: 'Visits', rewardId: R2, ...over });
  const touched = (programId: string, rewardId: string | null, over: Record<string, unknown> = {}) =>
    line({ programId, rewardId, rewardEffect: rewardId === null ? 'none' : 'honored', ...over });
  const back = (n: number, ...lines: unknown[]) => changed(n, { recordedAt: minutesAgo(-n), lines });
  /** One item less again, after a first return of one. */
  const next = { quantityBefore: 2, quantityAfter: 1, balanceBefore: 9, balanceAfter: 8 };
  const read = (programs: unknown[], changes: unknown[] = []) =>
    readPurchaseRecord(purchase(1, {}, { programs, changes }), ref());

  it.each<[string, unknown[], unknown[]]>([
    ['two programs that earned it', [program(), second({ rewardId: R1 })], []],
    [
      'two programs of one change',
      [program(ELSEWHERE), second(ELSEWHERE)],
      [back(20, touched(COFFEE, R1), touched(VISITS, R1))],
    ],
    [
      'two programs in two changes',
      [program(ELSEWHERE), second(ELSEWHERE)],
      [back(20, touched(COFFEE, R1)), back(21, touched(VISITS, R1))],
    ],
    [
      'the one that earned it, and a change of the other',
      [program(), second(ELSEWHERE)],
      [back(20, touched(VISITS, R1))],
    ],
    [
      'the same with the programs the other way round',
      [second(ELSEWHERE), program()],
      [back(20, touched(VISITS, R1))],
    ],
  ])('refuses one reward claimed by %s', (_, programs, changes) => {
    expect(read(programs, changes)).toBeNull();
    // Nothing else is wrong with it: with a reward of its own each, it is kept.
    const apart = JSON.parse(JSON.stringify({ programs, changes }), (_key, value) =>
      value?.programId === VISITS && value.rewardId === R1 ? { ...value, rewardId: R2 } : value,
    );
    expect(read(apart.programs, apart.changes)).not.toBeNull();
  });

  it.each<[string, unknown[], unknown[]]>([
    [
      'a reward named again by every change of its own program',
      [program()],
      [back(20, touched(COFFEE, R1)), back(21, touched(COFFEE, R1, next))],
    ],
    [
      'a reward of its own for each program, each named again',
      [program(), second()],
      [
        back(20, touched(COFFEE, R1), touched(VISITS, R2)),
        back(21, touched(VISITS, R2, next), touched(COFFEE, R1, next)),
      ],
    ],
    [
      'rewards that another purchase earned',
      [program(ELSEWHERE), second(ELSEWHERE)],
      [back(20, touched(COFFEE, R1), touched(VISITS, R2))],
    ],
    [
      'several programs without a reward',
      [program(ELSEWHERE), second(ELSEWHERE)],
      [back(20, touched(COFFEE, null), touched(VISITS, null))],
    ],
    [
      'a program whose terms can no longer be read',
      [program(), second({ terms: null })],
      [back(20, touched(COFFEE, R1), touched(VISITS, R2))],
    ],
  ])('keeps %s', (_, programs, changes) => {
    expect(read(programs, changes)).not.toBeNull();
  });
});
