import type {
  CustomerFlow,
  ProgramCardView,
  ProgramDetail,
  RewardDetail,
  RewardSummary,
} from '../../src/customer-flow';

/** Loyalty cards as the API sends them (owner decision 66): synthetic retailers and amounts only. */
export const NOW = '2026-12-10T10:00:00.000Z';
export const END = '2026-12-31T20:00:00.000Z';

export const card = (id: string, over: Partial<ProgramCardView> = {}): ProgramCardView => ({
  id,
  name: 'Coffee card',
  brand: 'Cedar Cup',
  emblem: 'cup',
  earning: { mechanic: 'stamps', threshold: 10, stampsPerItem: 1, qualifyingItem: 'Coffee' },
  balance: 7,
  threshold: 10,
  status: 'active',
  completed: false,
  endsAt: END,
  timeZone: 'Asia/Beirut',
  reward: 'Free coffee',
  ...over,
});

export const VISITS = card('visits', {
  name: 'Bakery visits',
  emblem: 'heart',
  earning: { mechanic: 'visits', threshold: 5, currency: 'USD', minSpendMinor: 500 },
  balance: 3,
  threshold: 5,
  reward: 'Free croissant',
});
export const POINTS = card('points', {
  name: 'Book points',
  brand: 'Harbor Pages',
  emblem: 'book',
  earning: { mechanic: 'points', threshold: 100, currency: 'USD', unitMinor: 100, pointsPerUnit: 1 },
  balance: 75,
  threshold: 100,
  reward: 'Notebook',
});

export const earned = (programId: string, over: Partial<RewardSummary> = {}): RewardSummary => ({
  id: `reward-${programId}`,
  programId,
  programName: 'Coffee card',
  description: 'Free coffee',
  kind: 'item',
  percent: null,
  amountMinor: null,
  currency: null,
  state: 'available',
  earnedAt: NOW,
  deadline: END,
  individualDeadline: null,
  extendedUntil: null,
  timeZone: 'Asia/Beirut',
  collectedAt: null,
  handoverPending: false,
  handover: null,
  complaint: null,
  ...over,
});

export const detail = (program: ProgramCardView, over: Partial<ProgramDetail> = {}): ProgramDetail => ({
  program: { returnPolicy: 'pause_until_requalified', ...program } as ProgramDetail['program'],
  reward: null,
  description: 'Ten coffees, the next one on us.',
  rewardTerms: {
    kind: 'item',
    description: program.reward,
    percent: null,
    amountMinor: null,
    currency: null,
  },
  sharing: 'sharing',
  startsAt: '2026-11-30T22:00:00.000Z',
  extendedFrom: null,
  earningOpen: true,
  shopCount: 2,
  shops: [
    { id: 's1', name: 'Gemmayzeh' },
    { id: 's2', name: 'Hamra' },
  ],
  nextCursor: null,
  serverTime: NOW,
  ...over,
});

export const wallet = (
  programs: ProgramCardView[],
  rewards: RewardSummary[] = [],
  nextCursor: string | null = null,
) => ({ programs, rewards, nextCursor, serverTime: NOW });

/** A wallet with these rewards, each with its own completed program, as the API always sends them together. */
export const walletOf = <T extends Pick<RewardSummary, 'programId' | 'programName' | 'deadline'>>(
  rewards: T[],
) =>
  wallet(
    rewards.map(({ programId, programName, deadline }) =>
      card(programId, {
        name: programName,
        balance: 10,
        completed: true,
        endsAt: deadline,
        reward: 'As published',
      }),
    ),
    rewards as unknown as RewardSummary[],
  );

/** A reward's own page, whole. */
export const rewardPage = (over: Partial<RewardDetail> = {}): RewardDetail => ({
  ...earned('p1'),
  collectedShop: null,
  shops: [{ id: 's1', name: 'Shop 1' }],
  cases: [],
  serverTime: NOW,
  ...over,
});

type Answer = unknown | (() => unknown);

/**
 * An API that answers each path (its query without `limit`) with what the test set, and can hold an
 * answer until the test lets it go. An answer `{ fail }` is thrown.
 */
export function cardsApi(answers: Record<string, Answer>) {
  const sent: string[] = [];
  const held = new Map<string, Promise<void>>();
  const call = async <T>(method: string, path: string): Promise<T> => {
    const key = decodeURIComponent(path)
      .replace(/([?&])limit=\d+&?/, '$1')
      .replace(/[?&]$/, '');
    sent.push(method === 'GET' ? key : `${method} ${key}`);
    // What the server knew when it was asked, however long the answer takes.
    const known = answers[key];
    const answer = typeof known === 'function' ? (known as () => unknown)() : known;
    await held.get(key);
    if (answer === undefined) throw { code: 'not_found', status: 404 };
    if (typeof answer === 'object' && answer !== null && 'fail' in answer) throw answer.fail;
    return structuredClone(answer) as T;
  };
  return {
    sent,
    answers,
    call,
    /** Keeps the next answers of a path until the result is called. */
    hold(key: string) {
      let release!: () => void;
      held.set(key, new Promise((resolve) => (release = resolve)));
      return () => {
        held.delete(key);
        release();
      };
    },
  };
}

export const CURRENT = '/v1/me/wallet?view=current';
export const PAST = '/v1/me/wallet?view=past';

/** The wallet, opened from the bar before Home read anything: its own first page, as the screen asks for it. */
export async function openWallet(flow: CustomerFlow): Promise<void> {
  flow.selectTab('wallet');
  while (flow.getState().wallet.loading) await new Promise((resolve) => setTimeout(resolve));
}
