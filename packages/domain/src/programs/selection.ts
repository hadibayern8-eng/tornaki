import {
  earnedUnits,
  programPhase,
  type EarningInputs,
  type EarningRefusalReason,
  type EarningRule,
  type SharingMode,
} from './terms.js';

/**
 * Which programs one purchase may credit (business flow: Creating a loyalty program; checkout
 * rule 3). Pure: the caller loads the shop's candidate programs, the version each is bound to,
 * and their coverage facts.
 *
 * - Only published programs that are active now, include this shop, have active plan benefits
 *   and earn something from their own inputs are eligible.
 * - If every eligible program shares, all of them are credited automatically.
 * - If any is exclusive, the customer chooses: one option holding every sharing program (when
 *   there is one), plus one option per exclusive program. An exclusive choice credits only
 *   that program.
 *
 * Each credited program keeps its own rule version, accepted inputs and quantity: progress is
 * never combined across programs.
 */
export interface SelectionCandidate {
  programId: string;
  /** The published version whose earning rule applies. */
  version: number;
  status: 'draft' | 'published';
  startsAt: Date;
  endsAt: Date;
  sharing: SharingMode;
  earning: EarningRule;
  /** The purchase's shop participates in this program. */
  participating: boolean;
  /** Effective entitlement allows earning at this shop now (shop covered, benefits active). */
  earningAllowed: boolean;
  /** The published snapshot could not be read or contradicts the program: never credited. */
  snapshotInvalid?: boolean;
}

/**
 * What one purchase supplies (finding 2 of the final phase 03 review; docs/architecture/data-api.md,
 * "Program selection inputs"). Transaction-wide facts are stated once; everything that depends on
 * a program's own qualification is stated per program and never reused for another program:
 *
 * - `currency` and `transactionSpendMinor`: the verified transaction total, in exact minor units.
 *   It is the same fact for every Visit card (each applies its own published minimum), so it is
 *   shared. A spend target uses the currency only.
 * - `programs[].itemCount`: the quantity of *that* stamp card's qualifying item. Three coffees
 *   earn on the coffee card, not on a sandwich card; a program with no entry has no input.
 * - `programs[].eligibleSpendMinor`: the spend eligible under *that* spend target.
 *
 * The server never infers that two programs' items or eligible spend are the same thing. Where
 * qualification is identical, the client restates the value for each program; the tile
 * metadata's `reuseKey` (templates.ts) tells it when a value already entered applies.
 */
export interface ProgramPurchaseInput {
  programId: string;
  itemCount?: number;
  eligibleSpendMinor?: number;
}

export interface PurchaseInputs {
  currency?: string;
  transactionSpendMinor?: number;
  programs?: readonly ProgramPurchaseInput[];
}

/** A request-level problem: the inputs are refused as a whole and nothing is selected. */
export type InputProblem = 'unknown_program_input' | 'duplicate_program_input' | 'input_not_applicable';

export type ExclusionReason =
  | 'not_published'
  | 'not_started'
  | 'expired'
  | 'shop_not_participating'
  | 'subscription_inactive'
  | 'version_snapshot_invalid'
  | EarningRefusalReason;

export interface CreditedProgram {
  programId: string;
  version: number;
  quantity: number;
  /** The program-specific facts the quantity was computed from (what the ledger records). */
  inputs: EarningInputs;
}

export interface SelectionOption {
  kind: 'sharing_set' | 'exclusive';
  programs: CreditedProgram[];
}

export interface SelectionResult {
  /** True when the purchase credits without a customer choice. */
  automatic: boolean;
  options: SelectionOption[];
  excluded: { programId: string; reason: ExclusionReason }[];
  /** Refused inputs; when any is present, `options` is empty (fail closed). */
  inputProblems: { programId: string; problem: InputProblem }[];
}

/**
 * The earning inputs of one program for one purchase: the transaction-wide facts its template
 * may use, and only its own program-specific entry. A program-specific field the template does
 * not read (an item count for a spend target) is refused, never ignored: it is a misrouted input.
 */
export function programEarningInputs(
  rule: EarningRule,
  programId: string,
  purchase: PurchaseInputs,
): { ok: true; inputs: EarningInputs } | { ok: false; problem: 'input_not_applicable' } {
  const own = purchase.programs?.find((entry) => entry.programId === programId);
  const currency = purchase.currency === undefined ? {} : { currency: purchase.currency };
  if (rule.mechanic === 'stamps') {
    if (own?.eligibleSpendMinor !== undefined) return { ok: false, problem: 'input_not_applicable' };
    return { ok: true, inputs: own?.itemCount === undefined ? {} : { itemCount: own.itemCount } };
  }
  if (rule.mechanic === 'visits') {
    if (own && (own.itemCount !== undefined || own.eligibleSpendMinor !== undefined))
      return { ok: false, problem: 'input_not_applicable' };
    return {
      ok: true,
      inputs:
        purchase.transactionSpendMinor === undefined
          ? currency
          : { transactionSpendMinor: purchase.transactionSpendMinor, ...currency },
    };
  }
  if (own?.itemCount !== undefined) return { ok: false, problem: 'input_not_applicable' };
  return {
    ok: true,
    inputs:
      own?.eligibleSpendMinor === undefined ? currency : { spendMinor: own.eligibleSpendMinor, ...currency },
  };
}

/** Refused inputs: an entry for a program that is not a candidate here, a repeat, or a misrouted field. */
function inputProblems(
  candidates: SelectionCandidate[],
  purchase: PurchaseInputs,
): SelectionResult['inputProblems'] {
  const problems: SelectionResult['inputProblems'] = [];
  const byId = new Map(candidates.map((candidate) => [candidate.programId, candidate]));
  const seen = new Set<string>();
  for (const entry of purchase.programs ?? []) {
    if (seen.has(entry.programId)) {
      problems.push({ programId: entry.programId, problem: 'duplicate_program_input' });
      continue;
    }
    seen.add(entry.programId);
    const candidate = byId.get(entry.programId);
    if (!candidate) {
      // Another shop's, another brand's or an unknown program: never credited from here.
      problems.push({ programId: entry.programId, problem: 'unknown_program_input' });
      continue;
    }
    const inputs = programEarningInputs(candidate.earning, candidate.programId, purchase);
    if (!inputs.ok) problems.push({ programId: entry.programId, problem: inputs.problem });
  }
  return problems.sort(
    (a, b) => a.programId.localeCompare(b.programId) || a.problem.localeCompare(b.problem),
  );
}

export function selectPrograms(
  candidates: SelectionCandidate[],
  purchase: PurchaseInputs,
  now: Date,
): SelectionResult {
  const problems = inputProblems(candidates, purchase);
  if (problems.length > 0) return { automatic: false, options: [], excluded: [], inputProblems: problems };
  const excluded: SelectionResult['excluded'] = [];
  const sharing: CreditedProgram[] = [];
  const exclusive: CreditedProgram[] = [];
  const ordered = [...candidates].sort((a, b) => a.programId.localeCompare(b.programId));
  for (const candidate of ordered) {
    const phase = programPhase({
      status: candidate.status,
      startsAt: candidate.startsAt,
      endsAt: candidate.endsAt,
      now,
    });
    let reason: ExclusionReason | null = null;
    if (candidate.snapshotInvalid) reason = 'version_snapshot_invalid';
    else if (phase === 'draft') reason = 'not_published';
    else if (phase === 'scheduled') reason = 'not_started';
    else if (phase === 'expired') reason = 'expired';
    else if (!candidate.participating) reason = 'shop_not_participating';
    else if (!candidate.earningAllowed) reason = 'subscription_inactive';
    if (reason) {
      excluded.push({ programId: candidate.programId, reason });
      continue;
    }
    const own = programEarningInputs(candidate.earning, candidate.programId, purchase);
    // Already validated above; a misrouted field never reaches here.
    const earned = own.ok ? earnedUnits(candidate.earning, own.inputs) : null;
    if (!earned || !earned.ok) {
      excluded.push({ programId: candidate.programId, reason: earned ? earned.reason : 'inputs_invalid' });
      continue;
    }
    const credited = {
      programId: candidate.programId,
      version: candidate.version,
      quantity: earned.quantity,
      inputs: earned.inputs,
    };
    (candidate.sharing === 'sharing' ? sharing : exclusive).push(credited);
  }
  const options: SelectionOption[] = [];
  if (sharing.length > 0) options.push({ kind: 'sharing_set', programs: sharing });
  for (const program of exclusive) options.push({ kind: 'exclusive', programs: [program] });
  return { automatic: options.length === 1, options, excluded, inputProblems: [] };
}

/** Whether a customer's choice is one of the offered options (exactly, by program set). */
export function isOfferedChoice(result: SelectionResult, chosenProgramIds: string[]): SelectionOption | null {
  const wanted = [...chosenProgramIds].sort().join(',');
  return (
    result.options.find(
      (option) =>
        option.programs
          .map((program) => program.programId)
          .sort()
          .join(',') === wanted,
    ) ?? null
  );
}
