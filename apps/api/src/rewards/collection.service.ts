import { HttpStatus } from '@nestjs/common';
import type { Kysely, Selectable, Transaction } from 'kysely';
import { insertAuditEvent, type Database } from '@tornaki/db';
import { REWARD_LIMITS, collectionQrExpiry, normalizeShortCode, reservationEnd } from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import type { Principal, SessionService } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { claimOperation, completeOperation } from '../checkout/operations.js';
import { tokenDigest } from '../checkout/secrets.js';
import { ApiError, forbidden, rateLimited, unauthenticated } from '../errors.js';
import type { VerificationCodeKeyring } from '../identity/code-keys.js';
import { LIMITS, type PostgresRateLimiter, type RateRule } from '../rate-limit.js';
import {
  REWARD_CODE_CONTEXT,
  collectionUrl,
  deadlineOf,
  newCollectionToken,
  newShortCode,
  readReward,
  rewardView,
  stateOf,
  type RewardRow,
} from './reward-model.js';

type Trx = Transaction<Database>;
type Attempt = Selectable<Database['reward_collection_attempts']>;

const conflict = (code: string, message: string) => new ApiError(HttpStatus.CONFLICT, code, message);
const gone = (code: string, message: string) => new ApiError(HttpStatus.GONE, code, message);
/** One answer for an unknown, foreign, expired or already used short code: no oracle. */
const codeInvalid = () =>
  new ApiError(
    HttpStatus.NOT_FOUND,
    'reward_code_invalid',
    'This code is not valid here. Ask for the current code.',
  );
/** One answer for an unknown collection link or one that belongs to someone else. */
const collectionInvalid = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'collection_code_invalid', 'This collection code is not valid');
const keyReused = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'idempotency_key_reused',
    'This Idempotency-Key was used for a different request',
  );

const ACTIVE = ['reserved', 'qr_issued', 'handover_review'] as const;

/**
 * Reward collection (business flow: Completion, collection, and history; owner decision 51, D7 and
 * D8; review finding P05-02; docs/decisions/0021, section 5). Verify the customer's short code,
 * reserve the reward for one cashier and shop, issue a single-use QR, and record the collection only
 * when the customer confirms it. Every command locks the reward row first, then its attempts and QRs.
 */
export class CollectionService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly authz: AuthorizationService,
    private readonly sessions: SessionService,
    private readonly limiter: PostgresRateLimiter,
    private readonly keyring: VerificationCodeKeyring | null,
    private readonly webBase: string,
  ) {}

  async #limit(rules: RateRule[]) {
    const decision = await this.limiter.consume(rules);
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
  }

  // ---- Customer: the short code --------------------------------------------------------------

  /**
   * A short code for one's own available reward (owner decision 52, P05-11; ADR 0021, section 7). Each
   * deliberate request carries a new Idempotency-Key and replaces the live code; a retry of a request
   * whose answer was lost carries the same key and changes nothing. Only the code's keyed digest is
   * stored, so a retry cannot show the code again: it answers `code: null` with `recovered: true`, and
   * the customer asks for a new code deliberately (a new key). A delayed or repeated request therefore
   * never invalidates a newer code.
   */
  async issueCode(principal: Principal, rewardId: string, key: string) {
    if (!this.keyring) {
      throw new ApiError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'reward_codes_unavailable',
        'Reward codes are unavailable',
      );
    }
    const keyring = this.keyring;
    await this.#limit(LIMITS.rewardCodeIssue(principal.userId));
    return this.db.transaction().execute(async (trx) => {
      const claimed = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.code',
        key,
        request: { rewardId },
        record: {},
        now: this.clock.now(),
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const reward = await readReward(trx, rewardId, true);
      if (!reward || reward.customer_id !== principal.userId)
        throw new ApiError(HttpStatus.NOT_FOUND, 'reward_not_found', 'No such reward');
      // Decided by the clock after the reward lock is held (P05-06).
      const now = this.clock.now();
      if (claimed.kind === 'replay') {
        const codeId = typeof claimed.body.codeId === 'string' ? claimed.body.codeId : null;
        const issued = codeId
          ? await trx
              .selectFrom('reward_codes')
              .select(['expires_at', 'superseded_at'])
              .where('id', '=', codeId)
              .where('reward_id', '=', reward.id)
              .executeTakeFirst()
          : undefined;
        return {
          code: null,
          recovered: true,
          active:
            issued !== undefined &&
            issued.superseded_at === null &&
            now.getTime() < issued.expires_at.getTime() &&
            stateOf(reward, now) === 'available',
          expiresAt: issued?.expires_at.toISOString() ?? null,
          serverTime: now.toISOString(),
        };
      }
      this.#requireCollectable(reward, now);
      await trx
        .updateTable('reward_codes')
        .set({ superseded_at: now })
        .where('reward_id', '=', reward.id)
        .where('superseded_at', 'is', null)
        .execute();
      const expiresAt = new Date(
        Math.min(now.getTime() + REWARD_LIMITS.codeTtlMs, deadlineOf(reward).getTime()),
      );
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const code = newShortCode();
        const signed = keyring.sign(reward.retailer_id, code, REWARD_CODE_CONTEXT);
        const row = await trx
          .insertInto('reward_codes')
          .values({
            retailer_id: reward.retailer_id,
            reward_id: reward.id,
            code_digest: signed.digest,
            code_key_id: signed.keyId,
            issued_at: now,
            expires_at: expiresAt,
          })
          .onConflict((c) =>
            c.columns(['retailer_id', 'code_digest']).where('superseded_at', 'is', null).doNothing(),
          )
          .returning('id')
          .executeTakeFirst();
        if (row) {
          // Identifiers only: the code itself is never stored, logged or audited.
          await completeOperation(trx, {
            actorUserId: principal.userId,
            command: 'rewards.code',
            key,
            record: { codeId: row.id },
          });
          return {
            code,
            recovered: false,
            active: true,
            expiresAt: expiresAt.toISOString(),
            serverTime: now.toISOString(),
          };
        }
      }
      throw new Error('Could not allocate a unique reward code');
    });
  }

  #requireCollectable(reward: RewardRow, now: Date) {
    const state = stateOf(reward, now);
    if (state === 'collected')
      throw conflict('reward_already_collected', 'This reward was already collected');
    if (state === 'expired') throw gone('reward_expired', 'This reward can no longer be collected');
    if (state === 'paused')
      throw conflict(
        'reward_paused',
        'This reward is paused after a return until the customer qualifies again',
      );
  }

  // ---- Cashier: verify, QR, status, cancel, handover report -----------------------------------

  /** Verify a short code at this shop and reserve the reward for this cashier (D7, steps 2 to 4). */
  async verify(principal: Principal, shopId: string, key: string, body: { code: string }) {
    await this.#limit(LIMITS.rewardVerify({ userId: principal.userId, shopId }));
    const code = normalizeShortCode(body.code);
    return this.db.transaction().execute(async (trx) => {
      const access = await this.authz.requireShop(principal, shopId, 'reward.verify_code', trx);
      const digests =
        code && this.keyring ? this.keyring.digestsFor(access.retailer.id, code, REWARD_CODE_CONTEXT) : [];
      const claimed = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.verify',
        key,
        // Bound by the keyed digest, never the code itself (a six-character code is guessable from a plain hash).
        request: { shopId, code: digests[0]?.digest ?? 'invalid' },
        record: {},
        now: this.clock.now(),
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const prior = await trx
        .selectFrom('reward_collection_attempts')
        .select('id')
        .where('cashier_id', '=', principal.userId)
        .where('operation_key', '=', key)
        .executeTakeFirst();
      if (prior) return this.#attemptView(trx, prior.id, this.clock.now());
      if (claimed.kind === 'replay') throw keyReused();
      if (digests.length === 0) throw codeInvalid();
      const candidate = await trx
        .selectFrom('reward_codes')
        .select(['id', 'reward_id'])
        .where('retailer_id', '=', access.retailer.id)
        .where(
          'code_digest',
          'in',
          digests.map((entry) => entry.digest),
        )
        .where('superseded_at', 'is', null)
        .executeTakeFirst();
      if (!candidate) throw codeInvalid();
      const reward = await readReward(trx, candidate.reward_id, true);
      if (!reward) throw codeInvalid();
      // Under the reward lock, read the code again (P05-11): a replacement or another verification that
      // committed while this one waited has superseded it, and a stale read must not be accepted.
      const found = await trx
        .selectFrom('reward_codes')
        .select(['id', 'expires_at', 'superseded_at'])
        .where('id', '=', candidate.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      // The reward's live attempts too, so that every lock this decision can wait for is held (in the
      // order reward, code, attempts) before the clock is read: a wait for any of them, the code row
      // included, never extends the code's life (P05-06; owner decision 53, P05-17).
      const live = await this.#lockLive(trx, reward.id);
      const now = this.clock.now();
      if (found.superseded_at !== null || found.expires_at.getTime() <= now.getTime()) throw codeInvalid();
      const participating = await trx
        .selectFrom('program_shops')
        .select('shop_id')
        .where('program_id', '=', reward.program_id)
        .where('shop_id', '=', shopId)
        .executeTakeFirst();
      // Another brand's shop or a non-participating shop: the same answer as a wrong code (I6).
      if (!participating) throw codeInvalid();
      this.#requireCollectable(reward, now);
      const holder = await this.#activeAttempt(trx, reward.id, now, live);
      if (holder) {
        if (holder.status === 'handover_review')
          throw conflict('reward_under_review', 'A handover of this reward is being reviewed');
        throw conflict('reward_reserved', 'Another collection of this reward is in progress');
      }
      // The code is single-use: once verified it is spent, whatever happens next (consumed once: the row
      // is locked and was live).
      await trx
        .updateTable('reward_codes')
        .set({ superseded_at: now })
        .where('id', '=', found.id)
        .where('superseded_at', 'is', null)
        .execute();
      const attempt = await trx
        .insertInto('reward_collection_attempts')
        .values({
          retailer_id: reward.retailer_id,
          reward_id: reward.id,
          program_id: reward.program_id,
          shop_id: shopId,
          cashier_id: principal.userId,
          status: 'reserved',
          verified_at: now,
          active_until: reservationEnd(now, deadlineOf(reward)),
          operation_key: key,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await insertAuditEvent(trx, now, {
        action: 'reward.verified',
        actorUserId: principal.userId,
        retailerId: reward.retailer_id,
        shopId,
        details: { rewardId: reward.id, attemptId: attempt.id },
      });
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.verify',
        key,
        record: { attemptId: attempt.id },
      });
      return this.#attemptView(trx, attempt.id, now);
    });
  }

  /**
   * The attempt holding this reward now, after ending (under the reward lock) any whose reservation or
   * QR window has passed: expiry is decided by the clock, never by a worker having run.
   */
  async #activeAttempt(trx: Trx, rewardId: string, now: Date, locked?: Attempt[]) {
    const rows = locked ?? (await this.#lockLive(trx, rewardId));
    for (const row of rows) {
      if (row.status !== 'handover_review' && row.active_until.getTime() <= now.getTime()) {
        await this.#expire(trx, row, now);
        continue;
      }
      return row;
    }
    return null;
  }

  /** Lock the reward's attempts that may still hold it (the reward is locked first). */
  #lockLive(trx: Trx, rewardId: string) {
    return trx
      .selectFrom('reward_collection_attempts')
      .selectAll()
      .where('reward_id', '=', rewardId)
      .where('status', 'in', [...ACTIVE])
      .forUpdate()
      .execute();
  }

  async #expire(trx: Trx, row: { id: string; status: string }, now: Date) {
    await trx
      .updateTable('reward_collection_attempts')
      .set({
        status: 'expired',
        ended_at: now,
        end_reason: row.status === 'qr_issued' ? 'qr_expired' : 'reservation_expired',
      })
      .where('id', '=', row.id)
      .execute();
    await this.#invalidateQrs(trx, row.id, now);
  }

  async #invalidateQrs(trx: Trx, attemptId: string, now: Date) {
    await trx
      .updateTable('reward_collection_qrs')
      .set({ invalidated_at: now })
      .where('attempt_id', '=', attemptId)
      .where('consumed_at', 'is', null)
      .where('invalidated_at', 'is', null)
      .execute();
  }

  /** Load an attempt for its own cashier, authorized at its shop (same 404 for anyone else). */
  async #ownAttempt(principal: Principal, attemptId: string, capability: 'qr.collection.issue', trx?: Trx) {
    const head = await (trx ?? this.db)
      .selectFrom('reward_collection_attempts')
      .select(['id', 'shop_id', 'cashier_id', 'reward_id'])
      .where('id', '=', attemptId)
      .executeTakeFirst();
    if (!head || head.cashier_id !== principal.userId) {
      throw new ApiError(HttpStatus.NOT_FOUND, 'collection_not_found', 'No such collection');
    }
    await this.authz.requireShop(principal, head.shop_id, capability, trx);
    return head;
  }

  /** Issue the collection QR, or a fresh one after it expired unscanned (D8: never past the deadline). */
  async issueQr(principal: Principal, attemptId: string, key: string) {
    return this.db.transaction().execute(async (trx) => {
      const head = await this.#ownAttempt(principal, attemptId, 'qr.collection.issue', trx);
      const claimed = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.qr',
        key,
        request: { attemptId },
        record: { attemptId },
        now: this.clock.now(),
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const reward = (await readReward(trx, head.reward_id, true)) as RewardRow;
      const attempt = await trx
        .selectFrom('reward_collection_attempts')
        .selectAll()
        .where('id', '=', attemptId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const now = this.clock.now();
      // A lost answer cannot show the same QR again (only its digest exists): the view says so, and a
      // new key issues a fresh one, which invalidates it.
      if (claimed.kind === 'replay') return { ...(await this.#attemptView(trx, attemptId, now)), qr: null };
      if (reward.status === 'collected') {
        if (reward.collected_attempt_id === attemptId)
          return { ...(await this.#attemptView(trx, attemptId, now)), qr: null };
        throw conflict('reward_already_collected', 'This reward was already collected');
      }
      this.#requireCollectable(reward, now);
      const live = attempt.status === 'reserved' || attempt.status === 'qr_issued';
      const lapsed = live && attempt.active_until.getTime() <= now.getTime();
      const reopenable =
        attempt.status === 'expired' &&
        (attempt.end_reason === 'qr_expired' || attempt.end_reason === 'reservation_expired');
      if (!live && !reopenable)
        throw conflict('collection_closed', 'This collection was closed; verify the code again');
      if (lapsed || reopenable) {
        // Reissue after expiry: allowed while the reward is still available and nobody else holds it.
        if (lapsed) await this.#expire(trx, attempt, now);
        const holder = await this.#activeAttempt(trx, reward.id, now);
        if (holder) throw conflict('reward_reserved', 'Another collection of this reward is in progress');
      }
      const expiresAt = collectionQrExpiry(now, deadlineOf(reward));
      if (!expiresAt) throw gone('collection_deadline_passed', 'The collection deadline has passed');
      await this.#invalidateQrs(trx, attemptId, now);
      const token = newCollectionToken();
      await trx
        .insertInto('reward_collection_qrs')
        .values({
          retailer_id: reward.retailer_id,
          attempt_id: attemptId,
          reward_id: reward.id,
          token_digest: tokenDigest(token),
          issued_at: now,
          expires_at: expiresAt,
        })
        .execute();
      await trx
        .updateTable('reward_collection_attempts')
        .set({ status: 'qr_issued', active_until: expiresAt, ended_at: null, end_reason: null })
        .where('id', '=', attemptId)
        .execute();
      await insertAuditEvent(trx, now, {
        action: 'reward.collection_qr_issued',
        actorUserId: principal.userId,
        retailerId: reward.retailer_id,
        shopId: head.shop_id,
        details: { rewardId: reward.id, attemptId, reissue: attempt.status !== 'reserved' },
      });
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.qr',
        key,
        record: { attemptId },
      });
      return {
        ...(await this.#attemptView(trx, attemptId, now)),
        qr: { url: collectionUrl(this.webBase, token), expiresAt: expiresAt.toISOString() },
      };
    });
  }

  /** The cashier's view of their attempt (polled while the QR is shown). */
  async status(principal: Principal, attemptId: string) {
    await this.#ownAttempt(principal, attemptId, 'qr.collection.issue');
    return this.#attemptView(this.db, attemptId, this.clock.now());
  }

  /** Cancel a reservation or a live QR; the reward stays available. */
  async cancel(principal: Principal, attemptId: string, key: string) {
    return this.db.transaction().execute(async (trx) => {
      const head = await this.#ownAttempt(principal, attemptId, 'qr.collection.issue', trx);
      await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.cancel',
        key,
        request: { attemptId },
        record: { attemptId },
        now: this.clock.now(),
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      await readReward(trx, head.reward_id, true);
      const attempt = await trx
        .selectFrom('reward_collection_attempts')
        .selectAll()
        .where('id', '=', attemptId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const now = this.clock.now();
      if (attempt.status === 'reserved' || attempt.status === 'qr_issued') {
        await trx
          .updateTable('reward_collection_attempts')
          .set({ status: 'cancelled', ended_at: now, end_reason: 'cancelled' })
          .where('id', '=', attemptId)
          .execute();
        await this.#invalidateQrs(trx, attemptId, now);
        await insertAuditEvent(trx, now, {
          action: 'reward.collection_cancelled',
          actorUserId: principal.userId,
          retailerId: attempt.retailer_id,
          shopId: attempt.shop_id,
          details: { attemptId },
        });
      }
      return this.#attemptView(trx, attemptId, now);
    });
  }

  /**
   * The cashier handed the reward over but the customer left without confirming (D7). Opens an
   * exceptional review and holds the reward against any other attempt. It never records collection:
   * only the customer's confirmation does.
   */
  async reportHandover(principal: Principal, attemptId: string, key: string, body: { note?: string }) {
    return this.db.transaction().execute(async (trx) => {
      const head = await this.#ownAttempt(principal, attemptId, 'qr.collection.issue', trx);
      const claimed = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.handover_report',
        key,
        request: { attemptId, note: body.note ?? null },
        record: { attemptId },
        now: this.clock.now(),
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const reward = (await readReward(trx, head.reward_id, true)) as RewardRow;
      const attempt = await trx
        .selectFrom('reward_collection_attempts')
        .selectAll()
        .where('id', '=', attemptId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const now = this.clock.now();
      if (attempt.status === 'handover_review' || claimed.kind === 'replay')
        return this.#attemptView(trx, attemptId, now);
      if (attempt.status === 'confirmed')
        throw conflict('collection_confirmed', 'The customer already confirmed it');
      const shown =
        attempt.status === 'qr_issued' ||
        (attempt.status === 'expired' && attempt.end_reason === 'qr_expired');
      if (!shown) throw conflict('collection_closed', 'Only a collection whose QR was shown can be reported');
      this.#requireCollectable(reward, now);
      if (attempt.status === 'qr_issued' && attempt.active_until.getTime() <= now.getTime())
        await this.#expire(trx, attempt, now);
      const holder = await this.#activeAttempt(trx, reward.id, now);
      if (holder && holder.id !== attemptId)
        throw conflict('reward_reserved', 'Another collection of this reward is in progress');
      await this.#invalidateQrs(trx, attemptId, now);
      await trx
        .updateTable('reward_collection_attempts')
        .set({
          status: 'handover_review',
          active_until: deadlineOf(reward),
          ended_at: null,
          end_reason: null,
        })
        .where('id', '=', attemptId)
        .execute();
      const opened = await trx
        .insertInto('reward_cases')
        .values({
          retailer_id: reward.retailer_id,
          shop_id: attempt.shop_id,
          reward_id: reward.id,
          customer_id: reward.customer_id,
          kind: 'unconfirmed_handover',
          attempt_id: attemptId,
          status: 'open',
          opened_at: now,
          opened_by: principal.userId,
          note: body.note ?? null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('outbox')
        .values({
          topic: 'loyalty.handover_reported',
          payload: JSON.stringify({ rewardId: reward.id, caseId: opened.id, customerId: reward.customer_id }),
        })
        .execute();
      await insertAuditEvent(trx, now, {
        action: 'reward.handover_reported',
        actorUserId: principal.userId,
        subjectUserId: reward.customer_id,
        retailerId: reward.retailer_id,
        shopId: attempt.shop_id,
        details: { rewardId: reward.id, attemptId, caseId: opened.id },
      });
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.handover_report',
        key,
        record: { attemptId },
      });
      return this.#attemptView(trx, attemptId, now);
    });
  }

  async #attemptView(db: Kysely<Database> | Trx, attemptId: string, now: Date) {
    const attempt = await db
      .selectFrom('reward_collection_attempts')
      .selectAll()
      .where('id', '=', attemptId)
      .executeTakeFirstOrThrow();
    const reward = (await readReward(db, attempt.reward_id)) as RewardRow;
    const qr = await db
      .selectFrom('reward_collection_qrs')
      .select(['expires_at'])
      .where('attempt_id', '=', attemptId)
      .where('consumed_at', 'is', null)
      .where('invalidated_at', 'is', null)
      .executeTakeFirst();
    // Expiry by the clock: a lapsed reservation or QR reads as expired even before anything tidied it.
    const status =
      (attempt.status === 'reserved' || attempt.status === 'qr_issued') &&
      attempt.active_until.getTime() <= now.getTime()
        ? 'expired'
        : attempt.status;
    const deadline = deadlineOf(reward);
    return {
      attemptId: attempt.id,
      status,
      endReason:
        status === 'expired' && !attempt.end_reason
          ? attempt.status === 'qr_issued'
            ? 'qr_expired'
            : 'reservation_expired'
          : attempt.end_reason,
      shopId: attempt.shop_id,
      reward: rewardView(reward),
      collectionDeadline: deadline.toISOString(),
      // A fresh QR is possible while the reward is available and the deadline has not passed.
      canReissue:
        status === 'expired' && attempt.end_reason !== 'cancelled' && stateOf(reward, now) === 'available',
      activeUntil: attempt.active_until.toISOString(),
      qrExpiresAt: status === 'qr_issued' && qr ? qr.expires_at.toISOString() : null,
      confirmedAt: attempt.confirmed_at?.toISOString() ?? null,
      serverTime: now.toISOString(),
    };
  }

  // ---- Customer: preview and confirm --------------------------------------------------------

  async #qrFor(db: Kysely<Database> | Trx, token: string) {
    return db
      .selectFrom('reward_collection_qrs')
      .selectAll()
      .where('token_digest', '=', tokenDigest(token))
      .executeTakeFirst();
  }

  /** What a collection link would confirm, for its own customer only (nothing for anyone else). */
  async preview(principal: Principal, token: string) {
    await this.#limit(LIMITS.collectionConfirm(principal.userId));
    const now = this.clock.now();
    const qr = await this.#qrFor(this.db, token);
    if (!qr) throw collectionInvalid();
    const reward = await readReward(this.db, qr.reward_id);
    if (!reward || reward.customer_id !== principal.userId) throw collectionInvalid();
    const attempt = await this.db
      .selectFrom('reward_collection_attempts as a')
      .innerJoin('shops as s', 's.id', 'a.shop_id')
      .select(['a.status', 'a.cashier_id', 's.name as shop_name'])
      .where('a.id', '=', qr.attempt_id)
      .executeTakeFirstOrThrow();
    const collectedHere = reward.status === 'collected' && reward.collected_attempt_id === qr.attempt_id;
    return {
      state: collectedHere
        ? 'confirmed'
        : reward.status === 'collected'
          ? 'already_collected'
          : qr.invalidated_at || now.getTime() >= qr.expires_at.getTime()
            ? 'expired'
            : stateOf(reward, now) !== 'available'
              ? 'unavailable'
              : 'ready',
      reward: rewardView(reward),
      rewardId: reward.id,
      shop: { name: attempt.shop_name },
      expiresAt: qr.expires_at.toISOString(),
      serverTime: now.toISOString(),
    };
  }

  /**
   * The customer confirms receipt (D7, steps 6 and 7): one transaction under the reward lock records
   * the collection exactly once. The commit instant decides against the QR's expiry. A retry by the
   * same customer after a lost answer returns the committed collection.
   */
  async confirm(principal: Principal, key: string, token: string) {
    await this.#limit(LIMITS.collectionConfirm(principal.userId));
    const digest = tokenDigest(token);
    return this.db.transaction().execute(async (trx) => {
      const claimed = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.confirm',
        key,
        request: { token: digest },
        record: {},
        now: this.clock.now(),
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const head = await this.#qrFor(trx, token);
      if (!head) throw collectionInvalid();
      const reward = await readReward(trx, head.reward_id, true);
      if (!reward || reward.customer_id !== principal.userId) throw collectionInvalid();
      if (reward.status === 'collected') {
        if (reward.collected_attempt_id === head.attempt_id) return this.#collectedView(trx, reward, true);
        throw conflict('reward_already_collected', 'This reward was already collected');
      }
      if (claimed.kind === 'replay') throw keyReused();
      const attempt = await trx
        .selectFrom('reward_collection_attempts')
        .selectAll()
        .where('id', '=', head.attempt_id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const qr = await trx
        .selectFrom('reward_collection_qrs')
        .selectAll()
        .where('id', '=', head.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      // The QR's life is decided at the protected transition, after every lock it needs is held: a
      // confirmation that waited for the reward lock past `expiresAt` is refused (P05-06). A confirmation
      // that already committed is recognized above, before this check, so it replays after expiry.
      const now = this.clock.now();
      if (attempt.cashier_id === principal.userId)
        throw forbidden('The cashier who handed over a reward cannot confirm it');
      if (
        qr.invalidated_at ||
        qr.consumed_at ||
        attempt.status !== 'qr_issued' ||
        now.getTime() >= qr.expires_at.getTime()
      ) {
        throw gone(
          'collection_code_expired',
          'This collection code has expired. Ask the cashier for a new one.',
        );
      }
      this.#requireCollectable(reward, now);
      await this.#collect(trx, now, {
        reward,
        attemptId: attempt.id,
        shopId: attempt.shop_id,
        customerId: principal.userId,
      });
      await trx
        .updateTable('reward_collection_qrs')
        .set({ consumed_at: now })
        .where('id', '=', qr.id)
        .execute();
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.confirm',
        key,
        record: { rewardId: reward.id },
      });
      return this.#collectedView(trx, (await readReward(trx, reward.id)) as RewardRow, false);
    });
  }

  /** Record the collection (the reward's only path to `collected`). The caller holds the reward lock. */
  async #collect(
    trx: Trx,
    now: Date,
    input: { reward: RewardRow; attemptId: string; shopId: string; customerId: string },
  ) {
    await trx
      .updateTable('reward_collection_attempts')
      .set({
        status: 'confirmed',
        confirmed_by: input.customerId,
        confirmed_at: now,
        ended_at: now,
        end_reason: 'customer_confirmed',
      })
      .where('id', '=', input.attemptId)
      .execute();
    await trx
      .updateTable('program_rewards')
      .set({
        status: 'collected',
        paused_at: null,
        collected_at: now,
        collected_shop_id: input.shopId,
        collected_attempt_id: input.attemptId,
      })
      .where('id', '=', input.reward.id)
      .execute();
    await trx
      .updateTable('reward_codes')
      .set({ superseded_at: now })
      .where('reward_id', '=', input.reward.id)
      .where('superseded_at', 'is', null)
      .execute();
    // A refusal complaint still open is settled by the collection itself.
    const open = await trx
      .selectFrom('reward_complaints')
      .select(['id', 'version', 'retailer_id'])
      .where('reward_id', '=', input.reward.id)
      .where('status', 'in', ['open', 'rejected'])
      .forUpdate()
      .executeTakeFirst();
    if (open) {
      await trx
        .updateTable('reward_complaints')
        .set({
          status: 'closed',
          decided_at: now,
          decided_by: null,
          decided_by_role: 'system',
          decision_reason: 'The reward was collected',
          escalation_allowed_until: null,
          version: open.version + 1,
        })
        .where('id', '=', open.id)
        .execute();
      await trx
        .insertInto('complaint_actions')
        .values({
          retailer_id: open.retailer_id,
          complaint_id: open.id,
          kind: 'closed',
          actor_role: 'system',
          actor_user_id: null,
          visible_to_customer: true,
          message: null,
          created_at: now,
        })
        .execute();
    }
    await insertAuditEvent(trx, now, {
      action: 'reward.collected',
      actorUserId: input.customerId,
      subjectUserId: input.customerId,
      retailerId: input.reward.retailer_id,
      shopId: input.shopId,
      details: { rewardId: input.reward.id, attemptId: input.attemptId },
    });
  }

  async #collectedView(db: Kysely<Database> | Trx, reward: RewardRow, replayed: boolean) {
    const shop = reward.collected_shop_id
      ? await db
          .selectFrom('shops')
          .select('name')
          .where('id', '=', reward.collected_shop_id)
          .executeTakeFirst()
      : undefined;
    return {
      state: 'confirmed' as const,
      rewardId: reward.id,
      reward: rewardView(reward),
      collectedAt: reward.collected_at?.toISOString() ?? null,
      shop: { name: shop?.name ?? '' },
      replayed,
    };
  }

  /**
   * The customer answers one cashier's handover report from the reward record (owner decision 52, D4 and
   * P05-07). The answer names the review the customer was shown (`reviewId`, the review case), and only
   * that review: "received" records the collection now, if the reward is still available; "not received"
   * ends the hold and keeps the reward and every complaint right. A retry of a committed answer, under
   * its key or another one, returns what was committed and never touches a newer review; a different
   * answer to a review already closed, or an answer to a review that a manager, a pause or the deadline
   * ended, is refused with the reason (`handover_review_closed`).
   */
  async answerHandover(
    principal: Principal,
    rewardId: string,
    key: string,
    body: { reviewId: string; answer: 'received' | 'not_received' },
  ) {
    const { reviewId, answer } = body;
    return this.db.transaction().execute(async (trx) => {
      const claimed = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.handover_answer',
        key,
        request: { rewardId, reviewId, answer },
        record: {},
        now: this.clock.now(),
      });
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      const reward = await readReward(trx, rewardId, true);
      if (!reward || reward.customer_id !== principal.userId)
        throw new ApiError(HttpStatus.NOT_FOUND, 'reward_not_found', 'No such reward');
      // Lock order (ADR 0021, section 4): the reward, then the attempt, then the case.
      const head = await trx
        .selectFrom('reward_cases')
        .select(['attempt_id'])
        .where('id', '=', reviewId)
        .where('reward_id', '=', rewardId)
        .where('customer_id', '=', principal.userId)
        .where('kind', '=', 'unconfirmed_handover')
        .executeTakeFirst();
      if (!head?.attempt_id) throw reviewNotFound();
      const attempt = await trx
        .selectFrom('reward_collection_attempts')
        .selectAll()
        .where('id', '=', head.attempt_id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const review = await trx
        .selectFrom('reward_cases')
        .selectAll()
        .where('id', '=', reviewId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const now = this.clock.now();
      const committed = answer === 'received' ? 'customer_confirmed' : 'customer_denied';
      if (review.status === 'resolved') {
        // The same answer already committed (a lost response, a double press): its result, unchanged.
        if (review.outcome === committed)
          return this.#answerView(
            trx,
            (await readReward(trx, rewardId)) as RewardRow,
            reviewId,
            answer,
            true,
          );
        throw new ApiError(HttpStatus.CONFLICT, 'handover_review_closed', 'This handover review is closed', {
          details: { outcome: review.outcome },
        });
      }
      // A replay always finds its review resolved; reaching here under a replayed key is impossible.
      if (claimed.kind === 'replay') throw keyReused();
      if (attempt.status !== 'handover_review')
        throw new ApiError(HttpStatus.CONFLICT, 'handover_review_closed', 'This handover review is closed', {
          details: { outcome: attempt.end_reason },
        });
      if (answer === 'received') {
        // Only an available reward is collected: never a paused or expired one (P05-05), whatever path.
        this.#requireCollectable(reward, now);
        await this.#collect(trx, now, {
          reward,
          attemptId: attempt.id,
          shopId: attempt.shop_id,
          customerId: principal.userId,
        });
      } else {
        await trx
          .updateTable('reward_collection_attempts')
          .set({ status: 'review_closed', ended_at: now, end_reason: 'customer_denied' })
          .where('id', '=', attempt.id)
          .execute();
      }
      await trx
        .updateTable('reward_cases')
        .set({ status: 'resolved', outcome: committed, resolved_at: now })
        .where('id', '=', reviewId)
        .execute();
      await insertAuditEvent(trx, now, {
        action: 'reward.handover_answered',
        actorUserId: principal.userId,
        subjectUserId: principal.userId,
        retailerId: reward.retailer_id,
        shopId: attempt.shop_id,
        details: { rewardId, attemptId: attempt.id, caseId: reviewId, answer },
      });
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'rewards.handover_answer',
        key,
        record: { rewardId, reviewId, answer },
      });
      return this.#answerView(trx, (await readReward(trx, rewardId)) as RewardRow, reviewId, answer, false);
    });
  }

  async #answerView(
    db: Kysely<Database> | Trx,
    reward: RewardRow,
    reviewId: string,
    answer: 'received' | 'not_received',
    replayed: boolean,
  ) {
    if (answer === 'received') return { ...(await this.#collectedView(db, reward, replayed)), reviewId };
    return {
      state: 'released' as const,
      rewardId: reward.id,
      reviewId,
      reward: rewardView(reward),
      replayed,
    };
  }
}

const reviewNotFound = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'handover_review_not_found', 'No such handover review');
