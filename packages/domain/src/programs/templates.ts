import type { PlanCode } from '../billing/catalog.js';
import type { EarningRule, ProgramMechanic, SpendCurrency } from './terms.js';

/**
 * The Basic program templates (business flow: Expanded feature recommendations, Program template
 * catalog). Growth and Platinum inherit them. Each template is one earning mechanic of the shared
 * program and ledger infrastructure; the template ID is the stable name the builder, the API and
 * the cashier tiles use, and the mechanic is how it is stored.
 *
 * Advanced templates (category discovery, quiet-hours points, return-visit challenge, reward
 * choice, completion wheel, branch passport, referral, first-purchase offer) are later scope and
 * are deliberately absent.
 */
export const PROGRAM_TEMPLATES = [
  {
    id: 'item_stamp_card',
    mechanic: 'stamps',
    tier: 'basic',
    input: 'item_quantity',
  },
  {
    id: 'visit_card',
    mechanic: 'visits',
    tier: 'basic',
    input: 'transaction_spend',
  },
  {
    id: 'spend_target',
    mechanic: 'points',
    tier: 'basic',
    input: 'eligible_spend',
  },
] as const satisfies readonly {
  id: string;
  mechanic: ProgramMechanic;
  tier: PlanCode;
  input: string;
}[];

export type ProgramTemplate = (typeof PROGRAM_TEMPLATES)[number];
export type ProgramTemplateId = ProgramTemplate['id'];
export type EarningInputKind = ProgramTemplate['input'];

const TIER_ORDER: Readonly<Record<PlanCode, number>> = { basic: 0, growth: 1, platinum: 2 };

/** Templates a plan may publish: its own tier and every lower one. */
export function templatesForPlan(plan: PlanCode): ProgramTemplate[] {
  return PROGRAM_TEMPLATES.filter((template) => TIER_ORDER[template.tier] <= TIER_ORDER[plan]);
}

export function templateOf(mechanic: ProgramMechanic): ProgramTemplateId {
  const template = PROGRAM_TEMPLATES.find((entry) => entry.mechanic === mechanic);
  if (!template) throw new RangeError(`No template for mechanic ${mechanic}`);
  return template.id;
}

export function templateById(id: string): ProgramTemplate | null {
  return PROGRAM_TEMPLATES.find((entry) => entry.id === id) ?? null;
}

/**
 * What the cashier must enter for a program, for the tile and the phase 04 purchase form, in the
 * selection request's own field names (`PurchaseInputs`, selection.ts). The server validates the
 * same fields (`programEarningInputs`, `earnedUnits`).
 *
 * - `scope: 'transaction'`: the value is a fact of the whole transaction, entered once
 *   (`transactionSpendMinor`, `currency`).
 * - `scope: 'program'`: the value belongs to this program only and goes in its `programs[]` entry
 *   (`itemCount`, `eligibleSpendMinor`); `currency` stays transaction-wide.
 * - `reuseKey`: programs at the shop with the same non-null key take the same value, so a value
 *   already entered can be offered again instead of asking twice. Visit cards share the
 *   transaction total. Stamp cards share only an identical published qualifying-item definition
 *   (never a similar one); a stamp card without one, and every spend target (whose eligible-spend
 *   scope is not published as a comparable condition), has no key and is always asked separately.
 *   The key is a hint for the form: the request still states each program's value explicitly.
 */
export type EarningInputSpec =
  | {
      kind: 'item_quantity';
      scope: 'program';
      fields: ['itemCount'];
      qualifyingItem: string | null;
      reuseKey: string | null;
    }
  | {
      kind: 'transaction_spend';
      scope: 'transaction';
      fields: ['transactionSpendMinor', 'currency'];
      currency: SpendCurrency;
      minSpendMinor: number;
      /** Owner decision 16 (R13): spend equal to the minimum qualifies. */
      minimumInclusive: true;
      reuseKey: string;
    }
  | {
      kind: 'eligible_spend';
      scope: 'program';
      fields: ['eligibleSpendMinor', 'currency'];
      currency: SpendCurrency;
      unitMinor: number;
      reuseKey: null;
    };

/** The published qualifying-item definition, compared exactly (Unicode-normalized, spacing only). */
function itemKey(item: string | undefined): string | null {
  const text = item?.normalize('NFC').trim().replace(/\s+/g, ' ');
  return text ? `item:${text}` : null;
}

export function earningInputFor(rule: EarningRule): EarningInputSpec {
  switch (rule.mechanic) {
    case 'stamps':
      return {
        kind: 'item_quantity',
        scope: 'program',
        fields: ['itemCount'],
        qualifyingItem: rule.qualifyingItem ?? null,
        reuseKey: itemKey(rule.qualifyingItem),
      };
    case 'visits':
      return {
        kind: 'transaction_spend',
        scope: 'transaction',
        fields: ['transactionSpendMinor', 'currency'],
        currency: rule.currency,
        minSpendMinor: rule.minSpendMinor,
        minimumInclusive: true,
        reuseKey: `transaction_spend:${rule.currency}`,
      };
    case 'points':
      return {
        kind: 'eligible_spend',
        scope: 'program',
        fields: ['eligibleSpendMinor', 'currency'],
        currency: rule.currency,
        unitMinor: rule.unitMinor,
        reuseKey: null,
      };
  }
}
