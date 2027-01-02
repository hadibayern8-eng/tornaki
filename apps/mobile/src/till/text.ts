import { receiptRequired, type OfferOption } from '@tornaki/domain/checkout';
import { formatSpend, type ExclusionReason, type SpendCurrency } from '@tornaki/domain/programs';
import type { MessageKey } from '@tornaki/i18n';
import type { Tile } from '../cashier-tiles';
import type { TillProgram } from '../checkout-flow';
import { rewardLine, type Ui } from '../customer-ui';
import { creditText, digits, ruleText } from '../wallet/program-text';

/** The words of the till that several of its pages share. Free of React Native, so they run in unit tests. */
export const money = (ui: Ui, minor: number, currency: SpendCurrency) =>
  ui.ltr(formatSpend(minor, currency, ui.locale));

export const nameOf = (programId: string, programs: readonly TillProgram[], tiles: readonly Tile[]) =>
  tiles.find((tile) => tile.programId === programId)?.name ??
  programs.find((program) => program.programId === programId)?.name ??
  '';

/** What the cashier enters for a program. */
export function fieldLabel({ input }: TillProgram, ui: Ui): string {
  if (input.kind === 'item_quantity')
    return ui.text('checkout.items.label', {
      item: input.qualifyingItem ? ui.name(input.qualifyingItem) : ui.text('checkout.items.anyItem'),
    });
  return ui.text(input.kind === 'transaction_spend' ? 'checkout.spend.label' : 'checkout.eligible.label', {
    currency: input.currency,
  });
}

/** "2 stamps in Coffee card", with the unit of its program when that is known. */
export function creditIn(
  credit: { programId: string; name: string; quantity: number },
  tiles: readonly Tile[],
  ui: Ui,
): string {
  const mechanic = tiles.find((tile) => tile.programId === credit.programId)?.earning.mechanic;
  return ui.text('till.review.credit', {
    credit: mechanic ? creditText(ui, mechanic, credit.quantity) : digits(ui, credit.quantity),
    program: ui.name(credit.name),
  });
}

const REASONS = new Map<ExclusionReason, MessageKey>([
  ['below_minimum_spend', 'till.reason.below_minimum_spend'],
  ['nothing_earned', 'till.reason.nothing_earned'],
  ['currency_mismatch', 'till.reason.currency_mismatch'],
  ['quantity_out_of_range', 'till.reason.quantity_out_of_range'],
  ['subscription_inactive', 'till.reason.subscription_inactive'],
  ['not_published', 'till.reason.not_running'],
  ['not_started', 'till.reason.not_running'],
  ['expired', 'till.reason.not_running'],
  ['shop_not_participating', 'till.reason.not_running'],
]);
export const reasonText = (program: { name: string; reason: ExclusionReason }, ui: Ui) =>
  `${ui.name(program.name)}: ${ui.text(REASONS.get(program.reason) ?? 'till.reason.other')}`;

/**
 * Whether the payment of this offer will need a receipt: the server's own rule (domain, receipt.ts). Never needed for
 * the QR. Null when the app does not know the offer's kind: then only "may" is true.
 */
export function receiptNeed(offer: OfferOption | null): boolean | null {
  if (!offer) return false;
  const { kind, valueMinor, currency } = offer;
  if (kind === 'capped' || kind === 'customer_specific')
    return receiptRequired({ kind, valueMinor, currency });
  return null;
}

/** What a tile says, line by line; two programs of one name differ in their rule, reward or end. */
export function tileLines(tile: Tile, ui: Ui) {
  const reward = tile.reward;
  const description = rewardLine(
    {
      kind: reward.kind,
      description: ui.name(reward.description),
      percent: 'percent' in reward ? reward.percent : null,
      amountMinor: 'amountMinor' in reward ? reward.amountMinor : null,
      currency: 'currency' in reward ? reward.currency : null,
    },
    ui,
  );
  return {
    status: ui.text(`tiles.status.${tile.status}`),
    rule: ruleText(tile.earning, ui),
    reward: ui.text('till.tile.reward', {
      threshold: creditText(ui, tile.earning.mechanic, tile.earning.threshold),
      reward: description,
    }),
    ends: [
      ui.text('tiles.endsAt', { date: ui.moment(tile.endsAt, tile.timeZone) }),
      tile.sharing === 'exclusive' && ui.text('tiles.exclusive'),
    ]
      .filter(Boolean)
      .join(' · '),
  };
}
