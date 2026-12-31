import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import { localDateText, safeInteger, type Database } from '@tornaki/db';
import {
  creditField,
  earningRuleOf,
  fieldValue,
  type ChangeLine,
  type EarningInputs,
  type EarningRule,
  type OriginalTerms,
  type ProgramTerms,
  type PurchaseChange,
  type PurchaseInputs,
  type PurchaseRecord,
  type PurchaseState,
  type RecordKind,
  type RecordProgram,
  type SpendCurrency,
} from '@tornaki/domain';
import type { ClaimReceipt } from '../checkout/claims.service.js';
import { ApiError } from '../errors.js';

export type { RecordKind };

/**
 * One purchase of the customer's own history (owner decision 82, D05 to D07): the facts recorded when it was
 * made, counted and changed, read together at one moment. It only reads, and it is apart from checkout, returns
 * and the ledger, whose records it shows. Everything historical comes from what was kept at the time: the
 * claim's receipt, the credit's own published version and the ledger's own operations; what was not kept is
 * null, never today's value under an old date.
 *
 * Never returned: staff, tills, POS refund references, notes, operation keys, QR tokens, receipt photographs.
 */
type Reader = Transaction<Database>;

/** How a sale stands for its customer: approved waits for the payment, voided never counted. */
export const purchaseState = (saleStatus: string | null): PurchaseState =>
  saleStatus === 'approved' ? 'waiting' : saleStatus === 'voided' ? 'cancelled' : 'complete';

/** How many participating shops the terms name; the count says how many there were. */
const NAMED_SHOPS = 20;

/** Another customer's purchase, one that was never claimed or approved, and none at all look the same. */
const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'purchase_not_found', 'No such purchase');

type Facts = Omit<PurchaseRecord, 'programs' | 'changes'>;

/** Only an amount entered for the whole purchase; never added up from what counted for a program. */
function amountOf(inputs: unknown): Facts['amount'] {
  const { transactionSpendMinor: minor, currency } = (inputs ?? {}) as PurchaseInputs;
  return minor === undefined || !currency ? null : { minor, currency: currency as SpendCurrency };
}

async function readSale(db: Reader, customerId: string, id: string): Promise<Facts> {
  const row = await db
    .selectFrom('claims as c')
    .innerJoin('sales as s', 's.id', 'c.sale_id')
    .innerJoin('shops as sh', 'sh.id', 's.shop_id')
    .select([
      'c.receipt',
      'c.created_at',
      's.status',
      's.reference',
      's.receipt_reference',
      's.business_date',
      's.purchased_at',
      's.settled_at',
      's.voided_at',
      's.inputs',
      'sh.name as shop',
      'sh.time_zone',
    ])
    .where('c.sale_id', '=', id)
    .where('c.customer_id', '=', customerId)
    .executeTakeFirst();
  if (!row) throw notFound();
  const receipt = row.receipt as Partial<ClaimReceipt>;
  return {
    kind: 'sale',
    id,
    state: purchaseState(row.status),
    shopName: receipt.shop?.name ?? null,
    currentShopName: row.shop,
    timeZone: row.time_zone,
    reference: row.reference,
    receiptReference: row.receipt_reference,
    businessDate: localDateText(row.business_date),
    purchasedAt: row.purchased_at.toISOString(),
    claimedAt: row.created_at.toISOString(),
    settledAt: row.settled_at?.toISOString() ?? null,
    cancelledAt: row.voided_at?.toISOString() ?? null,
    approvedAt: null,
    amount: amountOf(row.inputs),
    offer: (receipt.offer as Facts['offer'] | undefined) ?? null,
  };
}

async function readOutage(db: Reader, customerId: string, id: string): Promise<Facts> {
  const row = await db
    .selectFrom('outage_claims as o')
    .innerJoin('shops as sh', 'sh.id', 'o.shop_id')
    .select([
      'o.receipt_reference',
      'o.business_date',
      'o.purchased_at',
      'o.submitted_at',
      'o.decided_at',
      'o.inputs',
      'sh.name as shop',
      'sh.time_zone',
    ])
    .where('o.id', '=', id)
    .where('o.customer_id', '=', customerId)
    .where('o.status', '=', 'approved')
    .executeTakeFirst();
  if (!row?.decided_at) throw notFound();
  return {
    kind: 'outage_claim',
    id,
    state: 'complete',
    // The shop's name was not kept with an outage claim.
    shopName: null,
    currentShopName: row.shop,
    timeZone: row.time_zone,
    reference: null,
    receiptReference: row.receipt_reference,
    businessDate: localDateText(row.business_date),
    purchasedAt: row.purchased_at.toISOString(),
    claimedAt: row.submitted_at.toISOString(),
    settledAt: null,
    cancelledAt: null,
    approvedAt: row.decided_at.toISOString(),
    amount: amountOf(row.inputs),
    offer: null,
  };
}

interface ProgramRow {
  program_id: string;
  current_name: string;
  program_version: number;
  status: RecordProgram['status'];
  quantity: string;
  inputs: EarningInputs | null;
  balance_after: string | null;
  completed_now: boolean | null;
  reward_id: string | null;
  credited_quantity: string | null;
  terms: Partial<ProgramTerms> | null;
  starts_at: Date;
  ends_at: Date;
  shops: string[];
  shop_count: number;
}

/** The terms of the version the purchase counted under, or null when the snapshot is not whole. */
function termsOf(row: ProgramRow, rule: EarningRule | null): OriginalTerms | null {
  const { reward, sharing, returnPolicy, schedule } = row.terms ?? {};
  if (!rule || !reward || !sharing || !returnPolicy || !schedule) return null;
  return {
    earning: rule,
    rewardTerms: {
      kind: reward.kind,
      description: reward.description,
      percent: 'percent' in reward ? reward.percent : null,
      amountMinor: 'amountMinor' in reward ? reward.amountMinor : null,
      currency: 'currency' in reward ? reward.currency : null,
    },
    sharing,
    returnPolicy,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    timeZone: schedule.timeZone,
    shops: row.shops,
    shopCount: row.shop_count,
  };
}

/** What the purchase counted for in each program, and the published version it counted under. */
async function readPrograms(db: Reader, kind: RecordKind, id: string) {
  const credits =
    kind === 'sale'
      ? sql`SELECT c.program_id, c.program_version, c.status, c.quantity, c.inputs, c.ledger_entry_id AS entry_id,
                   c.reward_id, pc.credited_quantity
              FROM sale_credits c
              LEFT JOIN purchase_credits pc ON pc.sale_id = c.sale_id AND pc.program_id = c.program_id
             WHERE c.sale_id = ${id}`
      : sql`SELECT e.program_id, e.program_version, 'credited' AS status, e.quantity, e.earning_inputs AS inputs,
                   e.id AS entry_id, NULL::uuid AS reward_id, pc.credited_quantity
              FROM ledger_entries e
              LEFT JOIN purchase_credits pc ON pc.outage_claim_id = ${id} AND pc.program_id = e.program_id
             WHERE e.source_kind = 'outage_claim' AND e.source_ref = ${id} AND e.entry_kind = 'earn'`;
  const { rows } = await sql<ProgramRow>`
    SELECT x.program_id, p.name AS current_name, x.program_version, x.status, x.quantity::text AS quantity, x.inputs,
           o.balance_after::text AS balance_after, o.completed_now, coalesce(x.reward_id, o.reward_id) AS reward_id,
           x.credited_quantity::text AS credited_quantity, v.terms, p.starts_at, v.ends_at,
           ARRAY(SELECT s.name FROM shops s WHERE s.id = ANY (v.shop_ids) ORDER BY s.name, s.id LIMIT ${NAMED_SHOPS}) AS shops,
           cardinality(v.shop_ids) AS shop_count
      FROM (${credits}) x
      JOIN programs p ON p.id = x.program_id
      JOIN program_versions v ON v.program_id = x.program_id AND v.version = x.program_version
      LEFT JOIN ledger_operations o ON o.entry_id = x.entry_id
     ORDER BY p.created_at DESC, p.id DESC`.execute(db);
  const rules = new Map<string, EarningRule | null>();
  const programs = rows.map((row): RecordProgram => {
    const rule = earningRuleOf(row.terms?.earning);
    rules.set(row.program_id, rule);
    const quantity = safeInteger(row.quantity);
    const after = row.balance_after === null ? null : safeInteger(row.balance_after);
    return {
      programId: row.program_id,
      name: row.terms?.name ?? row.current_name,
      currentName: row.current_name,
      version: row.program_version,
      status: row.status,
      counted: rule && row.inputs ? fieldValue(row.inputs, rule) : null,
      quantity,
      balanceBefore: after === null ? null : after - quantity,
      balanceAfter: after,
      completedNow: row.completed_now ?? false,
      rewardId: row.reward_id,
      countsNow: row.credited_quantity === null ? null : safeInteger(row.credited_quantity),
      terms: termsOf(row, rule),
    };
  });
  return { programs, rules };
}

/** The returns and corrections of the purchase, oldest first, each with what it moved in every program. */
async function readChanges(db: Reader, kind: RecordKind, id: string, rules: Map<string, EarningRule | null>) {
  const changes = await db
    .selectFrom('purchase_changes')
    .select(['id', 'kind', 'full_return', 'corrects_change_id', 'reason', 'recorded_at'])
    .where(kind === 'sale' ? 'sale_id' : 'outage_claim_id', '=', id)
    .orderBy('recorded_at')
    // A corrected return follows its return when both were recorded in one instant.
    .orderBy(sql`corrects_change_id IS NOT NULL`)
    .orderBy('id')
    .execute();
  if (changes.length === 0) return [];
  const { rows } = await sql<{
    change_id: string;
    program_id: string;
    inputs_delta: EarningInputs;
    quantity_before: string;
    quantity_after: string;
    balance_after: string | null;
    outcome: ChangeLine['outcome'];
    reward_effect: ChangeLine['rewardEffect'];
    reward_id: string | null;
    review_status: 'open' | 'resolved' | null;
    review_outcome: string | null;
    review_reason: string | null;
    resolved_at: Date | null;
  }>`
    SELECT l.change_id, l.program_id, l.inputs_delta, l.quantity_before::text AS quantity_before,
           l.quantity_after::text AS quantity_after, o.balance_after::text AS balance_after, l.outcome, l.reward_effect,
           r.id AS reward_id, k.status AS review_status, k.outcome AS review_outcome,
           k.resolution_reason AS review_reason, k.resolved_at
      FROM purchase_change_lines l
      JOIN purchase_changes c ON c.id = l.change_id
      LEFT JOIN ledger_operations o ON o.entry_id = l.ledger_entry_id
      LEFT JOIN program_rewards r ON r.program_id = l.program_id AND r.customer_id = c.customer_id
                                 AND l.reward_effect <> 'none'
      LEFT JOIN reward_cases k ON k.change_id = l.change_id AND k.reward_id = r.id
     WHERE l.change_id = ANY (${changes.map((change) => change.id)}::uuid[])
     ORDER BY l.program_id`.execute(db);
  const lines = new Map<string, ChangeLine[]>();
  for (const row of rows) {
    const rule = rules.get(row.program_id);
    const delta = rule ? row.inputs_delta[creditField(rule)] : undefined;
    const quantityBefore = safeInteger(row.quantity_before);
    const quantityAfter = safeInteger(row.quantity_after);
    const balanceAfter = row.balance_after === null ? null : safeInteger(row.balance_after);
    const line: ChangeLine = {
      programId: row.program_id,
      delta: delta === undefined ? null : safeInteger(delta),
      quantityBefore,
      quantityAfter,
      balanceBefore: balanceAfter === null ? null : balanceAfter - (quantityAfter - quantityBefore),
      balanceAfter,
      outcome: row.outcome,
      rewardEffect: row.reward_effect,
      rewardId: row.reward_id,
      review:
        row.review_status === null
          ? null
          : {
              status: row.review_status,
              outcome: row.review_outcome,
              reason: row.review_reason,
              resolvedAt: row.resolved_at?.toISOString() ?? null,
            },
    };
    lines.set(row.change_id, [...(lines.get(row.change_id) ?? []), line]);
  }
  // As in the list (`WalletService.history`): in part only when some of the purchase still counts.
  const fullReturn = (change: (typeof changes)[number]) => {
    if (change.kind !== 'return') return null;
    if (change.full_return) return true;
    const counts = lines
      .get(change.id)
      ?.some(({ outcome, quantityAfter }) => outcome !== 'program_ended' && quantityAfter > 0);
    return counts ? false : null;
  };
  return changes.map((change): PurchaseChange => ({
    id: change.id,
    kind: change.kind,
    fullReturn: fullReturn(change),
    corrects: change.corrects_change_id,
    reason: change.reason,
    recordedAt: change.recorded_at.toISOString(),
    lines: lines.get(change.id) ?? [],
  }));
}

export async function purchaseRecord(
  db: Kysely<Database>,
  customerId: string,
  kind: RecordKind,
  id: string,
  now: Date,
) {
  return db
    .transaction()
    .setIsolationLevel('repeatable read')
    .setAccessMode('read only')
    .execute(async (trx) => {
      const purchase = await (kind === 'sale' ? readSale : readOutage)(trx, customerId, id);
      const { programs, rules } = await readPrograms(trx, kind, id);
      const changes = await readChanges(trx, kind, id, rules);
      return { purchase, programs, changes, serverTime: now.toISOString() };
    });
}
