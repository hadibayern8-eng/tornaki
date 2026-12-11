import { createHash } from 'node:crypto';
import { conflict, type Db } from './context.js';

/**
 * Idempotent replay for billing commands (docs/architecture/data-api.md, idempotent retries).
 * The same key and payload returns the recorded response; the same key with a different
 * payload is a conflict. The record is written once the command succeeded; a concurrent
 * duplicate waits on the primary key and then replays.
 */
export function requestHash(command: string, body: unknown): string {
  return createHash('sha256')
    .update(command)
    .update('\0')
    .update(JSON.stringify(body ?? null))
    .digest('hex');
}

const KEY = /^[A-Za-z0-9_-]{8,128}$/;

export function validIdempotencyKey(key: string | undefined): key is string {
  return typeof key === 'string' && KEY.test(key);
}

export async function withIdempotency<T>(
  db: Db,
  input: { actorUserId: string; command: string; key: string; body: unknown; now: Date },
  run: () => Promise<{ status: number; body: T }>,
): Promise<{ status: number; body: T; replayed: boolean }> {
  const hash = requestHash(input.command, input.body);
  const existing = await db
    .selectFrom('idempotency_records')
    .selectAll()
    .where('actor_user_id', '=', input.actorUserId)
    .where('command', '=', input.command)
    .where('idempotency_key', '=', input.key)
    .executeTakeFirst();
  if (existing) {
    if (existing.request_hash !== hash)
      throw conflict('idempotency_key_reused', 'This Idempotency-Key was used for a different request');
    return { status: existing.response_status, body: existing.response_body as T, replayed: true };
  }
  const result = await run();
  const stored = await db
    .insertInto('idempotency_records')
    .values({
      actor_user_id: input.actorUserId,
      command: input.command,
      idempotency_key: input.key,
      request_hash: hash,
      response_status: result.status,
      response_body: JSON.stringify(result.body),
      created_at: input.now,
    })
    .onConflict((conflict) => conflict.columns(['actor_user_id', 'command', 'idempotency_key']).doNothing())
    .returning('request_hash')
    .executeTakeFirst();
  if (!stored) {
    // A concurrent request with the same key finished first: replay its response.
    const winner = await db
      .selectFrom('idempotency_records')
      .selectAll()
      .where('actor_user_id', '=', input.actorUserId)
      .where('command', '=', input.command)
      .where('idempotency_key', '=', input.key)
      .executeTakeFirstOrThrow();
    if (winner.request_hash !== hash)
      throw conflict('idempotency_key_reused', 'This Idempotency-Key was used for a different request');
    return { status: winner.response_status, body: winner.response_body as T, replayed: true };
  }
  return { ...result, replayed: false };
}
