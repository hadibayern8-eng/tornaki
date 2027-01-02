import { localDateOf } from '@tornaki/domain/programs';
import type { Cards, ProgramCardView, RewardSummary } from '../customer-flow';

/**
 * What Home says (owner decision 87, Stage C8): which rewards come first and which card is the next one. Pure rules
 * over what the server answered: nothing is asked, estimated or added up here, and `now` is the server's time.
 *
 * - Rewards (C8-D03), at most three: a question for the customer, then those ready for pickup, then one the customer
 *   has reported, then paused ones. Within a group the earliest deadline comes first. One whose deadline passed is
 *   not shown: the server would refuse it. The wallet has them all.
 * - The next card (C8-D02) is the one nearest to its own target. The shares are compared exactly, never rounded, and
 *   stamps are never compared with points. Equal shares: the one that ends first, then by its ID.
 * - While cards are missing, or those shown may be out of date, nothing is called next, and no list is called empty.
 *   A place to go on from that was given up leaves none, as the end of the wallet does, but under the warning
 *   (`stale`); so does a failed refresh. Only a wallet without it was read to its end (decision 87A, C8-01).
 */

/** As many rewards as Home shows. */
export const HOME_REWARDS = 3;

export type RewardStanding =
  /** A cashier reported handing it over, and the customer has not answered. */
  | 'question'
  | 'ready'
  /** Ready, and its pickup ends on this day where the program is. */
  | 'today'
  /** It can be collected, and the customer reported that it was refused. */
  | 'reported'
  | 'paused';

export interface HomeReward {
  reward: RewardSummary;
  standing: RewardStanding;
  /** Of its program; the brand is not part of a reward. */
  brand: string | null;
}

export interface HomeContent {
  rewards: HomeReward[];
  /** More rewards like these are in the wallet. */
  moreRewards: boolean;
  /** The nearest card of those known. */
  card: ProgramCardView | null;
  /** Every current card is known, as it is now: only then is `card` the next one. */
  complete: boolean;
  /** The wallet goes on after the cards known here. */
  more: boolean;
  /** There is really no current card. */
  empty: boolean;
  /** The first moment at which something shown here stops being true. */
  nextDeadline: number | null;
}

const ORDER: Record<RewardStanding, number> = { question: 0, today: 1, ready: 1, reported: 2, paused: 3 };

/** A report the shop or support has not decided for good: the pickup is disputed. */
const isDisputed = ({ complaint }: RewardSummary) =>
  complaint?.status === 'open' || complaint?.status === 'rejected';

/** Where a reward stands now; null for one that is over, which Home does not show. */
export function standingOf(reward: RewardSummary, now: number): RewardStanding | null {
  if (reward.state !== 'available' && reward.state !== 'paused') return null;
  if (reward.handover) return 'question';
  if (reward.state === 'paused') return 'paused';
  const deadline = Date.parse(reward.deadline);
  if (deadline <= now) return null;
  if (isDisputed(reward)) return 'reported';
  const day = (at: number) => localDateOf(new Date(at), reward.timeZone);
  return day(deadline) === day(now) ? 'today' : 'ready';
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The share of `a` against that of `b`, without a division: whole numbers compare exactly. */
function compareShares(a: ProgramCardView, b: ProgramCardView): number {
  const left = BigInt(a.balance) * BigInt(b.threshold);
  const right = BigInt(b.balance) * BigInt(a.threshold);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** The card nearest to its own target among those that can still reach it. */
export function nearestCard(
  items: readonly ProgramCardView[],
  rewards: readonly RewardSummary[],
  now: number,
): ProgramCardView | null {
  const earned = new Set(rewards.map(({ programId }) => programId));
  const open = items.filter(
    ({ id, status, completed, endsAt, balance, threshold }) =>
      status === 'active' &&
      !completed &&
      !earned.has(id) &&
      Date.parse(endsAt) > now &&
      threshold > 0 &&
      balance < threshold,
  );
  const nearer = (a: ProgramCardView, b: ProgramCardView) =>
    compareShares(b, a) || Date.parse(a.endsAt) - Date.parse(b.endsAt) || byText(a.id, b.id);
  return [...open].sort(nearer)[0] ?? null;
}

export function homeContent(wallet: Cards, now: number): HomeContent {
  const brands = new Map(wallet.items.map(({ id, brand }) => [id, brand]));
  const all = wallet.rewards
    .flatMap((reward) => {
      const standing = standingOf(reward, now);
      return standing ? [{ reward, standing, brand: brands.get(reward.programId) ?? null }] : [];
    })
    .sort(
      (a, b) =>
        ORDER[a.standing] - ORDER[b.standing] ||
        Date.parse(a.reward.deadline) - Date.parse(b.reward.deadline) ||
        byText(a.reward.id, b.reward.id),
    );
  const rewards = all.slice(0, HOME_REWARDS);
  const card = nearestCard(wallet.items, wallet.rewards, now);
  const more = wallet.nextCursor !== null;
  const complete = wallet.loaded && !wallet.stale && !more;
  // A deadline says something only where the pickup is open; a question and a pause do not end with it here.
  const ends = [
    ...rewards
      .filter(({ standing }) => standing !== 'paused' && standing !== 'question')
      .map(({ reward }) => reward.deadline),
    ...(card ? [card.endsAt] : []),
  ].map((end) => Date.parse(end));
  return {
    rewards,
    moreRewards: all.length > rewards.length,
    card,
    complete,
    more,
    empty: complete && wallet.items.length === 0,
    nextDeadline: ends.length > 0 ? Math.min(...ends) : null,
  };
}
