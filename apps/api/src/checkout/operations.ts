import { HttpStatus } from '@nestjs/common';
import type { Transaction } from 'kysely';
import { requestHash } from '@tornaki/billing';
import type { Database } from '@tornaki/db';
import { ApiError } from '../errors.js';

/**
 * Claim-first checkout operations (docs/decisions/0017, idempotency; the reference implementation
 * is the shift start, ST-04 and ST-07). In the command's own transaction, after the actor's
 * authorization rows are locked and before any effect:
 *
 * 1. the operation record is inserted with ON CONFLICT DO NOTHING under (actor, command, key). A
 *    concurrent request with the same key waits here on the primary key until the first
 *    transaction ends: it then finds the committed record (a replay) or claims the key itself (the
 *    first rolled back). It never answers "in progress": the transactions are short and hold no
 *    network call, so waiting is bounded and simpler for every client;
 * 2. the request hash binds the key to its command, its target and its body: the same key with a
 *    different request is `idempotency_key_reused` (409) and changes nothing;
 * 3. the effects and the record commit together, or neither does.
 *
 * The record stores no bearer token, credential or personal data: only identifiers. What a replay
 * answers is the command's business: cashier commands re-read the live sale; a shopper's claim
 * returns its immutable receipt. Authorization and the session are rechecked by the caller before
 * either, so a replay never returns what the actor may no longer see.
 */
export type CheckoutCommand =
  | 'checkout.sale_create'
  | 'checkout.qr_issue'
  | 'checkout.edit'
  | 'checkout.park'
  | 'checkout.resume'
  | 'checkout.confirm_paid'
  | 'checkout.void'
  | 'checkout.finish_without_offer'
  | 'checkout.claim'
  | 'checkout.outage_submit'
  | 'checkout.outage_decide'
  // Phase 05 (docs/decisions/0021, section 7): the same claim-first records.
  | 'returns.return'
  | 'returns.correction'
  | 'returns.return_correction'
  | 'rewards.case_resolve'
  // Decision 52 (P05-11): a customer's short-code issuance.
  | 'rewards.code'
  | 'rewards.verify'
  | 'rewards.qr'
  | 'rewards.cancel'
  | 'rewards.handover_report'
  | 'rewards.confirm'
  | 'rewards.handover_answer'
  | 'complaints.file'
  | 'complaints.respond'
  | 'complaints.decide'
  | 'complaints.escalate'
  | 'complaints.support_note'
  | 'complaints.support_decide'
  | 'privacy.deletion_request'
  // Decisions 75C (C4.2-01) and 77: one confirmation at a provider, whatever it was used for (identity/confirmations.ts).
  | 'privacy.deletion_proof'
  // Phase 06 checkpoint 2 (owner decision 59): the same claim-first records.
  | 'platform.flag_change'
  | 'retail.opening_hours_replace'
  // Phase 06 checkpoint 3 (owner decision 61): the customer's explicit desired-state commands.
  | 'preferences.marketing_consent'
  | 'preferences.brand_mute'
  | 'preferences.program_mute';

export const operationKeyReused = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'idempotency_key_reused',
    'This Idempotency-Key was used for a different request',
  );

export type Claimed = { kind: 'new' } | { kind: 'replay'; body: Record<string, unknown> };

export async function claimOperation(
  trx: Transaction<Database>,
  input: {
    actorUserId: string;
    command: CheckoutCommand;
    key: string;
    /** What binds the key: the target and the request body. */
    request: unknown;
    /** Identifiers only, kept for the replay (never a token). */
    record: Record<string, unknown>;
    now: Date;
  },
): Promise<Claimed> {
  const hash = requestHash(input.command, input.request);
  const claimed = await trx
    .insertInto('idempotency_records')
    .values({
      actor_user_id: input.actorUserId,
      command: input.command,
      idempotency_key: input.key,
      request_hash: hash,
      response_status: HttpStatus.OK,
      response_body: JSON.stringify(input.record),
      created_at: input.now,
    })
    .onConflict((conflict) => conflict.columns(['actor_user_id', 'command', 'idempotency_key']).doNothing())
    .returning('request_hash')
    .executeTakeFirst();
  if (claimed) return { kind: 'new' };
  const existing = await trx
    .selectFrom('idempotency_records')
    .select(['request_hash', 'response_body'])
    .where('actor_user_id', '=', input.actorUserId)
    .where('command', '=', input.command)
    .where('idempotency_key', '=', input.key)
    .executeTakeFirstOrThrow();
  if (existing.request_hash !== hash) {
    throw operationKeyReused();
  }
  return { kind: 'replay', body: existing.response_body as Record<string, unknown> };
}

/** Record what a new operation produced (identifiers only), in the same transaction. */
export async function completeOperation(
  trx: Transaction<Database>,
  input: { actorUserId: string; command: CheckoutCommand; key: string; record: Record<string, unknown> },
): Promise<void> {
  await trx
    .updateTable('idempotency_records')
    .set({ response_body: JSON.stringify(input.record) })
    .where('actor_user_id', '=', input.actorUserId)
    .where('command', '=', input.command)
    .where('idempotency_key', '=', input.key)
    .execute();
}
