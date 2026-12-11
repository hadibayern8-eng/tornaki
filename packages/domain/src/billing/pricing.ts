import {
  CURRENT_CATALOG,
  monthsCharged,
  type PlanCatalog,
  type PlanCode,
  type TermMonths,
} from './catalog.js';
import { mulDivRoundHalfUp, prorate } from './money.js';

/**
 * Pricing rules of the business flow (Retailer account and subscription; Subscription
 * experience). Pure functions: the server uses them to build quotes and invoices, and the
 * landing calculator uses them for its preview. The server always recomputes; a client figure
 * is never trusted.
 */

export interface TermPrices {
  baseMinor: number;
  addonMinor: number;
}

/** Prepaid price of one term: 1, 3 or 10 monthly fees for 1, 3 or 12 months. */
export function termPrices(
  plan: PlanCode,
  term: TermMonths,
  catalog: PlanCatalog = CURRENT_CATALOG,
): TermPrices {
  const entry = catalog.plans[plan];
  const months = monthsCharged(term, catalog);
  return { baseMinor: entry.baseMonthlyMinor * months, addonMinor: entry.addonMonthlyMinor * months };
}

export interface FullTermQuote {
  plan: PlanCode;
  term: TermMonths;
  shops: number;
  baseMinor: number;
  addonCount: number;
  addonEachMinor: number;
  totalMinor: number;
  /** What the same shops cost over the same months at the monthly rate, minus the total. */
  savingsMinor: number;
  currency: string;
}

/**
 * Total for a full term across every subscribed shop: one shop is included, each other shop is
 * an add-on at the plan's rate. BRF with six Basic shops: $35 monthly, $350 annually.
 */
export function fullTermQuote(
  plan: PlanCode,
  term: TermMonths,
  shops: number,
  catalog: PlanCatalog = CURRENT_CATALOG,
): FullTermQuote {
  if (!Number.isInteger(shops) || shops < 1 || shops > 500) throw new RangeError('shops must be 1 to 500');
  const prices = termPrices(plan, term, catalog);
  const addonCount = shops - 1;
  const totalMinor = prices.baseMinor + addonCount * prices.addonMinor;
  const monthly = termPrices(plan, 1, catalog);
  const atMonthlyRate = (monthly.baseMinor + addonCount * monthly.addonMinor) * term;
  return {
    plan,
    term,
    shops,
    baseMinor: prices.baseMinor,
    addonCount,
    addonEachMinor: prices.addonMinor,
    totalMinor,
    savingsMinor: atMonthlyRate - totalMinor,
    currency: catalog.currency,
  };
}

export interface CoveredPeriod {
  start: Date;
  end: Date;
  term: TermMonths;
  plan: PlanCode;
}

export interface ProratedLine {
  start: Date;
  end: Date;
  amountMinor: number;
}

/**
 * Charge for one additional shop from `from` to the shared paid-through date: for every covered
 * period still running, the plan's add-on price for that period's term, prorated to the part
 * that remains. A future stacked extension counts in full. Half a year left of a Basic annual
 * term costs $25 of the $50 annual add-on.
 */
export function addonProration(
  periods: readonly CoveredPeriod[],
  from: Date,
  catalog: PlanCatalog = CURRENT_CATALOG,
): ProratedLine[] {
  return periods
    .filter((period) => period.end.getTime() > from.getTime())
    .map((period) => ({
      start: new Date(Math.max(period.start.getTime(), from.getTime())),
      end: period.end,
      amountMinor: prorate(
        termPrices(period.plan, period.term, catalog).addonMinor,
        period.start,
        period.end,
        from,
      ),
    }))
    .filter((line) => line.amountMinor > 0);
}

export interface PrepaidLine {
  id: string;
  start: Date;
  end: Date;
  amountMinor: number;
}

export interface UnusedCredit {
  sourceLineId: string;
  start: Date;
  end: Date;
  amountMinor: number;
}

/**
 * Unused prepaid value of each base and add-on line at the moment of an upgrade: the line's
 * actual charge times its unused fraction. Lines that have not started (future extensions)
 * are credited in full. With ten twelfths of a $350 annual term left, about $291.67.
 */
export function unusedCredits(lines: readonly PrepaidLine[], at: Date): UnusedCredit[] {
  return lines
    .filter((line) => line.end.getTime() > at.getTime())
    .map((line) => ({
      sourceLineId: line.id,
      start: new Date(Math.max(line.start.getTime(), at.getTime())),
      end: line.end,
      amountMinor: prorate(line.amountMinor, line.start, line.end, at),
    }))
    .filter((credit) => credit.amountMinor > 0);
}

export interface InvoiceTotals {
  subtotalMinor: number;
  unusedCreditMinor: number;
  accountCreditMinor: number;
  taxMinor: number;
  totalMinor: number;
  excessCreditMinor: number;
}

/**
 * Invoice arithmetic. Unused credit offsets the charges; any excess is carried forward as
 * noncash account credit. Available account credit then applies once, up to what is still
 * due. Tax is computed on the remaining net amount at the billing country's rate (zero while
 * the Lebanese rate is unconfirmed by local tax advice).
 */
export function invoiceTotals(input: {
  chargesMinor: number;
  unusedCreditMinor?: number;
  accountCreditAvailableMinor?: number;
  taxRateBps?: number;
}): InvoiceTotals {
  const unused = input.unusedCreditMinor ?? 0;
  const net = Math.max(input.chargesMinor - unused, 0);
  const excess = Math.max(unused - input.chargesMinor, 0);
  const accountCredit = Math.min(Math.max(input.accountCreditAvailableMinor ?? 0, 0), net);
  const taxable = net - accountCredit;
  const tax = mulDivRoundHalfUp(taxable, BigInt(input.taxRateBps ?? 0), 10_000n);
  return {
    subtotalMinor: input.chargesMinor,
    unusedCreditMinor: unused,
    accountCreditMinor: accountCredit,
    taxMinor: tax,
    totalMinor: taxable + tax,
    excessCreditMinor: excess,
  };
}

/** Plan ranks decide upgrade versus downgrade. */
export function isUpgrade(from: PlanCode, to: PlanCode, catalog: PlanCatalog = CURRENT_CATALOG): boolean {
  return catalog.plans[to].rank > catalog.plans[from].rank;
}

export function isDowngrade(from: PlanCode, to: PlanCode, catalog: PlanCatalog = CURRENT_CATALOG): boolean {
  return catalog.plans[to].rank < catalog.plans[from].rank;
}
