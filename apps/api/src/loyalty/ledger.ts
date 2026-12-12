import { sql, type Transaction, type Kysely } from 'kysely';
import { insertAuditEvent, type Database } from '@tornaki/db';
import { loadEffectiveEntitlement } from '@tornaki/billing';
import { earnedUnits, programPhase, type EarningInputs } from '@tornaki/domain';
import { termsOf } from './program-rows.js';

/**
 * The loyalty ledger foundation (business flow: "Maintain a ledger of earning, redemption,
 * reversal and correction entries ... derive progress from the ledger"; data and API: ledger
 * aggregate). Phase 03 provides the transactional core only. There is deliberately no public
 * endpoint: purchases (QR claims) arrive in phase 04, returns and collection in phase 05. Tests
 * and later phases call these functions inside their own transaction.
 *
 * Invariants:
 * - Entries are immutable signed integer deltas (database trigger); mistakes are corrected with
 *   linked reversals or adjustments.
 * - One earning entry per originating transaction and program (unique index).
 * - Progress is updated in the entry's transaction; its balance always equals the sum of the
 *   customer's entries in the program (`reconcileProgress` checks it).
 * - Completion happens once per customer and program (`completed_at` set once; one reward row).
 */
type Trx = Transaction<Database>;

export class LedgerRefusal extends Error {
  constructor(
    readonly code:
      | 'program_not_found'
      | 'program_not_published'
      | 'program_not_active'
      | 'shop_not_participating'
      | 'customer_unknown'
      | 'earning_not_allowed'
      | 'source_already_credited'
      | 'occurred_in_future'
      | 'entry_not_found'
      | 'entry_not_reversible'
      | 'reversal_exceeds_entry'
      | 'balance_negative'
      | EarningRefusal,
    message: string,
  ) {
    super(message);
    this.name = 'LedgerRefusal';
  }
}

type EarningRefusal =
  'missing_item_count' | 'missing_spend' | 'currency_mismatch' | 'inputs_invalid' | 'nothing_earned';

export interface EarnInput {
  programId: string;
  customerId: string;
  shopId: string;
  /** The originating transaction: a sale (phase 04) or a synthetic fixture. */
  sourceKind: 'sale' | 'synthetic';
  sourceRef: string;
  inputs: EarningInputs;
  /** The original purchase time: rules, coverage and expiry are judged at this time. */
  occurredAt: Date;
  actorUserId: string | null;
}

export interface LedgerResult {
  entryId: string;
  quantity: number;
  balance: number;
  /** This entry completed the program for the customer (the first time only). */
  completedNow: boolean;
  rewardId: string | null;
  /** The same originating transaction was already recorded; nothing changed. */
  duplicate: boolean;
}

async function lockProgram(trx: Trx, programId: string) {
  const program = await trx
    .selectFrom('programs')
    .selectAll()
    .where('id', '=', programId)
    .forShare()
    .executeTakeFirst();
  if (!program) throw new LedgerRefusal('program_not_found', 'No such program');
  return program;
}

async function currentResult(
  trx: Trx,
  entryId: string,
  programId: string,
  customerId: string,
  quantity: number,
): Promise<LedgerResult> {
  const progress = await trx
    .selectFrom('program_progress')
    .select(['balance'])
    .where('program_id', '=', programId)
    .where('customer_id', '=', customerId)
    .executeTakeFirst();
  const reward = await trx
    .selectFrom('program_rewards')
    .select(['id', 'earned_entry_id'])
    .where('program_id', '=', programId)
    .where('customer_id', '=', customerId)
    .executeTakeFirst();
  return {
    entryId,
    quantity,
    balance: progress?.balance ?? 0,
    completedNow: reward?.earned_entry_id === entryId,
    rewardId: reward?.id ?? null,
    duplicate: true,
  };
}

/**
 * Apply one entry's delta to the customer's progress, in the entry's transaction. The upsert
 * serializes concurrent entries on the progress row; completion is claimed with a conditional
 * update so exactly one entry completes the program, and the reward row is unique.
 */
async function applyToProgress(
  trx: Trx,
  now: Date,
  entry: {
    id: string;
    retailerId: string;
    programId: string;
    programVersion: number;
    customerId: string;
    quantity: number;
  },
  threshold: number,
): Promise<{ balance: number; completedNow: boolean; rewardId: string | null }> {
  let progress: { balance: number } | undefined;
  try {
    // PostgreSQL checks CHECK constraints on the proposed insert row before resolving a conflict,
    // so a negative delta (a reversal or a negative adjustment) must update the existing row.
    progress =
      entry.quantity < 0
        ? await trx
            .updateTable('program_progress')
            .set({
              balance: sql`balance + ${entry.quantity}`,
              entry_count: sql`entry_count + 1`,
              last_entry_id: entry.id,
              updated_at: now,
            })
            .where('program_id', '=', entry.programId)
            .where('customer_id', '=', entry.customerId)
            .returning(['balance'])
            .executeTakeFirst()
        : await trx
            .insertInto('program_progress')
            .values({
              program_id: entry.programId,
              retailer_id: entry.retailerId,
              customer_id: entry.customerId,
              balance: entry.quantity,
              entry_count: 1,
              last_entry_id: entry.id,
              updated_at: now,
            })
            .onConflict((conflict) =>
              conflict.columns(['program_id', 'customer_id']).doUpdateSet({
                balance: sql`program_progress.balance + ${entry.quantity}`,
                entry_count: sql`program_progress.entry_count + 1`,
                last_entry_id: entry.id,
                updated_at: now,
              }),
            )
            .returning(['balance'])
            .executeTakeFirstOrThrow();
  } catch (error) {
    if ((error as { code?: string }).code === '23514') {
      throw new LedgerRefusal('balance_negative', 'Progress can never go below zero');
    }
    throw error;
  }
  // A negative delta for a customer with no progress yet would go below zero.
  if (!progress) throw new LedgerRefusal('balance_negative', 'Progress can never go below zero');
  if (progress.balance < threshold) return { balance: progress.balance, completedNow: false, rewardId: null };
  const completed = await trx
    .updateTable('program_progress')
    .set({ completed_at: now })
    .where('program_id', '=', entry.programId)
    .where('customer_id', '=', entry.customerId)
    .where('completed_at', 'is', null)
    .returning('program_id')
    .executeTakeFirst();
  if (!completed) return { balance: progress.balance, completedNow: false, rewardId: null };
  const reward = await trx
    .insertInto('program_rewards')
    .values({
      program_id: entry.programId,
      retailer_id: entry.retailerId,
      customer_id: entry.customerId,
      program_version: entry.programVersion,
      earned_entry_id: entry.id,
      earned_at: now,
    })
    .onConflict((conflict) => conflict.columns(['program_id', 'customer_id']).doNothing())
    .returning('id')
    .executeTakeFirst();
  if (reward) {
    // The reward-ready notice is delivered by a later phase; the event is recorded now.
    await trx
      .insertInto('outbox')
      .values({
        topic: 'loyalty.reward_earned',
        payload: JSON.stringify({
          rewardId: reward.id,
          programId: entry.programId,
          customerId: entry.customerId,
        }),
      })
      .execute();
  }
  return { balance: progress.balance, completedNow: reward !== undefined, rewardId: reward?.id ?? null };
}

/**
 * Record what one purchase earns in one program. The rule, the program window and paid coverage
 * are judged at the original purchase time. A repeat for the same originating transaction returns
 * the recorded result and changes nothing.
 */
export async function recordEarning(trx: Trx, now: Date, input: EarnInput): Promise<LedgerResult> {
  if (input.occurredAt.getTime() > now.getTime())
    throw new LedgerRefusal('occurred_in_future', 'The purchase time is in the future');
  const program = await lockProgram(trx, input.programId);
  if (program.status !== 'published' || program.current_version === null) {
    throw new LedgerRefusal('program_not_published', 'The program is not published');
  }
  const phase = programPhase({
    status: 'published',
    startsAt: program.starts_at,
    endsAt: program.ends_at,
    now: input.occurredAt,
  });
  if (phase !== 'active')
    throw new LedgerRefusal('program_not_active', 'The program was not open at the purchase time');
  const participating = await trx
    .selectFrom('program_shops')
    .select('shop_id')
    .where('program_id', '=', program.id)
    .where('shop_id', '=', input.shopId)
    .executeTakeFirst();
  if (!participating)
    throw new LedgerRefusal('shop_not_participating', 'The shop does not participate in this program');
  const customer = await trx
    .selectFrom('users')
    .select('id')
    .where('id', '=', input.customerId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (!customer) throw new LedgerRefusal('customer_unknown', 'No such active customer');
  const entitlement = await loadEffectiveEntitlement(
    trx,
    program.retailer_id,
    input.occurredAt,
    input.shopId,
  );
  if (!entitlement.entitlements.earning || !entitlement.shopCovered) {
    throw new LedgerRefusal('earning_not_allowed', 'Plan benefits did not allow earning at this shop then');
  }
  const earned = earnedUnits(termsOf(program).earning, input.inputs);
  if (!earned.ok) throw new LedgerRefusal(earned.reason, 'The purchase earns nothing under this program');

  const inserted = await trx
    .insertInto('ledger_entries')
    .values({
      retailer_id: program.retailer_id,
      program_id: program.id,
      program_version: program.current_version,
      customer_id: input.customerId,
      shop_id: input.shopId,
      entry_kind: 'earn',
      quantity: earned.quantity,
      source_kind: input.sourceKind,
      source_ref: input.sourceRef,
      earning_inputs: JSON.stringify(earned.inputs),
      actor_user_id: input.actorUserId,
      occurred_at: input.occurredAt,
      recorded_at: now,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['program_id', 'source_kind', 'source_ref'])
        .where('entry_kind', '=', 'earn')
        .doNothing(),
    )
    .returning(['id'])
    .executeTakeFirst();
  if (!inserted) {
    const existing = await trx
      .selectFrom('ledger_entries')
      .select(['id', 'customer_id', 'quantity'])
      .where('program_id', '=', program.id)
      .where('source_kind', '=', input.sourceKind)
      .where('source_ref', '=', input.sourceRef)
      .where('entry_kind', '=', 'earn')
      .executeTakeFirstOrThrow();
    if (existing.customer_id !== input.customerId) {
      throw new LedgerRefusal('source_already_credited', 'This purchase already credited another customer');
    }
    return currentResult(trx, existing.id, program.id, input.customerId, existing.quantity);
  }
  const applied = await applyToProgress(
    trx,
    now,
    {
      id: inserted.id,
      retailerId: program.retailer_id,
      programId: program.id,
      programVersion: program.current_version,
      customerId: input.customerId,
      quantity: earned.quantity,
    },
    program.threshold,
  );
  return { entryId: inserted.id, quantity: earned.quantity, ...applied, duplicate: false };
}

/**
 * Reverse part or all of an earning entry (a return or a void in later phases). The reversal
 * links to the original, never exceeds what remains of it, and is recorded once per source.
 * The completion badge and any reward stay; the published return policy applies in phase 05.
 */
export async function reverseEntry(
  trx: Trx,
  now: Date,
  input: {
    entryId: string;
    quantity: number;
    sourceKind: 'sale' | 'manager_correction';
    sourceRef: string;
    reason: string;
    actorUserId: string;
  },
): Promise<LedgerResult> {
  const original = await trx
    .selectFrom('ledger_entries')
    .selectAll()
    .where('id', '=', input.entryId)
    .executeTakeFirst();
  if (!original) throw new LedgerRefusal('entry_not_found', 'No such ledger entry');
  if (original.entry_kind !== 'earn')
    throw new LedgerRefusal('entry_not_reversible', 'Only earning entries are reversed');
  if (!Number.isInteger(input.quantity) || input.quantity <= 0)
    throw new LedgerRefusal('inputs_invalid', 'Reverse a positive whole quantity');
  // Lock order everywhere: program (share), then the customer's progress row.
  const program = await lockProgram(trx, original.program_id);
  await trx
    .selectFrom('program_progress')
    .select('balance')
    .where('program_id', '=', original.program_id)
    .where('customer_id', '=', original.customer_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const earlier = await trx
    .selectFrom('ledger_entries')
    .select(['id', 'quantity', 'source_kind', 'source_ref'])
    .where('reverses_entry_id', '=', original.id)
    .execute();
  const repeat = earlier.find(
    (entry) => entry.source_kind === input.sourceKind && entry.source_ref === input.sourceRef,
  );
  if (repeat)
    return currentResult(trx, repeat.id, original.program_id, original.customer_id, repeat.quantity);
  const remaining = original.quantity + earlier.reduce((sum, entry) => sum + entry.quantity, 0);
  if (input.quantity > remaining)
    throw new LedgerRefusal('reversal_exceeds_entry', 'More than what remains of the entry');
  const inserted = await trx
    .insertInto('ledger_entries')
    .values({
      retailer_id: original.retailer_id,
      program_id: original.program_id,
      program_version: original.program_version,
      customer_id: original.customer_id,
      shop_id: original.shop_id,
      entry_kind: 'reversal',
      quantity: -input.quantity,
      source_kind: input.sourceKind,
      source_ref: input.sourceRef,
      reverses_entry_id: original.id,
      reason: input.reason,
      actor_user_id: input.actorUserId,
      occurred_at: now,
      recorded_at: now,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const applied = await applyToProgress(
    trx,
    now,
    {
      id: inserted.id,
      retailerId: original.retailer_id,
      programId: original.program_id,
      programVersion: original.program_version,
      customerId: original.customer_id,
      quantity: -input.quantity,
    },
    program.threshold,
  );
  await insertAuditEvent(trx, now, {
    action: 'ledger.reversed',
    actorUserId: input.actorUserId,
    subjectUserId: original.customer_id,
    retailerId: original.retailer_id,
    shopId: original.shop_id,
    details: { entryId: inserted.id, reverses: original.id, quantity: input.quantity },
  });
  return { entryId: inserted.id, quantity: -input.quantity, ...applied, duplicate: false };
}

/** A manager's correction with a reason: a signed delta, recorded once per source reference. */
export async function adjustProgress(
  trx: Trx,
  now: Date,
  input: {
    programId: string;
    customerId: string;
    shopId: string;
    quantity: number;
    sourceRef: string;
    reason: string;
    actorUserId: string;
  },
): Promise<LedgerResult> {
  if (!Number.isInteger(input.quantity) || input.quantity === 0)
    throw new LedgerRefusal('inputs_invalid', 'Adjust by a nonzero whole quantity');
  const program = await lockProgram(trx, input.programId);
  if (program.status !== 'published' || program.current_version === null) {
    throw new LedgerRefusal('program_not_published', 'The program is not published');
  }
  const participating = await trx
    .selectFrom('program_shops')
    .select('shop_id')
    .where('program_id', '=', program.id)
    .where('shop_id', '=', input.shopId)
    .executeTakeFirst();
  if (!participating)
    throw new LedgerRefusal('shop_not_participating', 'The shop does not participate in this program');
  const inserted = await trx
    .insertInto('ledger_entries')
    .values({
      retailer_id: program.retailer_id,
      program_id: program.id,
      program_version: program.current_version,
      customer_id: input.customerId,
      shop_id: input.shopId,
      entry_kind: 'adjustment',
      quantity: input.quantity,
      source_kind: 'manager_correction',
      source_ref: input.sourceRef,
      reason: input.reason,
      actor_user_id: input.actorUserId,
      occurred_at: now,
      recorded_at: now,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['program_id', 'customer_id', 'source_kind', 'source_ref'])
        .where('entry_kind', '=', 'adjustment')
        .doNothing(),
    )
    .returning('id')
    .executeTakeFirst();
  if (!inserted) {
    const existing = await trx
      .selectFrom('ledger_entries')
      .select(['id', 'quantity'])
      .where('program_id', '=', program.id)
      .where('customer_id', '=', input.customerId)
      .where('source_kind', '=', 'manager_correction')
      .where('source_ref', '=', input.sourceRef)
      .where('entry_kind', '=', 'adjustment')
      .executeTakeFirstOrThrow();
    return currentResult(trx, existing.id, program.id, input.customerId, existing.quantity);
  }
  const applied = await applyToProgress(
    trx,
    now,
    {
      id: inserted.id,
      retailerId: program.retailer_id,
      programId: program.id,
      programVersion: program.current_version,
      customerId: input.customerId,
      quantity: input.quantity,
    },
    program.threshold,
  );
  await insertAuditEvent(trx, now, {
    action: 'ledger.adjusted',
    actorUserId: input.actorUserId,
    subjectUserId: input.customerId,
    retailerId: program.retailer_id,
    shopId: input.shopId,
    details: { entryId: inserted.id, programId: program.id, quantity: input.quantity },
  });
  return { entryId: inserted.id, quantity: input.quantity, ...applied, duplicate: false };
}

export interface ProgressMismatch {
  programId: string;
  customerId: string;
  balance: number | null;
  ledgerSum: number;
  entryCount: number | null;
  ledgerCount: number;
}

/**
 * Reconcile derived progress against the ledger: every progress row must equal the sum and count
 * of its entries, and every customer with entries must have a progress row. Returns mismatches.
 */
export async function reconcileProgress(
  db: Kysely<Database> | Trx,
  programId?: string,
): Promise<ProgressMismatch[]> {
  const { rows } = await sql<{
    program_id: string;
    customer_id: string;
    balance: number | null;
    entry_count: number | null;
    ledger_sum: string;
    ledger_count: string;
  }>`
    WITH ledger AS (
      SELECT program_id, customer_id, sum(quantity) AS ledger_sum, count(*) AS ledger_count
      FROM ledger_entries
      WHERE ${programId ?? null}::uuid IS NULL OR program_id = ${programId ?? null}::uuid
      GROUP BY program_id, customer_id
    )
    SELECT coalesce(p.program_id, l.program_id) AS program_id,
           coalesce(p.customer_id, l.customer_id) AS customer_id,
           p.balance, p.entry_count,
           coalesce(l.ledger_sum, 0)::text AS ledger_sum,
           coalesce(l.ledger_count, 0)::text AS ledger_count
    FROM (
      SELECT * FROM program_progress
      WHERE ${programId ?? null}::uuid IS NULL OR program_id = ${programId ?? null}::uuid
    ) p
    FULL JOIN ledger l ON l.program_id = p.program_id AND l.customer_id = p.customer_id
    WHERE p.program_id IS NULL OR l.program_id IS NULL
       OR p.balance <> l.ledger_sum OR p.entry_count <> l.ledger_count`.execute(db);
  return rows.map((row) => ({
    programId: row.program_id,
    customerId: row.customer_id,
    balance: row.balance,
    ledgerSum: Number(row.ledger_sum),
    entryCount: row.entry_count,
    ledgerCount: Number(row.ledger_count),
  }));
}
