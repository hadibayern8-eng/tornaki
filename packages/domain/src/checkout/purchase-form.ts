import { parseIntegerInput, type IntegerInputProblem } from '../integer-input.js';
import { PROGRAM_LIMITS, type SpendCurrency } from '../programs/terms.js';
import { parseMoneyInput, type MoneyInputProblem } from '../programs/spend.js';
import type { PurchaseInputs } from '../programs/selection.js';

/**
 * The purchase form shared by the cashier app and the manager's outage review (phase 04): what the
 * person typed for each program, read with the accepted parsers and turned into `PurchaseInputs`.
 *
 * - Whole numbers (item counts) use `parseIntegerInput` (owner decisions 22 and 39).
 * - Amounts use `parseMoneyInput` in the field's own currency and the form's locale (owner
 *   decisions 32 and 33). Nothing is converted between currencies.
 * - Transaction-wide values (a Visit card's purchase total) are typed once per currency; program
 *   values (items, eligible spend) per program, as the selection contract requires.
 * - A problem in any field refuses the whole form: nothing ambiguous is ever sent.
 */
/** The part of a tile's input description the form reads (EarningInputSpec, templates.ts). */
export type FormInput =
  | { kind: 'item_quantity'; qualifyingItem?: string | null; reuseKey: string | null }
  | { kind: 'transaction_spend'; currency: SpendCurrency }
  | { kind: 'eligible_spend'; currency: SpendCurrency };

export interface FormProgram {
  programId: string;
  input: FormInput;
}

export interface PurchaseFormValues {
  /** The transaction total typed per currency (Visit cards share it). */
  transactionSpend: Partial<Record<SpendCurrency, string>>;
  /** Per program: the item count or the eligible spend, as typed. Blank means "not for this purchase". */
  programs: Record<string, string>;
}

export type FieldProblem = IntegerInputProblem | MoneyInputProblem | 'currency_conflict';

export type PurchaseFormResult =
  | { ok: true; inputs: PurchaseInputs }
  | {
      ok: false;
      /** Field key: `transaction:<currency>` or `program:<programId>`; or `form` when nothing was entered. */
      problems: Record<string, FieldProblem | 'nothing_entered'>;
    };

export const ITEM_COUNT_BOUNDS = { min: 1, max: PROGRAM_LIMITS.itemCountMax } as const;

export function buildPurchaseInputs(
  programs: readonly FormProgram[],
  values: PurchaseFormValues,
  locale: 'en' | 'ar',
): PurchaseFormResult {
  const problems: Record<string, FieldProblem | 'nothing_entered'> = {};
  const entries: { programId: string; itemCount?: number; eligibleSpendMinor?: number }[] = [];
  let currency: SpendCurrency | undefined;
  let transactionSpendMinor: number | undefined;
  const useCurrency = (next: SpendCurrency, field: string) => {
    if (currency && currency !== next) {
      problems[field] = 'currency_conflict';
      return false;
    }
    currency = next;
    return true;
  };

  for (const [code, typed] of Object.entries(values.transactionSpend) as [SpendCurrency, string][]) {
    if (!typed || typed.trim() === '') continue;
    const field = `transaction:${code}`;
    const parsed = parseMoneyInput(typed, code, locale);
    if (!parsed.ok) problems[field] = parsed.problem;
    else if (parsed.minor > PROGRAM_LIMITS.spendMinorMax) problems[field] = 'too_large';
    else if (useCurrency(code, field)) transactionSpendMinor = parsed.minor;
  }

  for (const program of programs) {
    const typed = values.programs[program.programId];
    if (program.input.kind === 'transaction_spend' || !typed || typed.trim() === '') continue;
    const field = `program:${program.programId}`;
    if (program.input.kind === 'item_quantity') {
      const parsed = parseIntegerInput(typed, ITEM_COUNT_BOUNDS);
      if (!parsed.ok) problems[field] = parsed.problem;
      else entries.push({ programId: program.programId, itemCount: parsed.value });
    } else {
      const parsed = parseMoneyInput(typed, program.input.currency, locale);
      if (!parsed.ok) problems[field] = parsed.problem;
      else if (parsed.minor > PROGRAM_LIMITS.spendMinorMax) problems[field] = 'too_large';
      else if (useCurrency(program.input.currency, field))
        entries.push({ programId: program.programId, eligibleSpendMinor: parsed.minor });
    }
  }

  if (Object.keys(problems).length > 0) return { ok: false, problems };
  if (entries.length === 0 && transactionSpendMinor === undefined) {
    return { ok: false, problems: { form: 'nothing_entered' } };
  }
  return {
    ok: true,
    inputs: {
      ...(currency ? { currency } : {}),
      ...(transactionSpendMinor !== undefined ? { transactionSpendMinor } : {}),
      programs: entries,
    },
  };
}

/**
 * The currencies whose transaction total the form asks for: one per Visit card currency at the
 * shop, shared by every Visit card of that currency (their `reuseKey`).
 */
export function transactionCurrencies(programs: readonly FormProgram[]): SpendCurrency[] {
  const set = new Set<SpendCurrency>();
  for (const program of programs)
    if (program.input.kind === 'transaction_spend') set.add(program.input.currency);
  return [...set].sort();
}

/**
 * Programs whose value can be copied from another program already filled (identical published
 * qualifying-item definitions share a `reuseKey`; spend targets never do).
 */
export function reusableFrom(
  programs: readonly FormProgram[],
  programId: string,
  values: Record<string, string>,
): string | null {
  const target = programs.find((program) => program.programId === programId);
  const key = target?.input.kind === 'item_quantity' ? target.input.reuseKey : null;
  if (!key) return null;
  for (const program of programs) {
    if (program.programId === programId || program.input.kind !== 'item_quantity') continue;
    if (program.input.reuseKey === key && (values[program.programId] ?? '').trim() !== '')
      return program.programId;
  }
  return null;
}
