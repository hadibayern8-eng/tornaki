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
 * What the cashier must enter for a program, for the tile and the phase 04 purchase form. The
 * server validates the same fields (`earnedUnits`).
 */
export type EarningInputSpec =
  | { kind: 'item_quantity'; fields: ['itemCount']; qualifyingItem: string | null }
  | {
      kind: 'transaction_spend';
      fields: ['transactionSpendMinor', 'currency'];
      currency: SpendCurrency;
      minSpendMinor: number;
    }
  | {
      kind: 'eligible_spend';
      fields: ['spendMinor', 'currency'];
      currency: SpendCurrency;
      unitMinor: number;
    };

export function earningInputFor(rule: EarningRule): EarningInputSpec {
  switch (rule.mechanic) {
    case 'stamps':
      return { kind: 'item_quantity', fields: ['itemCount'], qualifyingItem: rule.qualifyingItem ?? null };
    case 'visits':
      return {
        kind: 'transaction_spend',
        fields: ['transactionSpendMinor', 'currency'],
        currency: rule.currency,
        minSpendMinor: rule.minSpendMinor,
      };
    case 'points':
      return {
        kind: 'eligible_spend',
        fields: ['spendMinor', 'currency'],
        currency: rule.currency,
        unitMinor: rule.unitMinor,
      };
  }
}
