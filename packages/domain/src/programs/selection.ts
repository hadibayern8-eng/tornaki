import {
  earnedUnits,
  programPhase,
  type EarningInputs,
  type EarningRule,
  type SharingMode,
} from './terms.js';

/**
 * Which programs one purchase may credit (business flow: Creating a loyalty program; checkout
 * rule 3). Pure: the caller loads the shop's candidate programs and their coverage facts.
 *
 * - Only published programs that are active now, include this shop, have active plan benefits
 *   and earn something from the entered inputs are eligible.
 * - If every eligible program shares, all of them are credited automatically.
 * - If any is exclusive, the customer chooses: one option holding every sharing program (when
 *   there is one), plus one option per exclusive program. An exclusive choice credits only
 *   that program.
 *
 * Each credited program keeps its own rule version, inputs and quantity: progress is never
 * combined across programs.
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
}

export type ExclusionReason =
  | 'not_published'
  | 'not_started'
  | 'expired'
  | 'shop_not_participating'
  | 'subscription_inactive'
  | 'missing_item_count'
  | 'missing_spend'
  | 'currency_mismatch'
  | 'inputs_invalid'
  | 'nothing_earned';

export interface CreditedProgram {
  programId: string;
  version: number;
  quantity: number;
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
}

export function selectPrograms(
  candidates: SelectionCandidate[],
  inputs: EarningInputs,
  now: Date,
): SelectionResult {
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
    if (phase === 'draft') reason = 'not_published';
    else if (phase === 'scheduled') reason = 'not_started';
    else if (phase === 'expired') reason = 'expired';
    else if (!candidate.participating) reason = 'shop_not_participating';
    else if (!candidate.earningAllowed) reason = 'subscription_inactive';
    if (reason) {
      excluded.push({ programId: candidate.programId, reason });
      continue;
    }
    const earned = earnedUnits(candidate.earning, inputs);
    if (!earned.ok) {
      excluded.push({ programId: candidate.programId, reason: earned.reason });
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
  return { automatic: options.length === 1, options, excluded };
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
