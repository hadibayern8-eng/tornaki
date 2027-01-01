import type {
  ChangeLine,
  HistoryRecord,
  PurchaseChange,
  PurchaseRecord,
  RecordProgram,
} from '@tornaki/domain/history';
import {
  CURRENCY_MINOR_DIGITS,
  localDateOf,
  type EarningRule,
  type SpendCurrency,
} from '@tornaki/domain/programs';
import { countForm } from '@tornaki/i18n';
import type { Ui } from '../customer-ui';
import { creditText, digits } from '../wallet/program-text';

/**
 * What the history says (owner decision 82), from the facts the API sent. Every time is told in the zone of its
 * shop, or of its program where there is no shop; never in the phone's.
 */
/** What a record is called: its kind, with what is known of a return. */
export function recordTitle(
  { kind, fullReturn }: Pick<HistoryRecord, 'kind' | 'fullReturn'>,
  ui: Ui,
): string {
  if (kind === 'return' && fullReturn !== null)
    return ui.text(fullReturn ? 'record.return.full' : 'record.return.partial');
  return ui.text(`record.${kind}`);
}

/** When something happened, for a row: nothing when its zone is not known. */
const when = (iso: string, zone: string | null, ui: Ui) => (zone === null ? [] : [ui.moment(iso, zone)]);

/**
 * The lines under a row's title: what it was about and where, when it happened, and the later day a purchase
 * joined the account when that was another day. A purchase is dated by when it was bought.
 */
export function recordLines(record: HistoryRecord, ui: Ui): string[] {
  const { shop, program, purchasedAt, at, timeZone, kind } = record;
  const of = [program, shop].flatMap((name) => (name === null ? [] : [ui.name(name)]));
  const lines = [[...of, ...when(purchasedAt ?? at, timeZone, ui)].join(' · ')];
  if (purchasedAt === null || timeZone === null) return lines;
  const days = [purchasedAt, at].map((iso) => localDateOf(new Date(iso), timeZone));
  if (kind === 'outage_purchase')
    lines.push(ui.text('record.time.approved', { date: ui.moment(at, timeZone) }));
  else if (days[0] !== days[1]) lines.push(ui.text('record.time.claimed', { date: ui.moment(at, timeZone) }));
  return lines;
}

/** Whether a row leads anywhere. One of a kind the app does not know never does. */
export const canOpen = ({ kind, purchase, rewardId }: HistoryRecord): boolean =>
  kind === 'complaint' || purchase !== null || rewardId !== null;

/** Under the title of a purchase: where it stands. */
export function purchaseLead({ kind, state, programs }: PurchaseRecord, ui: Ui): string {
  if (kind === 'outage_claim') return ui.text('record.lead.outage');
  if (state === 'complete' && programs.length === 0) return ui.text('record.nothing');
  return ui.text(`record.lead.${state}`);
}

/** Every time of the purchase, each with what it is the time of. */
export function purchaseTimes(purchase: PurchaseRecord, ui: Ui): string[] {
  const { kind, timeZone, purchasedAt, claimedAt, settledAt, approvedAt, cancelledAt, businessDate } =
    purchase;
  const at = (
    key: 'bought' | 'claimed' | 'sent' | 'settled' | 'approved' | 'cancelled',
    iso: string | null,
  ) => (iso === null ? [] : [ui.text(`record.time.${key}`, { date: ui.moment(iso, timeZone) })]);
  return [
    ...at('bought', purchasedAt),
    // The shop's business day is told only when it is not the day of the purchase itself.
    ...(businessDate === localDateOf(new Date(purchasedAt), timeZone)
      ? []
      : [ui.text('record.time.businessDay', { date: ui.day(`${businessDate}T12:00:00Z`, 'UTC') })]),
    ...at(kind === 'outage_claim' ? 'sent' : 'claimed', claimedAt),
    ...at('approved', approvedAt),
    ...at('settled', settledAt),
    ...at('cancelled', cancelledAt),
    ui.text('record.times.zone', { zone: ui.zone(timeZone) }),
  ];
}

/** An amount as on a receipt, with its cents also when there are none: "$9.00". */
export function amountText({ minor, currency }: { minor: number; currency: SpendCurrency }, ui: Ui): string {
  const decimals = CURRENCY_MINOR_DIGITS[currency];
  const amount = new Intl.NumberFormat(ui.locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  // Minor units are whole and below 2^53, so the division shows every one of them.
  return ui.ltr(amount.format(minor / 10 ** decimals));
}

/** What of the purchase counted for a program: its items, or its eligible spend. */
function countedText(rule: EarningRule, value: number, ui: Ui): string {
  return rule.mechanic === 'stamps'
    ? ui.text('record.counted.items', { count: digits(ui, value) })
    : ui.text('record.counted.spend', { amount: amountText({ minor: value, currency: rule.currency }, ui) });
}

const numbersOf = (before: number, after: number, ui: Ui) => ({
  before: ui.ltr(digits(ui, before)),
  after: ui.ltr(digits(ui, after)),
});
/** The words after a balance: "10 stamps". */
const balanceParts = (rule: EarningRule, before: number, after: number, ui: Ui) => ({
  ...numbersOf(before, after, ui),
  unit: ui.text(`card.unit.${rule.mechanic}.${countForm(ui.locale, Math.abs(after))}`),
});

/** What the purchase did for one program, as it was recorded, and what it counts for since. */
export function programLines(program: RecordProgram, ui: Ui): string[] {
  const { terms, status, counted, quantity, balanceBefore, balanceAfter, countsNow, version } = program;
  const renamed =
    program.currentName === program.name
      ? []
      : [ui.text('record.renamed', { name: ui.name(program.currentName) })];
  const versionLine = ui.text('record.version', { version: digits(ui, version) });
  // Without its rule a number has no unit, and says nothing.
  if (!terms) return [...renamed, versionLine];
  const rule = terms.earning;
  const credit = creditText(ui, rule.mechanic, quantity);
  return [
    ...renamed,
    // Before the payment, and after a cancellation, nothing was counted.
    ...(counted === null || status !== 'credited' ? [] : [countedText(rule, counted, ui)]),
    ...(status === 'provisional' ? [ui.text('record.pending', { credit })] : []),
    ...(status === 'cancelled' ? [ui.text('record.notCounted', { credit })] : []),
    ...(status === 'credited' && balanceAfter === null ? [credit] : []),
    ...(balanceBefore !== null && balanceAfter !== null
      ? [ui.text('record.moved', balanceParts(rule, balanceBefore, balanceAfter, ui))]
      : []),
    ...(program.completedNow ? [ui.text('record.completed')] : []),
    ...(countsNow === null || countsNow === quantity
      ? []
      : [ui.text('record.countsNow', { credit: creditText(ui, rule.mechanic, countsNow) })]),
    versionLine,
  ];
}

const REVIEW_OUTCOMES = new Set(['kept_by_customer', 'settled_at_till']);

/** How the shop's review of a collected reward stands. */
function reviewText(review: NonNullable<ChangeLine['review']>, ui: Ui): string {
  if (review.status === 'open') return ui.text('reward.review.open');
  const outcome = REVIEW_OUTCOMES.has(review.outcome ?? '') ? review.outcome : 'other';
  const reason = review.reason === null ? '' : ui.name(review.reason);
  return ui.text(`reward.review.${outcome as 'other'}`, { reason }).trim();
}

/** What a return or correction did in one program: what was affected, the balance, and the reward. */
export function changeLines(
  { kind }: Pick<PurchaseChange, 'kind'>,
  line: ChangeLine,
  rule: EarningRule | null,
  ui: Ui,
): string[] {
  const { delta, balanceBefore, balanceAfter, quantityAfter, quantityBefore, outcome, rewardEffect, review } =
    line;
  const affected = () => {
    if (!rule || !delta) return [];
    // A return is an amount; a correction is a difference, and says which way it went.
    const sign = kind === 'return' ? '' : delta < 0 ? '−' : '+';
    const size = Math.abs(delta);
    return rule.mechanic === 'stamps'
      ? [ui.text(`record.affected.${kind}.items`, { delta: ui.ltr(`${sign}${digits(ui, size)}`) })]
      : [
          ui.text(`record.affected.${kind}.spend`, {
            delta: ui.ltr(`${sign}${amountText({ minor: size, currency: rule.currency }, ui)}`),
          }),
        ];
  };
  const balance = () => {
    if (outcome === 'program_ended') return ui.text('record.balance.ended');
    // Only the server's own word says that nothing moved; what is missing says nothing (owner decision 82A, C6-02).
    if (outcome === 'unchanged') return ui.text('record.balance.same');
    if (balanceBefore === null || balanceAfter === null) return ui.text('record.balance.unknown');
    return rule
      ? ui.text('record.balance', balanceParts(rule, balanceBefore, balanceAfter, ui))
      : ui.text('record.balance.plain', numbersOf(balanceBefore, balanceAfter, ui));
  };
  return [
    ...affected(),
    balance(),
    ...(rule && quantityAfter !== quantityBefore
      ? [ui.text('record.countsAfter', { credit: creditText(ui, rule.mechanic, quantityAfter) })]
      : []),
    ...(rewardEffect === 'honored' || rewardEffect === 'paused' || rewardEffect === 'resumed'
      ? [ui.text(`record.effect.${rewardEffect}`)]
      : []),
    ...(review ? [reviewText(review, ui)] : []),
  ];
}

/** The title of a change: the shop's review of a collected reward comes before what the change was. */
export function changeTitle(change: PurchaseChange, ui: Ui): string {
  const reviews = change.lines.flatMap(({ review }) => (review ? [review] : []));
  if (reviews.length === 0) return recordTitle(change, ui);
  return ui.text(
    reviews.some(({ status }) => status === 'open') ? 'record.review.open' : 'record.review.closed',
  );
}
