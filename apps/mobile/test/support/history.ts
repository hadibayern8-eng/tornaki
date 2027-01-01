/** Answers of the history as the API sends them (owner decision 82). Synthetic data only. */
export const HISTORY = '/v1/me/history';
/** `n` below zero is a record of later than the first ones. */
export const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n < 0 ? 8000 - n : n).padStart(12, '0')}`;
export const numberOf = (id: string) => {
  const n = Number(id.slice(-4));
  return n > 8000 && n < 9000 ? 8000 - n : n;
};
export const ZONE = 'Asia/Beirut';
/** 10:20 in Beirut on 14 December 2026, and then minutes before it. */
export const minutesAgo = (minutes: number) =>
  new Date(Date.parse('2026-12-14T08:20:00.000Z') - minutes * 60_000).toISOString();

type Row = Record<string, unknown> & { kind: string; id: string };

/** A purchase `n` minutes ago; every other kind changes what it must. */
export const row = (n: number, over: Partial<Row> = {}): Row => ({
  kind: 'purchase',
  id: uuid(n),
  at: minutesAgo(n),
  shop: 'Cedar Cup',
  program: null,
  detail: 'ordinary',
  reference: 'CC-1042',
  state: 'complete',
  purchase: { kind: 'sale', id: uuid(n) },
  rewardId: null,
  timeZone: ZONE,
  purchasedAt: minutesAgo(n),
  fullReturn: null,
  ...over,
});
const plain = { state: null, purchasedAt: null, purchase: null };
export const change = (n: number, of: number, over: Partial<Row> = {}) =>
  row(n, {
    ...plain,
    kind: 'return',
    detail: 'One cup returned',
    purchase: { kind: 'sale', id: uuid(of) },
    fullReturn: false,
    ...over,
  });
export const outage = (n: number, over: Partial<Row> = {}) =>
  row(n, {
    kind: 'outage_purchase',
    detail: 'approved',
    reference: 'G-050',
    purchase: { kind: 'outage_claim', id: uuid(n) },
    ...over,
  });
export const earned = (n: number, over: Partial<Row> = {}) =>
  row(n, {
    ...plain,
    kind: 'reward_earned',
    shop: null,
    program: 'Coffee card',
    detail: 'Free coffee',
    reference: null,
    rewardId: uuid(n),
    ...over,
  });
export const collected = (n: number, reward: number, over: Partial<Row> = {}) =>
  earned(n, { kind: 'reward_collected', shop: 'Cedar Cup', rewardId: uuid(reward), ...over });
export const report = (n: number, over: Partial<Row> = {}) =>
  earned(n, {
    kind: 'complaint',
    shop: 'Cedar Cup',
    detail: 'open',
    reference: 'R-1',
    rewardId: null,
    ...over,
  });

/** A page: when `more`, it promises another one from its own last record, as the API does. */
export const historyPage = (items: Row[], more = false) => ({
  items,
  nextCursor: more ? `history-${items.at(-1)?.kind}.${items.at(-1)?.id}` : null,
});
/** The rows of minutes `from` to `to`. */
export const rows = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => row(from + index));

export const STAMPS = { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee cup' };
export const COFFEE = uuid(9001);
export const VISITS = uuid(9002);
export const TERMS = {
  earning: STAMPS,
  rewardTerms: { kind: 'item', description: 'Free coffee', percent: null, amountMinor: null, currency: null },
  sharing: 'sharing',
  returnPolicy: 'honor_until_deadline',
  startsAt: '2026-11-30T22:00:00.000Z',
  endsAt: '2026-12-31T20:00:00.000Z',
  timeZone: ZONE,
  shops: ['Cedar Cup', 'Olive Table'],
  shopCount: 2,
};
/** The same terms, under which a return pauses the reward. */
export const PAUSING = { ...TERMS, returnPolicy: 'pause_until_requalified' };
export const program = (over: Record<string, unknown> = {}) => ({
  programId: COFFEE,
  name: 'Coffee card',
  currentName: 'Coffee card',
  version: 2,
  status: 'credited',
  counted: 3,
  quantity: 3,
  balanceBefore: 7,
  balanceAfter: 10,
  completedNow: true,
  rewardId: uuid(9100),
  countsNow: null as number | null,
  terms: TERMS,
  ...over,
});
export const line = (over: Record<string, unknown> = {}) => ({
  programId: COFFEE,
  delta: 1,
  quantityBefore: 3,
  quantityAfter: 2,
  balanceBefore: 10,
  balanceAfter: 9,
  outcome: 'recalculated',
  rewardEffect: 'none',
  rewardId: null,
  review: null,
  ...over,
});
export const changed = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(n),
  kind: 'return',
  fullReturn: false,
  corrects: null,
  reason: 'One cup returned',
  recordedAt: minutesAgo(-60),
  lines: [line()],
  ...over,
});
export const purchasePath = (n: number, kind = 'sale') => `${HISTORY}/purchases/${kind}/${uuid(n)}`;
type Line = { programId: string; quantityAfter: number };
/** A program after the changes of its purchase, as the API says it: what the last of them left. */
const since = (entry: ReturnType<typeof program>, changes: unknown[]) => {
  const lines = changes.flatMap((change) => (change as { lines: Line[] }).lines);
  const last = lines.filter(({ programId }) => programId === entry.programId).at(-1);
  return { ...entry, countsNow: entry.countsNow ?? last?.quantityAfter ?? null };
};
/** The purchase of `row(n)`: made and claimed at the same times. */
export const purchase = (
  n: number,
  over: Record<string, unknown> = {},
  { programs = [program()], changes = [] as unknown[] }: { programs?: unknown[]; changes?: unknown[] } = {},
) => ({
  purchase: {
    kind: 'sale',
    id: uuid(n),
    state: 'complete',
    shopName: 'Cedar Cup',
    currentShopName: 'Cedar Cup',
    timeZone: ZONE,
    reference: 'CC-1042',
    receiptReference: 'G-042',
    businessDate: '2026-12-14',
    purchasedAt: minutesAgo(n),
    claimedAt: minutesAgo(n),
    settledAt: null,
    cancelledAt: null,
    approvedAt: null,
    amount: { minor: 900, currency: 'USD' },
    offer: null,
    ...over,
  },
  programs: programs.map((entry) => since(entry as ReturnType<typeof program>, changes)),
  changes,
  serverTime: '2026-12-14T09:20:00.000Z',
});
/** The same purchase before its payment, and cancelled. */
export const waiting = (n: number) =>
  purchase(
    n,
    { state: 'waiting' },
    {
      programs: [
        program({
          status: 'provisional',
          balanceBefore: null,
          balanceAfter: null,
          completedNow: false,
          rewardId: null,
        }),
      ],
    },
  );
export const cancelled = (n: number) =>
  purchase(
    n,
    { state: 'cancelled', cancelledAt: '2026-12-14T08:30:00.000Z' },
    {
      programs: [
        program({
          status: 'cancelled',
          balanceBefore: null,
          balanceAfter: null,
          completedNow: false,
          rewardId: null,
        }),
      ],
    },
  );
