import { createHash } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { DeviceRegistrationRequest } from '@tornaki/contracts';
import type { Database, DetachReason } from '@tornaki/db';
import {
  canonicalTimeZone,
  registrationOutcome,
  selectCustomerZone,
  tokenStateAfter,
  type RegistrationContent,
  type StaleReason,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal, SessionService } from '../auth/session.service.js';
import { ApiError, isUniqueViolation, rateLimited, unauthenticated } from '../errors.js';
import { LIMITS, type PostgresRateLimiter } from '../rate-limit.js';
import { bumpEligibility, lockCustomerMessaging, lockCustomersMessaging } from './anchor.js';

type Trx = Transaction<Database>;

/** The answer to a registration. The push token is never part of it. */
export interface DeviceView {
  installationId: string;
  stale: boolean;
  /** Why nothing changed; null when not stale. */
  staleReason: StaleReason | null;
  /** The request's own sequence; the installation's highest one only for `sequence_behind`. */
  registrationSequence: number;
  /** What happened to the reported zone: stored, refused as invalid, not sent, or ignored (stale). */
  zone: 'accepted' | 'invalid' | 'absent' | 'ignored';
  binding: {
    id: string;
    platform: 'android' | 'ios';
    tokenState: 'none' | 'active' | 'invalid';
    tokenGeneration: number;
    osPermission: 'granted' | 'denied' | 'unknown' | 'unavailable';
    timeZone: string | null;
    language: 'en' | 'ar' | null;
    attachedAt: string;
    lastSeenAt: string;
  } | null;
}

const tokenDigest = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

/** A registration found another account's binding appear after it read the owners: start again. */
class OwnersChanged extends Error {}

const MAX_ATTEMPTS = 4;

/**
 * Detach a session's attached bindings in the caller's transaction (sign-out, 0022 section 7.9 case 8). The
 * session row is already locked by the caller (its revocation); this takes the customer's anchor next.
 * Other session-ending paths (revoke-all, refresh replay, expiry) leave bindings attached but unusable:
 * a binding is deliverable only while its session is active, which the engine rechecks at every lease.
 */
export async function detachSessionDevices(
  trx: Trx,
  clock: Clock,
  input: { sessionId: string; customerId: string; reason: Extract<DetachReason, 'sign_out'> },
): Promise<number> {
  const attached = await trx
    .selectFrom('device_bindings')
    .select('id')
    .where('session_id', '=', input.sessionId)
    .where('detached_at', 'is', null)
    .execute();
  if (attached.length === 0) return 0;
  await lockCustomerMessaging(trx, input.customerId, clock.now());
  const locked = await trx
    .selectFrom('device_bindings')
    .select(['id', 'installation_id'])
    .where('session_id', '=', input.sessionId)
    .where('detached_at', 'is', null)
    .orderBy('id')
    .forUpdate()
    .execute();
  const now = clock.now();
  for (const binding of locked) {
    await trx
      .updateTable('device_bindings')
      .set({ detached_at: now, detach_reason: input.reason, updated_at: now })
      .where('id', '=', binding.id)
      .execute();
    await writeAudit(trx, clock, {
      action: 'device_binding.detached',
      actorUserId: input.customerId,
      subjectUserId: input.customerId,
      details: { bindingId: binding.id, reason: input.reason },
    });
  }
  if (locked.length > 0) await bumpEligibility(trx, input.customerId, now);
  return locked.length;
}

/**
 * Device registration and removal (owner decision 61, D11 and section 9 of the assignment; docs/decisions/0022,
 * section 7.9; decision 59 for zones). Only the customer's own app session registers, for itself: the
 * customer, session and retailer are never taken from the request.
 */
export class DevicesService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly sessions: SessionService,
    private readonly limiter: PostgresRateLimiter,
  ) {}

  async register(principal: Principal, input: DeviceRegistrationRequest): Promise<DeviceView> {
    if (principal.clientKind !== 'mobile')
      throw new ApiError(
        HttpStatus.FORBIDDEN,
        'device_registration_requires_app',
        'Only the Tornaki app registers a device',
      );
    const decision = await this.limiter.consume(LIMITS.deviceRegistration(principal.userId));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);

    const digest = input.pushToken ? tokenDigest(input.pushToken) : null;
    const reportedZone = input.timeZone === undefined ? null : canonicalTimeZone(input.timeZone);
    const zoneOutcome: DeviceView['zone'] =
      input.timeZone === undefined ? 'absent' : reportedZone ? 'accepted' : 'invalid';
    const content: RegistrationContent = {
      platform: input.platform,
      tokenDigest: digest,
      osPermission: input.osPermission,
      // Contents compare what would be stored: an invalid zone is never stored, so it is "none".
      timeZone: reportedZone,
      language: input.language ?? null,
      appVersion: input.appVersion,
    };

    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.db
          .transaction()
          .execute((trx) => this.#register(trx, principal, input, digest, content, zoneOutcome));
      } catch (error) {
        // Two first registrations of one installation or token can both find nothing attached; the unique keys
        // let one commit, and the other starts again and finds it. Never more than a few rounds.
        // The database's own sequence guard can also see a concurrent first registration commit first.
        const guard = error as { code?: string; constraint?: string };
        const retry =
          error instanceof OwnersChanged ||
          isUniqueViolation(error, 'device_bindings_installation_attached_key') ||
          isUniqueViolation(error, 'device_bindings_token_active_key') ||
          (guard?.code === '23514' && guard.constraint === 'device_bindings_sequence_rises');
        if (!retry || attempt >= MAX_ATTEMPTS) throw error;
      }
    }
  }

  async #register(
    trx: Trx,
    principal: Principal,
    input: DeviceRegistrationRequest,
    digest: string | null,
    content: RegistrationContent,
    zoneOutcome: DeviceView['zone'],
  ): Promise<DeviceView> {
    // The command prefix: the acting session, then the anchors.
    if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
    // One registration per installation at a time, from reading its sessions to storing the outcome: without
    // it, a newer session could register and sign out between this one's reads and its insert, unseen by both.
    // Then one registration per push token at a time, for the same reason: the same token can arrive from two
    // installations (P06-13). Only registrations take these locks, at most one of each, always the installation
    // before the token and both between the session and the anchors, so they cannot wait in a circle.
    await this.#oneAtATime(trx, `device-installation:${input.installationId}`);
    if (digest !== null) await this.#oneAtATime(trx, `device-token:${digest}`);
    const related = () =>
      trx
        .selectFrom('device_bindings')
        .select(['id', 'customer_id'])
        .where('detached_at', 'is', null)
        .where((eb) =>
          digest === null
            ? eb('installation_id', '=', input.installationId)
            : eb.or([eb('installation_id', '=', input.installationId), eb('push_token_digest', '=', digest)]),
        );
    const owners = new Set([principal.userId, ...(await related().execute()).map((row) => row.customer_id)]);
    await lockCustomersMessaging(trx, [...owners], this.clock.now());
    const locked = await related().orderBy('id').forUpdate().execute();
    if (locked.some((row) => !owners.has(row.customer_id))) throw new OwnersChanged();
    const bindings = locked.length
      ? await trx
          .selectFrom('device_bindings')
          .selectAll()
          .where(
            'id',
            'in',
            locked.map((row) => row.id),
          )
          .execute()
      : [];
    const attached = bindings.find((row) => row.installation_id === input.installationId) ?? null;
    const recorded = await this.#recordedSessions(trx, input.installationId, digest);
    const acting = await trx
      .selectFrom('sessions')
      .select(['created_at', 'expires_at'])
      .where('id', '=', principal.sessionId)
      .executeTakeFirstOrThrow();
    // After the locks and the reads. The session may have reached its end while this waited, and housekeeping
    // may then have deleted what it needed to know: it registers nothing any more.
    const now = this.clock.now();
    if (acting.expires_at <= now) throw unauthenticated();
    const highWaterMark = recorded.reduce<number | null>(
      (highest, row) =>
        row.installation_seq === null ? highest : Math.max(highest ?? 0, Number(row.installation_seq)),
      null,
    );

    const outcome = registrationOutcome({
      customerId: principal.userId,
      sessionId: principal.sessionId,
      startedAt: acting.created_at.getTime(),
      others: recorded
        .filter((row) => row.session_id !== principal.sessionId)
        .map((row) => ({ customerId: row.customer_id, startedAt: row.created_at.getTime() })),
      registrationSequence: input.registrationSequence,
      content,
      highWaterMark,
      attached: attached
        ? {
            id: attached.id,
            customerId: attached.customer_id,
            sessionId: attached.session_id,
            registrationSequence: Number(attached.registration_seq),
            content: {
              platform: attached.platform,
              tokenDigest: attached.push_token_digest,
              osPermission: attached.os_permission,
              timeZone: attached.reported_time_zone,
              language: attached.reported_language,
              appVersion: attached.app_version,
            },
          }
        : null,
    });

    if (outcome.kind === 'stale')
      return {
        installationId: input.installationId,
        stale: true,
        staleReason: outcome.reason,
        // A superseded session learns nothing about the installation's newer owner, not even its number.
        registrationSequence:
          outcome.reason === 'superseded'
            ? input.registrationSequence
            : Math.max(highWaterMark ?? 0, input.registrationSequence),
        zone: 'ignored',
        binding: null,
      };
    if (outcome.kind === 'replay') return this.#view(trx, outcome.bindingId, zoneOutcome);

    const reportedZone = content.timeZone;
    // Customers whose marketing eligibility changed (an attachment, a detachment, a token or permission).
    const affected = new Set<string>();
    const detach = async (bindingId: string, owner: string, reason: DetachReason) => {
      await trx
        .updateTable('device_bindings')
        .set({ detached_at: now, detach_reason: reason, updated_at: now })
        .where('id', '=', bindingId)
        .where('detached_at', 'is', null)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'device_binding.detached',
        actorUserId: principal.userId,
        subjectUserId: owner,
        details: { bindingId, reason },
      });
      affected.add(owner);
    };

    let bindingId: string;
    if (outcome.kind === 'update') {
      // An update is only ever decided for the installation's attached binding.
      const current = bindings.find((row) => row.id === outcome.bindingId);
      if (!current) throw new OwnersChanged();
      // The token now on another attached binding moves here (a reinstall that kept its token).
      for (const other of bindings)
        if (other.id !== current.id && digest !== null && other.push_token_digest === digest)
          await detach(other.id, other.customer_id, 'token_moved');
      const state = tokenStateAfter({
        previous: current.token_state,
        tokenChanged: outcome.tokenChanged,
        hasToken: digest !== null,
      });
      await trx
        .updateTable('device_bindings')
        .set({
          registration_seq: input.registrationSequence,
          push_token: input.pushToken ?? null,
          push_token_digest: digest,
          token_generation: Number(current.token_generation) + (outcome.tokenChanged ? 1 : 0),
          token_state: state,
          os_permission: input.osPermission,
          ...(reportedZone ? { reported_time_zone: reportedZone, reported_at: now } : {}),
          ...(input.language ? { reported_language: input.language } : {}),
          app_version: input.appVersion,
          last_seen_at: now,
          updated_at: now,
        })
        .where('id', '=', current.id)
        .execute();
      bindingId = current.id;
      if (
        outcome.tokenChanged ||
        state !== current.token_state ||
        input.osPermission !== current.os_permission
      )
        affected.add(principal.userId);
    } else {
      if (outcome.detach && attached) await detach(attached.id, attached.customer_id, outcome.detach.reason);
      for (const other of bindings)
        if (other.id !== attached?.id && digest !== null && other.push_token_digest === digest)
          await detach(other.id, other.customer_id, 'token_moved');
      const inserted = await trx
        .insertInto('device_bindings')
        .values({
          customer_id: principal.userId,
          installation_id: input.installationId,
          session_id: principal.sessionId,
          platform: input.platform,
          registration_seq: input.registrationSequence,
          push_token: input.pushToken ?? null,
          push_token_digest: digest,
          token_generation: digest === null ? 0 : 1,
          token_state: digest === null ? 'none' : 'active',
          os_permission: input.osPermission,
          reported_time_zone: reportedZone,
          reported_at: reportedZone ? now : null,
          reported_language: input.language ?? null,
          app_version: input.appVersion,
          attached_at: now,
          last_seen_at: now,
          updated_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      bindingId = inserted.id;
      affected.add(principal.userId);
      await writeAudit(trx, this.clock, {
        action: 'device_binding.attached',
        actorUserId: principal.userId,
        subjectUserId: principal.userId,
        details: { bindingId, platform: input.platform, hasToken: digest !== null },
      });
    }

    for (const customerId of [...affected].sort()) await bumpEligibility(trx, customerId, now);
    await this.#profileZone(trx, principal.userId, input.language ?? null, now);
    return this.#view(trx, bindingId, zoneOutcome);
  }

  /** Held to the end of the transaction. */
  async #oneAtATime(trx: Trx, name: string): Promise<void> {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${name}, 0))`.execute(trx);
  }

  /**
   * Every session recorded with this installation or this push token, now or earlier (P06-10, P06-13): the
   * bindings of either, attached or detached, and the sessions whose binding has since replaced the token.
   * One statement, so one snapshot: a token being replaced meanwhile is found in one place or the other.
   */
  async #recordedSessions(trx: Trx, installationId: string, digest: string | null) {
    const { rows } = await sql<{
      session_id: string;
      customer_id: string;
      created_at: Date;
      /** The registration sequence, for this installation's own bindings only. */
      installation_seq: string | null;
    }>`
      SELECT s.id AS session_id, s.user_id AS customer_id, s.created_at, held.installation_seq
        FROM (SELECT session_id, registration_seq AS installation_seq
                FROM device_bindings WHERE installation_id = ${installationId}
              UNION ALL
              SELECT session_id, NULL FROM device_bindings WHERE push_token_digest = ${digest}::text
              UNION ALL
              SELECT session_id, NULL FROM device_token_history WHERE token_digest = ${digest}::text) held
        JOIN sessions s ON s.id = held.session_id`.execute(trx);
    return rows;
  }

  /**
   * The authoritative customer zone (decision 59, D3 and D4; 0022, section 8.2): the newest valid report of an
   * attached app binding seen in the last 30 days, otherwise the zone already established. Server time only.
   * The engine (checkpoint 5) applies a change from the customer's next exposure day.
   */
  async #profileZone(trx: Trx, customerId: string, language: 'en' | 'ar' | null, now: Date): Promise<void> {
    const profile = await trx
      .selectFrom('customer_messaging_profiles')
      .select(['time_zone', 'time_zone_source', 'time_zone_observed_at', 'language'])
      .where('customer_id', '=', customerId)
      .executeTakeFirstOrThrow();
    const reports = await trx
      .selectFrom('device_bindings')
      .select(['id', 'platform', 'reported_time_zone', 'reported_at'])
      .where('customer_id', '=', customerId)
      .where('detached_at', 'is', null)
      .where('reported_at', 'is not', null)
      .execute();
    const established =
      profile.time_zone && profile.time_zone_source && profile.time_zone_observed_at
        ? {
            zone: profile.time_zone,
            source: profile.time_zone_source,
            observedAt: profile.time_zone_observed_at,
          }
        : null;
    const selected = selectCustomerZone({
      now,
      reports: reports.map((row) => ({
        bindingId: row.id,
        platform: row.platform,
        attached: true,
        zone: row.reported_time_zone,
        observedAt: row.reported_at,
      })),
      established,
    });
    const zoneChanged =
      selected !== null &&
      (selected.zone !== profile.time_zone ||
        selected.source !== profile.time_zone_source ||
        selected.observedAt?.getTime() !== profile.time_zone_observed_at?.getTime());
    const languageChanged = language !== null && language !== profile.language;
    if (!zoneChanged && !languageChanged) return;
    await trx
      .updateTable('customer_messaging_profiles')
      .set({
        ...(zoneChanged && selected
          ? {
              time_zone: selected.zone,
              time_zone_source: selected.source,
              time_zone_observed_at: selected.observedAt ?? now,
            }
          : {}),
        ...(languageChanged ? { language } : {}),
        updated_at: sql`greatest(updated_at, ${now}::timestamptz)`,
      })
      .where('customer_id', '=', customerId)
      .execute();
  }

  async #view(trx: Trx, bindingId: string, zone: DeviceView['zone']): Promise<DeviceView> {
    const row = await trx
      .selectFrom('device_bindings')
      .select([
        'id',
        'installation_id',
        'registration_seq',
        'platform',
        'token_state',
        'token_generation',
        'os_permission',
        'reported_time_zone',
        'reported_language',
        'attached_at',
        'last_seen_at',
      ])
      .where('id', '=', bindingId)
      .executeTakeFirstOrThrow();
    return {
      installationId: row.installation_id,
      stale: false,
      staleReason: null,
      registrationSequence: Number(row.registration_seq),
      zone,
      binding: {
        id: row.id,
        platform: row.platform,
        tokenState: row.token_state,
        tokenGeneration: Number(row.token_generation),
        osPermission: row.os_permission,
        timeZone: row.reported_time_zone,
        language: row.reported_language,
        attachedAt: row.attached_at.toISOString(),
        lastSeenAt: row.last_seen_at.toISOString(),
      },
    };
  }

  /**
   * DELETE /v1/me/devices/{installationId}: detach this session's own binding of the installation. Another
   * account's or another session's binding is never touched (a delayed request from an earlier session or
   * account cannot remove a newer one). Consent and the customer's other devices are unchanged. Idempotent.
   */
  async remove(principal: Principal, installationId: string): Promise<void> {
    const decision = await this.limiter.consume(LIMITS.deviceRegistration(principal.userId));
    if (!decision.allowed) throw rateLimited(decision.retryAfterSeconds);
    await this.db.transaction().execute(async (trx) => {
      if (!(await this.sessions.lockActive(trx, principal.sessionId))) throw unauthenticated();
      await lockCustomerMessaging(trx, principal.userId, this.clock.now());
      const binding = await trx
        .selectFrom('device_bindings')
        .select('id')
        .where('installation_id', '=', installationId)
        .where('customer_id', '=', principal.userId)
        .where('session_id', '=', principal.sessionId)
        .where('detached_at', 'is', null)
        .forUpdate()
        .executeTakeFirst();
      if (!binding) return;
      const now = this.clock.now();
      await trx
        .updateTable('device_bindings')
        .set({ detached_at: now, detach_reason: 'device_removed', updated_at: now })
        .where('id', '=', binding.id)
        .execute();
      await writeAudit(trx, this.clock, {
        action: 'device_binding.detached',
        actorUserId: principal.userId,
        subjectUserId: principal.userId,
        details: { bindingId: binding.id, reason: 'device_removed' },
      });
      await bumpEligibility(trx, principal.userId, now);
    });
  }
}
