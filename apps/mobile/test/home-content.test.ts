import { describe, expect, it } from 'vitest';
import type { Cards, ProgramCardView, RewardSummary } from '../src/customer-flow';
import { homeContent, nearestCard, standingOf } from '../src/home/home-content';
import { END, NOW, card, earned } from './support/cards';

/** What Home says (owner decision 87, C8-D02 to D04). Synthetic cards only. */
const now = Date.parse(NOW);
const cards = (
  items: ProgramCardView[],
  rewards: RewardSummary[] = [],
  over: Partial<Cards> = {},
): Cards => ({
  items,
  rewards,
  nextCursor: null,
  loading: false,
  error: null,
  loaded: true,
  serverTime: NOW,
  ...over,
});
const LATER = '2027-01-31T20:00:00.000Z';
const SOON = '2026-12-20T20:00:00.000Z';
/** Programs that are completed, each with its reward. */
const completed = (rewards: RewardSummary[], over: Partial<Cards> = {}) =>
  cards(
    rewards.map(({ programId }) =>
      card(programId, { balance: 10, completed: true, brand: `Brand of ${programId}` }),
    ),
    rewards,
    over,
  );
const question = { reviewId: 'v1', reportedAt: NOW, shop: 'Hamra' };
const report = (status: string) => ({ id: 'c1', status, reference: '4D69X9YJ' });

describe('the next card (C8-D02)', () => {
  const nearest = (...items: ProgramCardView[]) => nearestCard(items, [], now)?.id ?? null;
  const at = (id: string, balance: number, threshold: number, over: Partial<ProgramCardView> = {}) =>
    card(id, { balance, threshold, ...over });

  it('is the one nearest to its own target, whatever is counted on it', () => {
    expect(nearest(at('stamps', 7, 10), at('points', 450, 500), at('visits', 1, 2))).toBe('points');
  });
  it('compares shares exactly: no rounding makes two of them equal', () => {
    // As numbers both are 0.9999999999999999.
    const a = at('a', 9_007_199_254_740_990, 9_007_199_254_740_991);
    const b = at('b', 9_007_199_254_740_989, 9_007_199_254_740_990);
    expect(nearest(b, a)).toBe('a');
    expect(nearest(a, b)).toBe('a');
    expect(nearest(at('third', 1, 3), at('more', 334, 1000))).toBe('more');
  });
  it('equal shares: the one that ends first, then always the same one', () => {
    expect(nearest(at('late', 7, 10, { endsAt: LATER }), at('soon', 70, 100, { endsAt: SOON }))).toBe('soon');
    expect(nearest(at('b', 1, 2), at('a', 2, 4))).toBe('a');
    expect(nearest(at('a', 2, 4), at('b', 1, 2))).toBe('a');
  });
  it.each([
    ['ended', { status: 'ended' as const }],
    ['completed', { completed: true }],
    ['past its end, though the answer still says active', { endsAt: NOW }],
    ['at its target already', { balance: 10 }],
  ])('is never one that is %s', (_what, over) => {
    expect(nearest(at('x', 9, 10, over), at('y', 1, 10))).toBe('y');
    expect(nearest(at('x', 9, 10, over))).toBeNull();
  });
  it('is never one whose reward was earned, in any state', () => {
    for (const state of ['available', 'paused', 'collected', 'expired'] as const)
      expect(nearestCard([at('x', 9, 10), at('y', 1, 10)], [earned('x', { state })], now)?.id).toBe('y');
  });
  it('can be one without any progress', () => expect(nearest(at('x', 0, 10))).toBe('x'));
});

describe('the rewards that come first (C8-D03)', () => {
  const ids = (content: ReturnType<typeof homeContent>) =>
    content.rewards.map(({ reward, standing }) => `${reward.programId} ${standing}`);

  it('a question, then ready ones by deadline, then a reported one, then paused; three at most', () => {
    const all = [
      earned('paused', { state: 'paused', deadline: SOON }),
      earned('reported', { complaint: report('open'), deadline: SOON }),
      earned('later', { deadline: LATER }),
      earned('sooner', { deadline: SOON }),
      earned('asked', { state: 'paused', handover: question, handoverPending: true, deadline: LATER }),
    ];
    const content = homeContent(completed(all), now);
    expect(ids(content)).toEqual(['asked question', 'sooner ready', 'later ready']);
    expect(content.moreRewards).toBe(true);
    const rest = homeContent(completed(all.slice(0, 3)), now);
    expect(ids(rest)).toEqual(['later ready', 'reported reported', 'paused paused']);
    expect(rest.moreRewards).toBe(false);
    expect(rest.rewards[0]?.brand).toBe('Brand of later');
  });

  it.each([
    ['collected', { state: 'collected' as const }],
    ['expired', { state: 'expired' as const }],
    ['past its deadline, though the answer still says available', { deadline: NOW }],
  ])('one that is %s is not there', (_what, over) => {
    expect(standingOf(earned('x', over), now)).toBeNull();
  });

  it('only an undecided report disputes a pickup', () => {
    const standing = (status: string) => standingOf(earned('x', { complaint: report(status) }), now);
    expect(['open', 'rejected', 'upheld', 'closed'].map(standing)).toEqual([
      'reported',
      'reported',
      'ready',
      'ready',
    ]);
  });

  it('today is a day where the program is, not where the phone is', () => {
    // 22:30 in Beirut. The deadline is at 23:30 there; an hour later it is the next day.
    const late = Date.parse('2026-12-10T20:30:00.000Z');
    const until = (deadline: string, timeZone = 'Asia/Beirut') =>
      standingOf(earned('x', { deadline, timeZone }), late);
    expect(until('2026-12-10T21:30:00.000Z')).toBe('today');
    expect(until('2026-12-10T22:30:00.000Z')).toBe('ready');
    // In Honolulu both are the same morning.
    expect(until('2026-12-10T22:30:00.000Z', 'Pacific/Honolulu')).toBe('today');
  });
});

describe('what is not known is not said (C8-D02, D04)', () => {
  it('is empty only when everything was read and there is nothing', () => {
    expect(homeContent(cards([]), now).empty).toBe(true);
    expect(homeContent(cards([], [], { loaded: false }), now).empty).toBe(false);
    expect(homeContent(cards([], [], { nextCursor: 'wallet-current.1' }), now).empty).toBe(false);
    expect(homeContent(cards([], [], { stale: true }), now).empty).toBe(false);
  });
  it('cards still missing: the nearest known one, and not complete', () => {
    const content = homeContent(cards([card('a')], [], { nextCursor: 'wallet-current.1' }), now);
    expect(content).toMatchObject({ card: { id: 'a' }, complete: false, more: true });
  });
  it('an end that was given up, or a reading that failed since, is no full picture (decision 87A, C8-01)', () => {
    // Both leave no place to go on from, as a wallet read to its end does; only the warning tells them apart.
    const old = homeContent(cards([card('a')], [], { stale: true }), now);
    expect(old).toMatchObject({ card: { id: 'a' }, complete: false, empty: false, more: false });
    expect(homeContent(cards([card('a')]), now)).toMatchObject({ complete: true, more: false });
  });
  it('the next deadline is the first thing shown that ends', () => {
    const content = homeContent(
      cards([card('next'), card('x', { completed: true })], [earned('x', { deadline: SOON })]),
      now,
    );
    expect(content.nextDeadline).toBe(Date.parse(SOON));
    expect(homeContent(cards([card('next')]), now).nextDeadline).toBe(Date.parse(END));
    expect(homeContent(cards([]), now).nextDeadline).toBeNull();
    // A pause does not end with the deadline, and nothing is asked because of it.
    expect(homeContent(completed([earned('x', { state: 'paused', deadline: SOON })]), now).nextDeadline).toBe(
      null,
    );
  });
});
