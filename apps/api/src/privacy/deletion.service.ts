import { HttpStatus } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { insertAuditEvent, type Database } from '@tornaki/db';
import type { Clock } from '@tornaki/platform';
import type { Principal, SessionService } from '../auth/session.service.js';
import { claimOperation, completeOperation } from '../checkout/operations.js';
import { newSaleReference } from '../checkout/secrets.js';
import { ApiError, rateLimited, unauthenticated } from '../errors.js';
import { recentlyAuthenticated } from '../identity/identity.service.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { deadlineOf, stateOf, type RewardRow, readReward } from '../rewards/reward-model.js';

/**
 * Account deletion intake (owner decision 51, D15 and D16; docs/decisions/0021, section 9). The signed-in,
 * recently authenticated customer sees what is still pending, confirms explicitly, and gets an
 * acknowledgement and a status. Nothing is deleted, anonymized or disabled, and no session ends:
 * outstanding rewards and complaints stay usable. Processing waits for approved legal and retention
 * rules (a release dependency).
 */
export class DeletionService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
    private readonly limiter: PostgresRateLimiter,
  ) {}

  /** What a deletion request would leave pending: counts only. */
  async #pending(userId: string, now: Date) {
    const rewards = await this.db
      .selectFrom('program_rewards')
      .select('id')
      .where('customer_id', '=', userId)
      .where('status', '<>', 'collected')
      .execute();
    let pendingRewards = 0;
    for (const row of rewards) {
      const reward = (await readReward(this.db, row.id)) as RewardRow;
      if (stateOf(reward, now) !== 'expired' && deadlineOf(reward).getTime() > now.getTime())
        pendingRewards += 1;
    }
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
      processing: 'awaiting_retention_rules',
      recentlyAuthenticated: recentlyAuthenticated(principal.authenticatedAt, now),
    };
  }

  async request(principal: Principal, key: string, body: { channel: 'app' | 'web' }) {
    const decision = await this.limiter.consume(LIMITS.deletionRequest(principal.userId));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
    const now = this.clock.now();
    // Authenticated identity verification: a recent sign-in, as for linking identities.
    if (!recentlyAuthenticated(principal.authenticatedAt, now)) {
      throw new ApiError(
        HttpStatus.FORBIDDEN,
        'reauthentication_required',
        'Sign in again to confirm it is you',
      );
    }
    const pending = await this.#pending(principal.userId, now);
    await this.db.transaction().execute(async (trx) => {
      await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'privacy.deletion_request',
        key,
        request: { channel: body.channel },
        record: {},
        now,
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const open = await trx
        .selectFrom('deletion_requests')
        .select('id')
        .where('user_id', '=', principal.userId)
        .where('status', '=', 'received')
        .executeTakeFirst();
      if (open) return;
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
            verified_at: principal.authenticatedAt,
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
        details: { deletionRequestId: created.id, channel: body.channel, ...pending },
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
