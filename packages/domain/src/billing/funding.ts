/**
 * Invoice-line funding (business-flow revision R7; docs/product/billing.md, "Invoice-line
 * funding"). Pure and deterministic: the same stored invoice always yields the same rows.
 *
 * Every unit of value that paid an invoice is assigned to a charge line and traced to a *root*:
 * a cash payment (attempt) or an account credit. Unused-value credit carries the roots of the line
 * it came from (via_line_id records the path), first to the new line of the same shop, as the
 * business flow keeps credit "allocated to its source invoice and shop".
 */

export type RootKind = 'cash' | 'account_credit';

export interface RootRow {
  lineId: string;
  rootKind: RootKind;
  attemptId: string | null;
  creditId: string | null;
  viaLineId: string | null;
  amountMinor: number;
}

export interface ChargeLine {
  id: string;
  kind: 'base' | 'addon';
  slotId: string | null;
  amountMinor: number;
}

export interface UnusedCreditLine {
  id: string;
  slotId: string | null;
  sourceLineId: string;
  amountMinor: number;
}

export interface FundingInput {
  charges: readonly ChargeLine[];
  unusedCredits: readonly UnusedCreditLine[];
  /** Root rows of each source line an unused credit came from. */
  sourceRoots: ReadonlyMap<string, readonly RootRow[]>;
  accountCredits: readonly { creditId: string; amountMinor: number }[];
  cash: { attemptId: string; amountMinor: number } | null;
}

/**
 * Split `total` across weights exactly: floor of each exact share, then the remainder one unit at
 * a time to the largest fractional parts (ties to the earlier index).
 */
export function splitExactly(total: number, weights: readonly number[]): number[] {
  if (!Number.isSafeInteger(total) || total < 0) throw new RangeError('total must be a non-negative integer');
  const sum = weights.reduce((acc, weight) => acc + BigInt(weight), 0n);
  if (weights.length === 0) return [];
  if (sum === 0n) {
    const out = weights.map(() => 0);
    out[0] = total;
    return out;
  }
  const exact = weights.map((weight) => BigInt(total) * BigInt(weight));
  const base = exact.map((value) => value / sum);
  const remainders = exact.map((value, index) => ({ index, rest: value % sum }));
  let left = BigInt(total) - base.reduce((acc, value) => acc + value, 0n);
  remainders.sort((a, b) => (a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1));
  const out = base.map((value) => Number(value));
  for (const { index } of remainders) {
    if (left <= 0n) break;
    out[index] = (out[index] ?? 0) + 1;
    left -= 1n;
  }
  return out;
}

const rootKey = (row: Pick<RootRow, 'rootKind' | 'attemptId' | 'creditId'>) =>
  row.rootKind === 'cash' ? `cash:${row.attemptId}` : `credit:${row.creditId}`;

function mergeRows(rows: RootRow[]): RootRow[] {
  const map = new Map<string, RootRow>();
  for (const row of rows) {
    if (row.amountMinor === 0) continue;
    const key = `${row.lineId}|${rootKey(row)}|${row.viaLineId ?? ''}`;
    const existing = map.get(key);
    if (existing) existing.amountMinor += row.amountMinor;
    else map.set(key, { ...row });
  }
  return [...map.values()].sort((a, b) =>
    a.lineId === b.lineId
      ? `${rootKey(a)}|${a.viaLineId}`.localeCompare(`${rootKey(b)}|${b.viaLineId}`)
      : a.lineId.localeCompare(b.lineId),
  );
}

export function allocateFunding(input: FundingInput): RootRow[] {
  const charges = [...input.charges].sort((a, b) => a.id.localeCompare(b.id));
  const balance = new Map(charges.map((line) => [line.id, line.amountMinor]));
  const rows: RootRow[] = [];

  const spreadByBalance = (amount: number): { lineId: string; amountMinor: number }[] => {
    const open = charges.filter((line) => (balance.get(line.id) ?? 0) > 0);
    const capped = Math.min(
      amount,
      open.reduce((sum, line) => sum + (balance.get(line.id) ?? 0), 0),
    );
    const parts = splitExactly(
      capped,
      open.map((line) => balance.get(line.id) ?? 0),
    );
    return open.map((line, index) => ({ lineId: line.id, amountMinor: parts[index] ?? 0 }));
  };
  const take = (lineId: string, amount: number) => balance.set(lineId, (balance.get(lineId) ?? 0) - amount);

  // 1. Unused-value credit: same shop first (base credit to the base line), then by balance.
  const traced = (credit: UnusedCreditLine, lineId: string, amount: number) => {
    const roots = input.sourceRoots.get(credit.sourceLineId) ?? [];
    if (roots.length === 0) throw new Error(`No funding recorded for source line ${credit.sourceLineId}`);
    const parts = splitExactly(
      amount,
      roots.map((root) => root.amountMinor),
    );
    roots.forEach((root, index) =>
      rows.push({
        lineId,
        rootKind: root.rootKind,
        attemptId: root.attemptId,
        creditId: root.creditId,
        viaLineId: credit.sourceLineId,
        amountMinor: parts[index] ?? 0,
      }),
    );
  };
  const credits = [...input.unusedCredits].sort((a, b) => a.id.localeCompare(b.id));
  const overflow: { credit: UnusedCreditLine; amount: number }[] = [];
  for (const credit of credits) {
    const target = charges.find((line) =>
      credit.slotId === null ? line.kind === 'base' : line.kind === 'addon' && line.slotId === credit.slotId,
    );
    const first = target ? Math.min(credit.amountMinor, balance.get(target.id) ?? 0) : 0;
    if (target && first > 0) {
      traced(credit, target.id, first);
      take(target.id, first);
    }
    if (credit.amountMinor - first > 0) overflow.push({ credit, amount: credit.amountMinor - first });
  }
  for (const { credit, amount } of overflow) {
    for (const part of spreadByBalance(amount)) {
      if (part.amountMinor === 0) continue;
      traced(credit, part.lineId, part.amountMinor);
      take(part.lineId, part.amountMinor);
    }
    // Any rest beyond the charges is excess credit, carried forward as account credit, not funding.
  }

  // 2. Account credit applications, in proportion to the remaining balances.
  for (const application of [...input.accountCredits].sort((a, b) => a.creditId.localeCompare(b.creditId))) {
    for (const part of spreadByBalance(application.amountMinor)) {
      if (part.amountMinor === 0) continue;
      rows.push({
        lineId: part.lineId,
        rootKind: 'account_credit',
        attemptId: null,
        creditId: application.creditId,
        viaLineId: null,
        amountMinor: part.amountMinor,
      });
      take(part.lineId, part.amountMinor);
    }
  }

  // 3. Cash: the remaining balances plus tax, in proportion to those balances.
  if (input.cash && input.cash.amountMinor > 0) {
    const weights = charges.map((line) => balance.get(line.id) ?? 0);
    const parts = splitExactly(
      input.cash.amountMinor,
      weights.some((weight) => weight > 0) ? weights : charges.map((line) => line.amountMinor),
    );
    charges.forEach((line, index) => {
      const amount = parts[index] ?? 0;
      if (amount > 0)
        rows.push({
          lineId: line.id,
          rootKind: 'cash',
          attemptId: input.cash?.attemptId ?? null,
          creditId: null,
          viaLineId: null,
          amountMinor: amount,
        });
    });
  }
  return mergeRows(rows);
}

export interface RootAmount {
  rootKind: RootKind;
  attemptId: string | null;
  creditId: string | null;
  amountMinor: number;
}

/**
 * What a finally rejected shop gets back, per root: the root rows of its charge lines, minus every
 * row whose value left through one of its lines (via_line_id), minus earlier refunds of that shop.
 * Never negative.
 */
export function rejectedShopRefund(input: {
  slotLineRows: readonly RootRow[];
  rowsViaSlotLines: readonly RootRow[];
  priorRefunds: readonly RootAmount[];
}): RootAmount[] {
  const totals = new Map<string, RootAmount>();
  const add = (row: Pick<RootRow, 'rootKind' | 'attemptId' | 'creditId'>, amount: number) => {
    const key = rootKey(row);
    const current = totals.get(key) ?? {
      rootKind: row.rootKind,
      attemptId: row.attemptId,
      creditId: row.creditId,
      amountMinor: 0,
    };
    current.amountMinor += amount;
    totals.set(key, current);
  };
  for (const row of input.slotLineRows) add(row, row.amountMinor);
  for (const row of input.rowsViaSlotLines) add(row, -row.amountMinor);
  for (const refund of input.priorRefunds) add(refund, -refund.amountMinor);
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, value]) => ({ ...value, amountMinor: Math.max(value.amountMinor, 0) }))
    .filter((value) => value.amountMinor > 0);
}
