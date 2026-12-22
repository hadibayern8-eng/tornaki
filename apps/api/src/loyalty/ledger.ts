import { createHash } from 'node:crypto';
import { sql, type Transaction, type Kysely } from 'kysely';
import { insertAuditEvent, safeInteger, type Database } from '@tornaki/db';
import { loadHistoricalEntitlement } from '@tornaki/billing';
import {
  PROGRAM_LIMITS,
  acceptedEarningInputs,
  earnedUnits,
  type EarningInputs,
  type EarningRefusalReason,
} from '@tornaki/domain';
import { resolveProgramVersionAt } from './program-versions.js';
import { resumeReward } from './reward-state.js';

/**
 * The loyalty ledger (business flow: "Maintain a ledger of earning, redemption, reversal and
 * correction entries ... derive progress from the ledger"; docs/decisions/0014 and 0015). There
 * is deliberately no public endpoint: purchases (QR claims) arrive in phase 04, returns and
 * collection in phase 05. Callers run these functions inside their own transaction, after their
 * own authorization; a refusal means the transaction must be rolled back.
 *
 * Invariants:
 * - Entries are immutable signed integer deltas (database trigger); mistakes are corrected with
 *   linked reversals or adjustments.
 * - One earning entry per originating transaction and program (unique index), forever.
 * - A purchase is judged at its original instant: under the program version in force then, and
 *   with the plan benefits and shop coverage that were actually live then (historical
 *   entitlement), never under today's state.
 * - Progress is updated in the entry's transaction; its balance always equals the sum of the
 *   customer's entries in the program (`reconcileProgress` checks it). Quantities and balances
 *   are exact integers within ±(2^53 - 1); a write past that bound is refused, never truncated.
 * - Every operation stores the result it committed (`ledger_operations`). A retry of the same
 *   operation returns that original result before anything mutable is evaluated again; the same
 *   identity with different inputs is refused.
 * - Completion happens once per customer and program (`completed_at` set once; one reward row).
 *
 * Lock order: program (share), then the customer's progress row. Billing facts are read, never
 * locked: they are append-only history (migration 0007).
 */
type Trx = Transaction<Database>;

export type LedgerRefusalCode =
  | 'program_not_found'
  | 'program_not_published'
  | 'program_not_active'
  | 'before_publication'
  | 'version_snapshot_invalid'
  | 'shop_not_participating'
  | 'customer_unknown'
  | 'earning_not_allowed'
  | 'entitlement_unresolved'
  | 'source_already_credited'
  | 'operation_conflict'
  | 'original_result_unavailable'
  | 'occurred_in_future'
  | 'input_not_applicable'
  | 'entry_not_found'
  | 'entry_not_reversible'
  | 'reversal_exceeds_entry'
  | 'balance_negative'
  | 'balance_out_of_range'
  | EarningRefusalReason;

export class LedgerRefusal extends Error {
  constructor(
    readonly code: LedgerRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = 'LedgerRefusal';
  }
}

export interface EarnInput {
  programId: string;
  customerId: string;
  shopId: string;
  /** The originating transaction: a sale or an approved outage claim (phase 04), or a synthetic fixture. */
  sourceKind: 'sale' | 'outage_claim' | 'synthetic';
  sourceRef: string;
  /**
   * This program's own inputs: phase 04 derives them from the purchase with
   * `programEarningInputs(rule, programId, purchase)`, never by passing one shared object to
   * every program.
   */
  inputs: EarningInputs;
  /** The original purchase time: version, window, benefits and coverage are judged at it. */
  occurredAt: Date;
  actorUserId: string | null;
}

/**
 * What an operation committed. For a retry (`duplicate: true`) these are the stored original
 * values, not the customer's current progress (read that with `currentProgress`).
 */
export interface LedgerResult {
  entryId: string;
  operation: 'earn' | 'reversal' | 'adjustment';
  programId: string;
  customerId: string;
  shopId: string;
  /** The published version the operation applied. */
  programVersion: number;
  quantity: number;
  /** The customer's balance in this program when the operation committed. */
  balance: number;
  /** This operation completed the program for the customer (the first time only). */
  completedNow: boolean;
  rewardId: string | null;
  recordedAt: Date;
  /** The same operation was already committed: nothing changed, the original result is returned. */
  duplicate: boolean;
}

const LEDGER_MAX = PROGRAM_LIMITS.ledgerQuantityMax;

function digest(parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** The inputs that bind an earning operation, in a fixed order; unknown fields are ignored. */
function canonicalInputs(inputs: EarningInputs) {
  return [
    inputs.itemCount ?? null,
    inputs.transactionSpendMinor ?? null,
    inputs.spendMinor ?? null,
    inputs.currency ?? null,
  ];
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

/**
 * The stored original result of an operation already committed for this entry. Only the
 * customer it belongs to gets it, and only for the same inputs.
 */
async function replay(
  trx: Trx,
  entry: { id: string; customer_id: string },
  customerId: string,
  requestDigest: string,
): Promise<LedgerResult> {
  if (entry.customer_id !== customerId) {
    throw new LedgerRefusal('source_already_credited', 'This purchase already credited another customer');
  }
  const stored = await trx
    .selectFrom('ledger_operations')
    .selectAll()
    .where('entry_id', '=', entry.id)
    .executeTakeFirst();
  if (!stored) {
    throw new LedgerRefusal(
      'original_result_unavailable',
      'This operation was recorded before original results were kept; nothing was changed',
    );
  }
  if (stored.request_digest !== requestDigest) {
    throw new LedgerRefusal(
      'operation_conflict',
      'This operation was already recorded with different inputs',
    );
  }
  return {
    entryId: stored.entry_id,
    operation: stored.operation_kind,
    programId: stored.program_id,
    customerId: stored.customer_id,
    shopId: stored.shop_id,
    programVersion: stored.program_version,
    quantity: safeInteger(stored.quantity),
    balance: safeInteger(stored.balance_after),
    completedNow: stored.completed_now,
    rewardId: stored.reward_id,
    recordedAt: stored.recorded_at,
    duplicate: true,
  };
}

/** A database refusal of a progress or entry write, as a ledger refusal (the transaction is aborted). */
function numericRefusal(error: unknown): LedgerRefusal | null {
  const failure = error as { code?: string; constraint?: string };
  if (failure.code === '22003')
    return new LedgerRefusal('balance_out_of_range', 'The balance would exceed its range');
  if (failure.code !== '23514') return null;
  if (failure.constraint === 'program_progress_balance_check')
    return new LedgerRefusal('balance_negative', 'Progress can never go below zero');
  if (
    failure.constraint === 'program_progress_balance_range_check' ||
    failure.constraint === 'ledger_entries_quantity_range_check'
  )
    return new LedgerRefusal('balance_out_of_range', 'The balance would exceed its range');
  return null;
}

interface AppliedEntry {
  id: string;
  kind: 'earn' | 'reversal' | 'adjustment';
  retailerId: string;
  programId: string;
  programVersion: number;
  customerId: string;
  shopId: string;
  quantity: number;
  requestDigest: string;
}

/**
 * Apply one entry's delta to the customer's progress, in the entry's transaction, and store the
 * operation's original result. The upsert serializes concurrent entries on the progress row;
 * completion is claimed with a conditional update so exactly one entry completes the program,
 * and the reward row is unique.
 */
async function applyToProgress(
  trx: Trx,
  now: Date,
  entry: AppliedEntry,
  threshold: number,
): Promise<LedgerResult> {
  let row: { balance: string } | undefined;
  try {
    // PostgreSQL checks CHECK constraints on the proposed insert row before resolving a conflict,
    // so a negative delta (a reversal or a negative adjustment) must update the existing row.
    row =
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
    throw numericRefusal(error) ?? error;
  }
  // A negative delta for a customer with no progress yet would go below zero.
  if (!row) throw new LedgerRefusal('balance_negative', 'Progress can never go below zero');
  const balance = safeInteger(row.balance);
  let rewardId: string | null = null;
  // A reward paused by a return resumes when the balance is back at the threshold (pause policy, I2),
  // in this entry's transaction (lock order: progress, then reward).
  if (entry.quantity > 0 && balance >= threshold)
    await resumeReward(trx, now, entry.programId, entry.customerId);
  if (balance >= threshold) {
    const completed = await trx
      .updateTable('program_progress')
      .set({ completed_at: now })
      .where('program_id', '=', entry.programId)
      .where('customer_id', '=', entry.customerId)
      .where('completed_at', 'is', null)
      .returning('program_id')
      .executeTakeFirst();
    if (completed) {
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
        rewardId = reward.id;
        // The reward-ready notice is delivered by a later phase; the event is recorded now, once.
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
    }
  }
  await trx
    .insertInto('ledger_operations')
    .values({
      entry_id: entry.id,
      retailer_id: entry.retailerId,
      program_id: entry.programId,
      customer_id: entry.customerId,
      shop_id: entry.shopId,
      operation_kind: entry.kind,
      request_digest: entry.requestDigest,
      program_version: entry.programVersion,
      quantity: entry.quantity,
      balance_after: balance,
      completed_now: rewardId !== null,
      reward_id: rewardId,
      recorded_at: now,
    })
    .execute();
  return {
    entryId: entry.id,
    operation: entry.kind,
    programId: entry.programId,
    customerId: entry.customerId,
    shopId: entry.shopId,
    programVersion: entry.programVersion,
    quantity: entry.quantity,
    balance,
    completedNow: rewardId !== null,
    rewardId,
    recordedAt: now,
    duplicate: false,
  };
}

async function findEarn(trx: Trx, programId: string, sourceKind: string, sourceRef: string) {
  return trx
    .selectFrom('ledger_entries')
    .select(['id', 'customer_id'])
    .where('program_id', '=', programId)
    .where('source_kind', '=', sourceKind as 'sale')
    .where('source_ref', '=', sourceRef)
    .where('entry_kind', '=', 'earn')
    .executeTakeFirst();
}

const VERSION_REFUSALS = {
  program_not_found: ['program_not_found', 'No such program'],
  program_not_published: ['program_not_published', 'The program is not published'],
  before_publication: ['before_publication', 'The purchase happened before the program was published'],
  not_started: ['program_not_active', 'The program was not open at the purchase time'],
  expired: ['program_not_active', 'The program was not open at the purchase time'],
  version_snapshot_invalid: ['version_snapshot_invalid', 'The published version cannot be read'],
} as const;

/**
 * Record what one purchase earns in one program. A retry for the same originating transaction
 * returns the original committed result without re-evaluating anything; otherwise the purchase
 * is judged at its original instant.
 */
export async function recordEarning(trx: Trx, now: Date, input: EarnInput): Promise<LedgerResult> {
  if (Number.isNaN(input.occurredAt.getTime()))
    throw new LedgerRefusal('inputs_invalid', 'The purchase time is not valid');
  if (input.occurredAt.getTime() > now.getTime())
    throw new LedgerRefusal('occurred_in_future', 'The purchase time is in the future');
  // The operation is bound to the facts this program's template accepts (its mechanic is fixed
  // once published), so the digest, the replay check and the recorded inputs describe the same
  // program-specific facts. A misrouted program-specific field is refused before anything else.
  const head = await trx
    .selectFrom('programs')
    .select('mechanic')
    .where('id', '=', input.programId)
    .executeTakeFirst();
  if (!head) throw new LedgerRefusal('program_not_found', 'No such program');
  const accepted = acceptedEarningInputs(head.mechanic, input.inputs);
  if (!accepted.ok) {
    throw new LedgerRefusal('input_not_applicable', 'These inputs belong to another kind of program');
  }
  const requestDigest = digest([
    'earn',
    input.programId,
    input.customerId,
    input.shopId,
    input.sourceKind,
    input.sourceRef,
    input.occurredAt.toISOString(),
    canonicalInputs(accepted.inputs),
  ]);
  // 1. A committed operation is recognized before any mutable condition is evaluated again.
  const prior = await findEarn(trx, input.programId, input.sourceKind, input.sourceRef);
  if (prior) return replay(trx, prior, input.customerId, requestDigest);

  // 2. The version in force at the purchase instant, its window and its participating shops.
  const program = await lockProgram(trx, input.programId);
  const resolved = await resolveProgramVersionAt(trx, program.id, input.occurredAt);
  if (!resolved.ok) {
    const [code, message] = VERSION_REFUSALS[resolved.reason];
    throw new LedgerRefusal(
      code,
      resolved.reason === 'version_snapshot_invalid'
        ? `${message}: version ${resolved.version}, fields ${resolved.fields.join(', ')}`
        : message,
    );
  }
  const version = resolved.version;
  if (!version.shopIds.includes(input.shopId))
    throw new LedgerRefusal('shop_not_participating', 'The shop does not participate in this program');
  const customer = await trx
    .selectFrom('users')
    .select('id')
    .where('id', '=', input.customerId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (!customer) throw new LedgerRefusal('customer_unknown', 'No such active customer');

  // 3. Plan benefits and shop coverage as they actually were at the purchase instant.
  const entitlement = await loadHistoricalEntitlement(
    trx,
    program.retailer_id,
    input.occurredAt,
    input.shopId,
  );
  if (entitlement.status === 'unresolved') {
    throw new LedgerRefusal(
      'entitlement_unresolved',
      'The records cannot establish whether benefits were active then; review it manually',
    );
  }
  if (entitlement.status !== 'eligible') {
    throw new LedgerRefusal('earning_not_allowed', 'Plan benefits did not allow earning at this shop then');
  }

  // 4. The earning rule of that version, over the accepted facts only.
  const earned = earnedUnits(version.earning, accepted.inputs);
  if (!earned.ok) throw new LedgerRefusal(earned.reason, 'The purchase earns nothing under this program');

  let inserted: { id: string } | undefined;
  try {
    inserted = await trx
      .insertInto('ledger_entries')
      .values({
        retailer_id: program.retailer_id,
        program_id: program.id,
        program_version: version.version,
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
  } catch (error) {
    throw numericRefusal(error) ?? error;
  }
  if (!inserted) {
    // A concurrent identical operation committed first: return its original result.
    const existing = await findEarn(trx, program.id, input.sourceKind, input.sourceRef);
    if (!existing) throw new Error('Earning conflict without a committed entry');
    return replay(trx, existing, input.customerId, requestDigest);
  }
  return applyToProgress(
    trx,
    now,
    {
      id: inserted.id,
      kind: 'earn',
      retailerId: program.retailer_id,
      programId: program.id,
      programVersion: version.version,
      customerId: input.customerId,
      shopId: input.shopId,
      quantity: earned.quantity,
      requestDigest,
    },
    version.earning.threshold,
  );
}

/**
 * Reverse part or all of an earning entry (a return or a void in later phases). The reversal
 * links to the original, never exceeds what remains of it, and is recorded once per source; a
 * retry returns the original result. The completion badge and any reward stay; the published
 * return policy applies in phase 05.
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
  if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0)
    throw new LedgerRefusal('inputs_invalid', 'Reverse a positive whole quantity');
  const original = await trx
    .selectFrom('ledger_entries')
    .selectAll()
    .where('id', '=', input.entryId)
    .executeTakeFirst();
  if (!original) throw new LedgerRefusal('entry_not_found', 'No such ledger entry');
  if (original.entry_kind !== 'earn')
    throw new LedgerRefusal('entry_not_reversible', 'Only earning entries are reversed');
  const requestDigest = digest(['reversal', original.id, input.sourceKind, input.sourceRef, input.quantity]);
  const findRepeat = () =>
    trx
      .selectFrom('ledger_entries')
      .select(['id', 'customer_id'])
      .where('reverses_entry_id', '=', original.id)
      .where('source_kind', '=', input.sourceKind)
      .where('source_ref', '=', input.sourceRef)
      .where('entry_kind', '=', 'reversal')
      .executeTakeFirst();
  const prior = await findRepeat();
  if (prior) return replay(trx, prior, original.customer_id, requestDigest);

  // Lock order everywhere: program (share), then the customer's progress row.
  const program = await lockProgram(trx, original.program_id);
  await trx
    .selectFrom('program_progress')
    .select('balance')
    .where('program_id', '=', original.program_id)
    .where('customer_id', '=', original.customer_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  // A concurrent identical reversal may have committed while this one waited for the lock.
  const raced = await findRepeat();
  if (raced) return replay(trx, raced, original.customer_id, requestDigest);
  const earlier = await trx
    .selectFrom('ledger_entries')
    .select(['quantity'])
    .where('reverses_entry_id', '=', original.id)
    .execute();
  const remaining =
    BigInt(original.quantity) + earlier.reduce((sum, entry) => sum + BigInt(entry.quantity), 0n);
  if (BigInt(input.quantity) > remaining)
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
  const result = await applyToProgress(
    trx,
    now,
    {
      id: inserted.id,
      kind: 'reversal',
      retailerId: original.retailer_id,
      programId: original.program_id,
      programVersion: original.program_version,
      customerId: original.customer_id,
      shopId: original.shop_id,
      quantity: -input.quantity,
      requestDigest,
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
  return result;
}

/**
 * A manager's correction with a reason: a signed delta under the current version, recorded once
 * per source reference; a retry returns the original result.
 */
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
  if (!Number.isSafeInteger(input.quantity) || input.quantity === 0 || Math.abs(input.quantity) > LEDGER_MAX)
    throw new LedgerRefusal('inputs_invalid', 'Adjust by a nonzero whole quantity');
  const requestDigest = digest([
    'adjustment',
    input.programId,
    input.customerId,
    input.shopId,
    input.sourceRef,
    input.quantity,
  ]);
  const find = () =>
    trx
      .selectFrom('ledger_entries')
      .select(['id', 'customer_id'])
      .where('program_id', '=', input.programId)
      .where('customer_id', '=', input.customerId)
      .where('source_kind', '=', 'manager_correction')
      .where('source_ref', '=', input.sourceRef)
      .where('entry_kind', '=', 'adjustment')
      .executeTakeFirst();
  const prior = await find();
  if (prior) return replay(trx, prior, input.customerId, requestDigest);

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
  let inserted: { id: string } | undefined;
  try {
    inserted = await trx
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
  } catch (error) {
    throw numericRefusal(error) ?? error;
  }
  if (!inserted) {
    const existing = await find();
    if (!existing) throw new Error('Adjustment conflict without a committed entry');
    return replay(trx, existing, input.customerId, requestDigest);
  }
  const result = await applyToProgress(
    trx,
    now,
    {
      id: inserted.id,
      kind: 'adjustment',
      retailerId: program.retailer_id,
      programId: program.id,
      programVersion: program.current_version,
      customerId: input.customerId,
      shopId: input.shopId,
      quantity: input.quantity,
      requestDigest,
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
  return result;
}

/**
 * Move a purchase's credit in one program by `delta` (phase 05 returns and corrections; ADR 0021,
 * section 3). The caller holds the purchase lock and computed `delta` from the purchase's inputs; this
 * only writes it: a decrease is a reversal linked to the purchase's earn entry, an increase an
 * adjustment, both under the earn entry's own published version and shop, recorded once per source.
 * The program must still be open (D1: an ended program is never recalculated). Returns the entry's
 * result with the program's threshold, so the caller can apply the return policy to the reward.
 */
export async function applyPurchaseDelta(
  trx: Trx,
  now: Date,
  input: {
    earnEntryId: string;
    delta: number;
    sourceKind: 'return' | 'manager_correction';
    sourceRef: string;
    reason: string;
    actorUserId: string;
  },
): Promise<LedgerResult & { threshold: number }> {
  if (!Number.isSafeInteger(input.delta) || input.delta === 0 || Math.abs(input.delta) > LEDGER_MAX)
    throw new LedgerRefusal('inputs_invalid', 'Move a purchase by a nonzero whole quantity');
  const original = await trx
    .selectFrom('ledger_entries')
    .selectAll()
    .where('id', '=', input.earnEntryId)
    .executeTakeFirst();
  if (!original) throw new LedgerRefusal('entry_not_found', 'No such ledger entry');
  if (original.entry_kind !== 'earn')
    throw new LedgerRefusal('entry_not_reversible', 'Only earning entries move');
  const kind = input.delta < 0 ? 'reversal' : 'adjustment';
  const requestDigest = digest(['purchase', original.id, input.sourceKind, input.sourceRef, input.delta]);
  const findRepeat = () =>
    kind === 'reversal'
      ? trx
          .selectFrom('ledger_entries')
          .select(['id', 'customer_id'])
          .where('reverses_entry_id', '=', original.id)
          .where('source_kind', '=', input.sourceKind)
          .where('source_ref', '=', input.sourceRef)
          .where('entry_kind', '=', 'reversal')
          .executeTakeFirst()
      : trx
          .selectFrom('ledger_entries')
          .select(['id', 'customer_id'])
          .where('program_id', '=', original.program_id)
          .where('customer_id', '=', original.customer_id)
          .where('source_kind', '=', input.sourceKind)
          .where('source_ref', '=', input.sourceRef)
          .where('entry_kind', '=', 'adjustment')
          .executeTakeFirst();
  // Lock order everywhere: program (share), then the customer's progress row.
  const program = await lockProgram(trx, original.program_id);
  if (now.getTime() >= program.ends_at.getTime())
    throw new LedgerRefusal('program_not_active', 'The program has ended; it is not recalculated');
  await trx
    .selectFrom('program_progress')
    .select('balance')
    .where('program_id', '=', original.program_id)
    .where('customer_id', '=', original.customer_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const prior = await findRepeat();
  if (prior)
    return {
      ...(await replay(trx, prior, original.customer_id, requestDigest)),
      threshold: program.threshold,
    };
  let inserted: { id: string };
  try {
    inserted = await trx
      .insertInto('ledger_entries')
      .values({
        retailer_id: original.retailer_id,
        program_id: original.program_id,
        program_version: original.program_version,
        customer_id: original.customer_id,
        shop_id: original.shop_id,
        entry_kind: kind,
        quantity: input.delta,
        source_kind: input.sourceKind,
        source_ref: input.sourceRef,
        reverses_entry_id: kind === 'reversal' ? original.id : null,
        reason: input.reason,
        actor_user_id: input.actorUserId,
        occurred_at: now,
        recorded_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
  } catch (error) {
    throw numericRefusal(error) ?? error;
  }
  const result = await applyToProgress(
    trx,
    now,
    {
      id: inserted.id,
      kind,
      retailerId: original.retailer_id,
      programId: original.program_id,
      programVersion: original.program_version,
      customerId: original.customer_id,
      shopId: original.shop_id,
      quantity: input.delta,
      requestDigest,
    },
    program.threshold,
  );
  await insertAuditEvent(trx, now, {
    action: kind === 'reversal' ? 'ledger.reversed' : 'ledger.adjusted',
    actorUserId: input.actorUserId,
    subjectUserId: original.customer_id,
    retailerId: original.retailer_id,
    shopId: original.shop_id,
    details: {
      entryId: inserted.id,
      purchaseEntry: original.id,
      quantity: input.delta,
      source: input.sourceKind,
    },
  });
  return { ...result, threshold: program.threshold };
}

/** The customer's current progress in a program, distinct from any operation's original result. */
export async function currentProgress(
  db: Kysely<Database> | Trx,
  programId: string,
  customerId: string,
): Promise<{ balance: number; entryCount: number; completedAt: Date | null } | null> {
  const row = await db
    .selectFrom('program_progress')
    .select(['balance', 'entry_count', 'completed_at'])
    .where('program_id', '=', programId)
    .where('customer_id', '=', customerId)
    .executeTakeFirst();
  return row
    ? { balance: safeInteger(row.balance), entryCount: row.entry_count, completedAt: row.completed_at }
    : null;
}

export interface ProgressMismatch {
  programId: string;
  customerId: string;
  /** Text, so a corrupted value outside the exact range is still reported exactly. */
  balance: string | null;
  ledgerSum: string;
  entryCount: number | null;
  ledgerCount: number;
}

/**
 * Reconcile derived progress against the ledger: every progress row must equal the sum and count
 * of its entries, and every customer with entries must have a progress row. Exact (numeric)
 * arithmetic in the database. Returns mismatches.
 */
export async function reconcileProgress(
  db: Kysely<Database> | Trx,
  programId?: string,
): Promise<ProgressMismatch[]> {
  const { rows } = await sql<{
    program_id: string;
    customer_id: string;
    balance: string | null;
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
           p.balance::text AS balance, p.entry_count,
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
    ledgerSum: row.ledger_sum,
    entryCount: row.entry_count,
    ledgerCount: Number(row.ledger_count),
  }));
}
