/**
 * Versioned plan catalog. Version 1 holds the provisional pilot prices of the business flow
 * (Research and proposed launch pricing; Recommended launch decisions: "Which plans and
 * prices?"). They are provisional: every surface labels them so, and none is a final price.
 * db/migrations/0004_retail_billing.sql inserts the same rows; an integration test checks that
 * the database and this constant agree.
 */

export const PLAN_CODES = ['basic', 'growth', 'platinum'] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const TERM_MONTHS = [1, 3, 12] as const;
export type TermMonths = (typeof TERM_MONTHS)[number];

export interface CatalogPlan {
  code: PlanCode;
  rank: number;
  baseMonthlyMinor: number;
  addonMonthlyMinor: number;
}

export interface PlanCatalog {
  version: number;
  status: 'provisional' | 'approved';
  currency: string;
  /** Months charged for a 12-month term: an annual term costs ten monthly fees. */
  annualMonthsCharged: number;
  plans: Readonly<Record<PlanCode, CatalogPlan>>;
}

export const PLAN_CATALOG_V1: PlanCatalog = {
  version: 1,
  status: 'provisional',
  currency: 'USD',
  annualMonthsCharged: 10,
  plans: {
    basic: { code: 'basic', rank: 1, baseMonthlyMinor: 1000, addonMonthlyMinor: 500 },
    growth: { code: 'growth', rank: 2, baseMonthlyMinor: 2000, addonMonthlyMinor: 800 },
    platinum: { code: 'platinum', rank: 3, baseMonthlyMinor: 3000, addonMonthlyMinor: 1200 },
  },
};

export const CURRENT_CATALOG = PLAN_CATALOG_V1;

export function isPlanCode(value: unknown): value is PlanCode {
  return typeof value === 'string' && (PLAN_CODES as readonly string[]).includes(value);
}

export function isTermMonths(value: unknown): value is TermMonths {
  return value === 1 || value === 3 || value === 12;
}

/** Months charged for a term: 1 → 1, 3 → 3, 12 → 10 (business flow). */
export function monthsCharged(term: TermMonths, catalog: PlanCatalog = CURRENT_CATALOG): number {
  return term === 12 ? catalog.annualMonthsCharged : term;
}
