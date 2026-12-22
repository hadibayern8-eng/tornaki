import { PROGRAM_LIMITS, earnedUnits, type EarningInputs, type EarningRule } from '../programs/terms.js';
import { programEarningInputs, type PurchaseInputs } from '../programs/selection.js';

/**
 * Return and correction arithmetic (owner decision 51, D1 and D5; interpretation I1; review finding
 * P05-01; docs/decisions/0021, section 3). Pure and exact: integers only, never floating point.
 *
 * Each credited purchase and program keeps three sets of inputs, never derived from ledger units:
 * - original: what the purchase earned with (the earn entry's own recorded inputs);
 * - corrected: what was actually bought, after manager corrections (starts as the original);
 * - returned: the cumulative inputs taken back by returns.
 * What the purchase should credit now is the program's own earning rule (its earn entry's published
 * version) applied to corrected − returned. The ledger moves by the difference with what it credits.
 */
export type CreditField = 'itemCount' | 'transactionSpendMinor' | 'spendMinor';

/** The one input a template's quantity depends on (the currency is fixed by the program). */
export function creditField(rule: EarningRule): CreditField {
  return rule.mechanic === 'stamps'
    ? 'itemCount'
    : rule.mechanic === 'visits'
      ? 'transactionSpendMinor'
      : 'spendMinor';
}

/** The largest value of a field: a whole purchase's limits (PROGRAM_LIMITS). */
function fieldMax(field: CreditField): number {
  return field === 'itemCount' ? PROGRAM_LIMITS.itemCountMax : PROGRAM_LIMITS.spendMinorMax;
}

const isCount = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

/** A field's value in recorded inputs, or null when the record lacks it (never guessed). */
export function fieldValue(inputs: EarningInputs, rule: EarningRule): number | null {
  const field = creditField(rule);
  const value = inputs[field];
  return isCount(value, fieldMax(field)) ? value : null;
}

/**
 * Whether an earn entry's recorded inputs hold every fact its rule reads: the quantity field and,
 * for spend templates, the program's currency. Entries written before 0007 may not.
 */
export function originalInputsComplete(inputs: EarningInputs, rule: EarningRule): boolean {
  if (fieldValue(inputs, rule) === null) return false;
  return rule.mechanic === 'stamps' || inputs.currency === rule.currency;
}

/** The same inputs with the field replaced (the currency, if any, is kept). */
export function withField(inputs: EarningInputs, rule: EarningRule, value: number): EarningInputs {
  return { ...inputs, [creditField(rule)]: value };
}

/** What a purchase should credit for these remaining inputs: the rule's units, or nothing. */
export function targetQuantity(rule: EarningRule, remaining: EarningInputs): number {
  const earned = earnedUnits(rule, remaining);
  if (earned.ok) return earned.quantity;
  if (earned.reason === 'nothing_earned' || earned.reason === 'below_minimum_spend') return 0;
  // Recorded inputs that the rule refuses outright are a data fault, never a zero.
  throw new RangeError(`Recorded inputs are not valid for this program: ${earned.reason}`);
}

export interface CreditState {
  rule: EarningRule;
  corrected: EarningInputs;
  returned: EarningInputs;
  /** What the purchase credits in the program now (net of earlier returns and corrections). */
  credited: number;
}

export type ChangeRefusal =
  'return_exceeds_purchase' | 'return_correction_invalid' | 'correction_below_returned' | 'amount_invalid';

export type ChangeResult =
  | {
      ok: true;
      corrected: EarningInputs;
      returned: EarningInputs;
      /** Signed change of the field this record makes (returned or corrected). */
      fieldDelta: number;
      quantityBefore: number;
      quantityAfter: number;
      /** Signed ledger movement: quantityAfter − quantityBefore. */
      ledgerDelta: number;
    }
  | { ok: false; reason: ChangeRefusal };

function settle(
  state: CreditState,
  corrected: EarningInputs,
  returned: EarningInputs,
  fieldDelta: number,
): ChangeResult {
  const field = creditField(state.rule);
  const remaining = withField(
    corrected,
    state.rule,
    (corrected[field] as number) - (returned[field] as number),
  );
  const after = targetQuantity(state.rule, remaining);
  return {
    ok: true,
    corrected,
    returned,
    fieldDelta,
    quantityBefore: state.credited,
    quantityAfter: after,
    ledgerDelta: after - state.credited,
  };
}

/**
 * A return of `amount` more of the field (items, or minor units of spend). `amount` may be zero only
 * as part of a return of several programs. Never more than what remains.
 */
export function applyReturn(state: CreditState, amount: number): ChangeResult {
  const field = creditField(state.rule);
  if (!isCount(amount, fieldMax(field))) return { ok: false, reason: 'amount_invalid' };
  const corrected = state.corrected[field] as number;
  const returned = (state.returned[field] as number) + amount;
  if (returned > corrected) return { ok: false, reason: 'return_exceeds_purchase' };
  return settle(state, state.corrected, withField(state.returned, state.rule, returned), amount);
}

/** Every remaining input returned at once (a full return). */
export function applyFullReturn(state: CreditState): ChangeResult {
  const field = creditField(state.rule);
  return applyReturn(state, (state.corrected[field] as number) - (state.returned[field] as number));
}

/**
 * A compensating correction of an earlier return: that return actually took back `restated`, not
 * `recorded` (zero undoes it). The cumulative returned inputs move by the difference.
 */
export function applyReturnCorrection(state: CreditState, recorded: number, restated: number): ChangeResult {
  const field = creditField(state.rule);
  if (!isCount(restated, fieldMax(field)) || !isCount(recorded, fieldMax(field)))
    return { ok: false, reason: 'amount_invalid' };
  const returned = (state.returned[field] as number) - recorded + restated;
  if (returned < 0) return { ok: false, reason: 'return_correction_invalid' };
  if (returned > (state.corrected[field] as number)) return { ok: false, reason: 'return_exceeds_purchase' };
  return settle(state, state.corrected, withField(state.returned, state.rule, returned), restated - recorded);
}

/**
 * A manager correction (D5): the purchase actually had `actual` of the field. It may increase or
 * decrease the credit, never below what was already returned.
 */
export function applyCorrection(state: CreditState, actual: number): ChangeResult {
  const field = creditField(state.rule);
  if (!isCount(actual, fieldMax(field))) return { ok: false, reason: 'amount_invalid' };
  if (actual < (state.returned[field] as number)) return { ok: false, reason: 'correction_below_returned' };
  const before = state.corrected[field] as number;
  return settle(state, withField(state.corrected, state.rule, actual), state.returned, actual - before);
}

/** A fresh state for a purchase never returned or corrected: nothing returned, credited as earned. */
export function initialCreditState(
  rule: EarningRule,
  original: EarningInputs,
  credited: number,
): CreditState {
  return { rule, corrected: original, returned: withField(original, rule, 0), credited };
}

/**
 * The amount a request states for one credited program, in that program's own field: an item
 * stamp card's `programs[].itemCount`, a visit card's `transactionSpendMinor` (one fact of the
 * whole transaction), a spend target's `programs[].eligibleSpendMinor`. Null when the request does
 * not mention it. A misrouted field or another currency is refused.
 */
export function requestedAmount(
  rule: EarningRule,
  programId: string,
  request: PurchaseInputs,
): { ok: true; amount: number | null } | { ok: false; reason: 'input_not_applicable' | 'currency_mismatch' } {
  const inputs = programEarningInputs(rule, programId, request);
  if (!inputs.ok) return { ok: false, reason: 'input_not_applicable' };
  const value = inputs.inputs[creditField(rule)];
  if (value === undefined) return { ok: true, amount: null };
  if (rule.mechanic !== 'stamps' && inputs.inputs.currency !== rule.currency)
    return { ok: false, reason: 'currency_mismatch' };
  return { ok: true, amount: value };
}
