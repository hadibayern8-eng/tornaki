import { isCount, isInstant, isListOf, isObject, isText, oneOf } from '../answer-checks.js';
import type { ExclusionReason, PurchaseInputs } from '../programs/selection.js';
import { PROGRAM_LIMITS } from '../programs/terms.js';
import type { FormProgram } from './purchase-form.js';

/**
 * What the entered details can earn, as the server works it out before a sale exists (POST
 * /v1/shops/{shopId}/program-selection; owner decision 89, D01). It is advice for the purchase review: it
 * creates, reserves and credits nothing, and the sale issued afterwards is judged again by the server.
 *
 * The app never calculates a credit. It only refuses an answer that cannot be about these details: one that is
 * malformed, contradicts itself, or credits a program nothing was entered for. `null` then means "not known".
 */
export interface PreviewProgram {
  programId: string;
  name: string;
  quantity: number;
}

export interface PurchasePreview {
  options: { kind: 'sharing_set' | 'exclusive'; programs: PreviewProgram[] }[];
  /** Programs that earn nothing from this purchase, with the server's reason. */
  excluded: { programId: string; name: string; reason: ExclusionReason }[];
  evaluatedAt: string;
}

const TEMPLATES = ['item_stamp_card', 'visit_card', 'spend_target'] as const;
type Template = (typeof TEMPLATES)[number];
const TEMPLATE_OF = {
  item_quantity: 'item_stamp_card',
  transaction_spend: 'visit_card',
  eligible_spend: 'spend_target',
} as const satisfies Record<FormProgram['input']['kind'], Template>;

const REASONS = {
  not_published: true,
  not_started: true,
  expired: true,
  shop_not_participating: true,
  subscription_inactive: true,
  version_snapshot_invalid: true,
  missing_item_count: true,
  missing_transaction_spend: true,
  missing_spend: true,
  currency_mismatch: true,
  inputs_invalid: true,
  below_minimum_spend: true,
  nothing_earned: true,
  quantity_out_of_range: true,
} as const satisfies Record<ExclusionReason, true>;
const isReason = (value: unknown): value is ExclusionReason =>
  typeof value === 'string' && Object.hasOwn(REASONS, value);

/** Reasons that are about the moment or the shop's plan, not about what was typed. */
const OF_THE_MOMENT: ReadonlySet<ExclusionReason> = new Set([
  'not_published',
  'not_started',
  'expired',
  'shop_not_participating',
  'subscription_inactive',
  'version_snapshot_invalid',
]);
export const isOfTheMoment = (reason: ExclusionReason) => OF_THE_MOMENT.has(reason);

export function readPurchasePreview(
  answer: unknown,
  asked: { inputs: PurchaseInputs; programs: readonly FormProgram[] },
): PurchasePreview | null {
  if (!isObject(answer) || !isInstant(answer.evaluatedAt)) return null;
  const { inputs } = asked;
  const entered = new Map((inputs.programs ?? []).map((entry) => [entry.programId, entry]));
  const known = new Map(
    asked.programs.map((program) => [program.programId, TEMPLATE_OF[program.input.kind]]),
  );
  const seen = new Set<string>();

  /** A program the answer names: once, and of the kind the cashier entered it as. */
  const named = (value: unknown): value is { programId: string; name: string; template: Template } => {
    if (!isObject(value) || !isText(value.programId) || !isText(value.name)) return false;
    if (!oneOf(value.template, TEMPLATES) || seen.has(value.programId)) return false;
    const template = known.get(value.programId);
    if (template !== undefined && template !== value.template) return false;
    seen.add(value.programId);
    return true;
  };

  /** A credit that follows from these details: computed from what was entered, in a quantity that can exist. */
  const credited = (value: unknown): boolean => {
    if (!named(value)) return false;
    const { programId, template, quantity, inputs: used } = value as typeof value & Record<string, unknown>;
    if (!isCount(quantity) || quantity < 1 || !isObject(used)) return false;
    const own = entered.get(programId);
    if (template === 'visit_card')
      return (
        inputs.transactionSpendMinor !== undefined &&
        used.transactionSpendMinor === inputs.transactionSpendMinor &&
        used.currency === inputs.currency &&
        quantity === 1
      );
    if (template === 'item_stamp_card')
      return (
        own?.itemCount !== undefined &&
        used.itemCount === own.itemCount &&
        quantity % own.itemCount === 0 &&
        quantity <= own.itemCount * PROGRAM_LIMITS.stampsPerItemMax
      );
    return (
      own?.eligibleSpendMinor !== undefined &&
      used.spendMinor === own.eligibleSpendMinor &&
      used.currency === inputs.currency
    );
  };

  const isOption = (value: unknown) =>
    isObject(value) &&
    oneOf(value.kind, ['sharing_set', 'exclusive'] as const) &&
    isListOf(value.programs, credited) &&
    (value.kind === 'exclusive'
      ? (value.programs as unknown[]).length === 1
      : (value.programs as unknown[]).length > 0);

  /** "Nothing was entered" cannot be said of a program something was entered for. */
  const isExcluded = (value: unknown) => {
    if (!named(value)) return false;
    const { programId, reason } = value as typeof value & { reason?: unknown };
    const own = entered.get(programId);
    return (
      isReason(reason) &&
      !(reason === 'missing_item_count' && own?.itemCount !== undefined) &&
      !(reason === 'missing_spend' && own?.eligibleSpendMinor !== undefined) &&
      !(reason === 'missing_transaction_spend' && inputs.transactionSpendMinor !== undefined)
    );
  };

  if (!isListOf(answer.options, isOption) || !isListOf(answer.excluded, isExcluded)) return null;
  const options = answer.options as PurchasePreview['options'];
  if (options.filter(({ kind }) => kind === 'sharing_set').length > 1) return null;
  if (answer.automatic !== (options.length === 1)) return null;
  // Whatever was entered is answered for, one way or the other.
  for (const programId of entered.keys()) if (!seen.has(programId)) return null;
  return {
    options: options.map(({ kind, programs }) => ({
      kind,
      programs: programs.map(({ programId, name, quantity }) => ({ programId, name, quantity })),
    })),
    excluded: (answer.excluded as PurchasePreview['excluded']).map(({ programId, name, reason }) => ({
      programId,
      name,
      reason,
    })),
    evaluatedAt: answer.evaluatedAt,
  };
}
