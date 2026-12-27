import type { CustomerState, RewardDetail } from '../customer-flow';
import type { Ui } from '../customer-page';
import { creditText, digits } from '../wallet/program-text';

/**
 * What a reward's page says (owner decision 68), from the facts the API sent. Whether the reward can be
 * collected is the server's `state`; only the words around it are chosen here.
 */
export type Situation = 'ready' | 'extended' | 'honored' | 'paused' | 'handover' | 'expired' | 'collected';

/** Progress against the target, when the API sent both; one from before decision 68 sends neither. */
const progressOf = ({ balance, threshold }: RewardDetail) =>
  balance === undefined || threshold === undefined ? null : { balance, threshold };

/**
 * Kept by the published policy although progress fell (CUS-05-061): never said from the policy alone, nor
 * of a reward open for another reason, such as an individual deadline or an upheld report.
 */
const isHonored = (reward: RewardDetail) => {
  const progress = progressOf(reward);
  return (
    reward.returnPolicy === 'honor_until_deadline' &&
    progress !== null &&
    progress.balance < progress.threshold &&
    reward.individualDeadline === null &&
    reward.complaint?.status !== 'upheld'
  );
};

export function situationOf(reward: RewardDetail, held: CustomerState['held']): Situation {
  // An answer already sent stays bound to its review until it is confirmed (owner decision 53, P05-15).
  if (held.some((item) => item.name === 'handover')) return 'handover';
  if (reward.state !== 'available') return reward.state;
  if (reward.handover) return 'handover';
  if (reward.extendedUntil) return 'extended';
  return isHonored(reward) ? 'honored' : 'ready';
}

/** "Completed · 10 / 10"; without the numbers when they are unknown or fell since (C2-D01). */
export function completedText(reward: RewardDetail, ui: Ui): string {
  const progress = progressOf(reward);
  if (!progress || progress.balance < progress.threshold) return ui.text('pickup.completed');
  return ui.text('pickup.completed.count', {
    balance: digits(ui, progress.balance),
    threshold: digits(ui, progress.threshold),
  });
}

/** What reopens a paused pickup. Why progress fell is not told: a return or a correction may be behind it. */
export function pausedText(reward: RewardDetail, ui: Ui): string {
  const progress = progressOf(reward);
  if (!progress || !reward.earning || progress.balance >= progress.threshold)
    return ui.text('pickup.paused.body');
  const need = {
    balance: digits(ui, progress.balance),
    threshold: digits(ui, progress.threshold),
    credit: creditText(ui, reward.earning.mechanic, progress.threshold - progress.balance),
  };
  // An individual deadline is for collecting only: the program's own end is then not known here.
  if (reward.extendedUntil) return ui.text('pickup.paused.need.window', need);
  return ui.text('pickup.paused.need', { ...need, ...dateOf(reward.deadline, reward, ui) });
}

/** A moment of this reward with its time zone. */
export const dateOf = (iso: string, { timeZone }: RewardDetail, ui: Ui) => ({
  date: ui.moment(iso, timeZone),
  zone: ui.zone(timeZone),
});
