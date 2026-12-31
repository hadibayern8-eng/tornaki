import { formatSpend, type EarningRule, type ProgramMechanic } from '@tornaki/domain/programs';
import { countForm } from '@tornaki/i18n';
import type { ProgramCardView, ProgramDetail, RewardSummary } from '../customer-flow';
import { rewardLine, type Ui } from '../customer-ui';
import type { IconName } from '../ui/icon-paths';

/**
 * What a loyalty card says (owner decision 66), from the facts the API sent: nothing is worked out again
 * here except how much is missing.
 */

/**
 * The approved drawing of each emblem. Astra drew no bag, heart, leaf or scissors: those programs carry
 * the shop until the owner approves more icons.
 */
const EMBLEMS = new Map<string, IconName>([
  ['cup', 'cup'],
  ['gift', 'gift'],
  ['star', 'star'],
  ['book', 'book'],
]);
export const emblemIcon = (emblem: string): IconName => EMBLEMS.get(emblem) ?? 'store';

export const digits = (ui: Ui, value: number) =>
  new Intl.NumberFormat(ui.locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-US').format(value);

const unit = (ui: Ui, mechanic: ProgramMechanic, count: number) =>
  ui.text(`card.unit.${mechanic}.${countForm(ui.locale, count)}`);

/** "2 stamps". Arabic says one and two with the word alone. */
export function creditText(ui: Ui, mechanic: ProgramMechanic, count: number): string {
  if (count === 1) return ui.text(`card.earn.${mechanic}.one`);
  if (count === 2) return ui.text(`card.earn.${mechanic}.two`);
  return `${digits(ui, count)} ${unit(ui, mechanic, count)}`;
}

/** "7 / 10 stamps". Without a known rule, the numbers alone. */
export function progressText(program: ProgramCardView, ui: Ui): string {
  const { earning, balance, threshold } = program;
  const numbers = { balance: digits(ui, balance), threshold: digits(ui, threshold) };
  if (!earning) return ui.text('wallet.progress', numbers);
  return ui.text('card.progress', { ...numbers, unit: unit(ui, earning.mechanic, threshold) });
}

/** The earning rule in one line, as published. */
export function ruleText(earning: EarningRule, ui: Ui): string {
  const amount = (minor: number, currency: 'USD' | 'LBP') => ui.ltr(formatSpend(minor, currency, ui.locale));
  if (earning.mechanic === 'visits')
    return ui.text('card.rule.visits', { min: amount(earning.minSpendMinor, earning.currency) });
  if (earning.mechanic === 'points')
    return ui.text('card.rule.points', {
      credit: creditText(ui, 'points', earning.pointsPerUnit),
      amount: amount(earning.unitMinor, earning.currency),
    });
  const credit = creditText(ui, 'stamps', earning.stampsPerItem);
  return earning.qualifyingItem
    ? ui.text('card.rule.item', { credit, item: ui.name(earning.qualifyingItem) })
    : ui.text('card.rule.anyItem', { credit });
}

/** Where a reward stands. A question for the customer comes before everything else. */
export function rewardStatus(reward: RewardSummary, ui: Ui): string {
  if (reward.handover) return ui.text('card.reward.review');
  if (reward.state === 'paused') return ui.text('card.reward.paused');
  if (reward.state === 'collected')
    return ui.text('card.reward.collected', {
      date: ui.day(reward.collectedAt ?? reward.deadline, reward.timeZone),
    });
  const date = ui.moment(reward.deadline, reward.timeZone);
  return ui.text(reward.state === 'available' ? 'card.reward.available' : 'card.reward.expired', { date });
}

/** Where the card stands: its reward once earned, else its own end. */
export function statusText(program: ProgramCardView, reward: RewardSummary | undefined, ui: Ui): string {
  if (reward) return rewardStatus(reward, ui);
  if (program.completed) return ui.text('wallet.program.completed');
  return ui.text(program.status === 'ended' ? 'wallet.program.ended' : 'wallet.program.active', {
    date: ui.moment(program.endsAt, program.timeZone),
  });
}

/** A past program in a few words: what became of it. */
export function pastText(program: ProgramCardView, reward: RewardSummary | undefined, ui: Ui): string {
  if (reward) return ui.text(`past.${reward.state}`, { reward: ui.name(rewardLine(reward, ui)) });
  if (program.completed) return ui.text('wallet.program.completed');
  return ui.text('past.incomplete', {
    balance: digits(ui, program.balance),
    threshold: digits(ui, program.threshold),
  });
}

export interface Notice {
  tone: 'info' | 'success' | 'error';
  title: string;
  message: string;
}

/** What is out of the ordinary with a program now (CUS-05-023: near, extended, incomplete, frozen). */
export function noticesOf(detail: ProgramDetail, ui: Ui): Notice[] {
  const { program, extendedFrom, earningOpen } = detail;
  const { balance, threshold, timeZone, status, completed } = program;
  const end = ui.moment(program.endsAt, timeZone);
  if (status === 'ended')
    return completed
      ? []
      : [
          {
            tone: 'error',
            title: ui.text('program.ended.title', {
              balance: digits(ui, balance),
              threshold: digits(ui, threshold),
            }),
            message: ui.text('program.ended.body'),
          },
        ];
  if (Date.parse(detail.serverTime) < Date.parse(detail.startsAt))
    return [
      {
        tone: 'info',
        title: ui.text('program.future.title'),
        message: ui.text('program.future.body', { date: ui.moment(detail.startsAt, timeZone) }),
      },
    ];
  const notices: Notice[] = [];
  if (!earningOpen)
    notices.push({
      tone: 'error',
      title: ui.text('program.closed.title'),
      message: ui.text('program.closed.body'),
    });
  if (extendedFrom)
    notices.push({
      tone: 'success',
      title: ui.text('program.extended.title'),
      message: ui.text('program.extended.body', { date: end, before: ui.moment(extendedFrom, timeZone) }),
    });
  if (earningOpen && !completed && threshold - balance === 1)
    notices.push({
      tone: 'info',
      title: ui.text(`program.near.title.${program.earning.mechanic}`),
      message: ui.text('program.near.body', { date: end }),
    });
  return notices;
}

/** The published terms of a program as it is now. */
export const termsOf = ({ program, ...detail }: ProgramDetail, ui: Ui): string[] =>
  publishedTerms({ ...program, ...detail }, ui);

/** Published terms, of today or of an earlier version, in the words the retailer approved before publishing. */
export function publishedTerms(
  terms: Pick<ProgramDetail, 'rewardTerms' | 'sharing' | 'startsAt'> &
    Pick<ProgramDetail['program'], 'earning' | 'timeZone' | 'endsAt' | 'returnPolicy'>,
  ui: Ui,
): string[] {
  const { earning, timeZone, rewardTerms, sharing } = terms;
  const amount = (minor: number, currency: 'USD' | 'LBP') => ui.ltr(formatSpend(minor, currency, ui.locale));
  const threshold = digits(ui, earning.threshold);
  const earn =
    earning.mechanic === 'visits'
      ? ui.text('prog.preview.earn.visits', {
          min: amount(earning.minSpendMinor, earning.currency),
          threshold,
        })
      : earning.mechanic === 'points'
        ? ui.text('prog.preview.earn.points', {
            points: digits(ui, earning.pointsPerUnit),
            unit: amount(earning.unitMinor, earning.currency),
            threshold,
          })
        : earning.qualifyingItem
          ? ui.text('prog.preview.earn.stampsItem', {
              perItem: digits(ui, earning.stampsPerItem),
              item: ui.name(earning.qualifyingItem),
              threshold,
            })
          : ui.text('prog.preview.earn.stamps', { perItem: digits(ui, earning.stampsPerItem), threshold });
  const cutoff = new Intl.DateTimeFormat(ui.locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(new Date(terms.endsAt));
  return [
    earn,
    ...(earning.mechanic === 'points'
      ? [ui.text('prog.preview.fullUnits', { unit: amount(earning.unitMinor, earning.currency) })]
      : []),
    `${ui.text('prog.preview.reward', { reward: ui.name(rewardLine(rewardTerms, ui)) })} ${ui.text('prog.preview.once')}`,
    ui.text('prog.preview.window', {
      start: ui.day(terms.startsAt, timeZone),
      end: ui.day(terms.endsAt, timeZone),
      cutoff,
      zone: ui.zone(timeZone),
    }),
    ui.text(sharing === 'sharing' ? 'prog.preview.sharing' : 'prog.preview.exclusive'),
    ui.text(terms.returnPolicy === 'honor_until_deadline' ? 'prog.preview.honor' : 'prog.preview.pause'),
  ];
}
