import { HttpStatus } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { insertAuditEvent, type Database } from '@tornaki/db';
import { DELETION_PROCESSING } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import type { Principal } from '../auth/session.service.js';
import { claimOperation, completeOperation } from '../checkout/operations.js';
import { newSaleReference } from '../checkout/secrets.js';
import { ApiError, rateLimited } from '../errors.js';
import type { DeletionProofService } from '../identity/deletion-proof.service.js';
import { recentlyAuthenticated } from '../identity/recent-auth.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { countCollectable } from '../rewards/reward-model.js';

const reauthenticationRequired = () =>
  new ApiError(HttpStatus.FORBIDDEN, 'reauthentication_required', 'Sign in again to confirm it is you');

/**
 * Account deletion intake (owner decision 51, D15 and D16; docs/decisions/0021, section 9). The signed-in
 * customer sees what is still pending, confirms explicitly, and gets an acknowledgement and a status. A new
 * request needs a recent sign-in or a proof of identity for it, used once (owner decision 75). Nothing is deleted, anonymized or disabled, and no session ends:
 * outstanding rewards and complaints stay usable. Processing waits for approved legal and retention
 * rules (a release dependency).
 */
export class DeletionService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly limiter: PostgresRateLimiter,
    private readonly proofs: DeletionProofService,
  ) {}

  /** What a deletion request would leave pending: counts only. */
  async #pending(userId: string, now: Date) {
    const pendingRewards = await countCollectable(this.db, userId, now);
    const complaints = await this.db
      .selectFrom('reward_complaints')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('customer_id', '=', userId)
      .where('status', 'in', ['open', 'rejected'])
      .executeTakeFirstOrThrow();
    const unfinished = await this.db
      .selectFrom('outage_claims')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('customer_id', '=', userId)
      .where('status', 'in', ['pending', 'needs_support'])
      .executeTakeFirstOrThrow();
    return {
      pendingRewards,
      openComplaints: Number(complaints.n),
      pendingOutageClaims: Number(unfinished.n),
    };
  }

  async status(principal: Principal) {
    const now = this.clock.now();
    const request = await this.db
      .selectFrom('deletion_requests')
      .selectAll()
      .where('user_id', '=', principal.userId)
      .where('status', '=', 'received')
      .executeTakeFirst();
    return {
      request: request
        ? {
            reference: request.reference,
            status: request.status,
            channel: request.channel,
            receivedAt: request.confirmed_at.toISOString(),
            acknowledgedAt: request.acknowledged_at.toISOString(),
            pendingAtRequest: request.pending_summary,
          }
        : null,
      pending: await this.#pending(principal.userId, now),
      // Shown with every answer: nothing is deleted until processing rules are approved.
      processing: DELETION_PROCESSING,
      recentlyAuthenticated: recentlyAuthenticated(principal.authenticatedAt, now),
      verification: await this.proofs.describe(principal),
    };
  }

  async request(principal: Principal, key: string, body: { channel: 'app' | 'web' }) {
    const decision = await this.limiter.consume(LIMITS.deletionRequest(principal.userId));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
    const received = this.clock.now();
    const pending = await this.#pending(principal.userId, received);
    await this.db.transaction().execute(async (trx) => {
      await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'privacy.deletion_request',
        key,
        request: { channel: body.channel },
        record: {},
        now: received,
      });
      // Locks the linked methods and the session, so a sign-out or a removal either came first or waits.
      const judge = await this.proofs.lockBasis(trx, principal);
      const { now, basis } = judge();
      const open = await trx
        .selectFrom('deletion_requests')
        .select('id')
        .where('user_id', '=', principal.userId)
        .where('status', '=', 'received')
        .executeTakeFirst();
      // One already recorded is the answer, whoever asks and however old the sign-in: nothing new is allowed by it.
      if (open) return;
      if (!basis) throw reauthenticationRequired();
      let created: { id: string } | undefined;
      for (let attempt = 0; attempt < 8 && !created; attempt += 1) {
        // Any conflict does nothing: a concurrent request from another session already opened the one
        // request (one open per user), or the random reference was taken (try another).
        created = await trx
          .insertInto('deletion_requests')
          .values({
            user_id: principal.userId,
            reference: newSaleReference(),
            channel: body.channel,
            status: 'received',
            pending_summary: JSON.stringify(pending),
            verified_at: basis.at,
            confirmed_at: now,
            acknowledged_at: now,
            operation_key: key,
          })
          .onConflict((c) => c.doNothing())
          .returning('id')
          .executeTakeFirst();
        if (!created) {
          const raced = await trx
            .selectFrom('deletion_requests')
            .select('id')
            .where('user_id', '=', principal.userId)
            .where('status', '=', 'received')
            .executeTakeFirst();
          if (raced) return;
        }
      }
      if (!created) throw new Error('Could not allocate a deletion request reference');
      // The insert may have waited for a request of another session that then failed.
      if (!judge().basis) throw reauthenticationRequired();
      await this.proofs.consume(trx, principal.sessionId);
      await trx
        .insertInto('outbox')
        .values({
          topic: 'privacy.deletion_received',
          payload: JSON.stringify({ deletionRequestId: created.id, customerId: principal.userId }),
        })
        .execute();
      await insertAuditEvent(trx, now, {
        action: 'privacy.deletion_requested',
        actorUserId: principal.userId,
        subjectUserId: principal.userId,
        details: { deletionRequestId: created.id, channel: body.channel, proof: basis.kind, ...pending },
      });
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'privacy.deletion_request',
        key,
        record: { deletionRequestId: created.id },
      });
    });
    return this.status(principal);
  }
}
