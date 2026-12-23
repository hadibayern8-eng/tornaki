import { HttpStatus } from '@nestjs/common';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { FlagChangeRequest, PageQuery } from '@tornaki/contracts';
import type { Database, FlagStateName } from '@tornaki/db';
import {
  FLAG_CATALOG,
  activatable,
  catalogEntry,
  flagReason,
  validScope,
  type AppEnvironment,
  type FlagScopeKind,
  type PlatformCapability,
} from '@tornaki/domain';
import type { Clock } from '@tornaki/platform';
import { writeAudit } from '../audit.js';
import type { Principal } from '../auth/session.service.js';
import { claimOperation, completeOperation } from '../checkout/operations.js';
import { ApiError, invalidRequest } from '../errors.js';
import { cursorAnchor, pageOf } from '../pagination.js';
import type { PlatformAuthorizationService } from './platform-authorization.service.js';

type Trx = Transaction<Database>;

const flagUnknown = () => new ApiError(HttpStatus.NOT_FOUND, 'flag_unknown', 'No such feature flag');
const scopeUnknown = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'flag_scope_unknown', 'No such scope for a feature flag');
const HISTORY_LIST = 'flag-changes';

export interface FlagRowView {
  scopeKind: FlagScopeKind;
  scopeRef: string;
  /** The retailer's name for a retailer scope (platform staff only). */
  scopeLabel: string | null;
  state: FlagStateName;
  version: number;
  updatedAt: string;
}

export interface FlagChangeView {
  id: string;
  key: string;
  scopeKind: FlagScopeKind;
  scopeRef: string;
  previousState: FlagStateName;
  newState: FlagStateName;
  previousVersion: number;
  newVersion: number;
  actor: { id: string; displayName: string | null };
  reason: string;
  occurredAt: string;
  correlationId: string;
}

/**
 * Feature-flag administration (owner decisions 58, D6, and 59, D14; business-flow revision R26;
 * docs/decisions/0022, section 3.4). Reads need `platform.flags.read`, changes `platform.flags.manage`; both
 * are held by active platform administrators only and need an MFA-verified session. A change is one
 * transaction: the actor's staff rows and session (rechecked), the operation claim, the scope row
 * `FOR UPDATE`, the version check, the validation, the row, its immutable history row, one audit event and
 * the operation record, committed together or not at all.
 */
export class FlagsService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly clock: Clock,
    private readonly platform: PlatformAuthorizationService,
    private readonly environment: AppEnvironment,
  ) {}

  /** The platform check, auditing a missing MFA as a denial too (FLG-01). */
  async #require(principal: Principal, capability: PlatformCapability, trx?: Trx) {
    try {
      return await this.platform.require(principal, capability, trx);
    } catch (error) {
      const code = (error as ApiError).getResponse?.() as { code?: string } | undefined;
      if (code?.code === 'mfa_required')
        await writeAudit(this.db, this.clock, {
          action: 'platform.access_denied',
          actorUserId: principal.userId,
          details: { capability, reason: 'mfa_required' },
        });
      throw error;
    }
  }

  async list(principal: Principal) {
    await this.#require(principal, 'platform.flags.read');
    const rows = await this.db
      .selectFrom('feature_flags as f')
      .leftJoin('retailers as r', 'r.id', 'f.retailer_id')
      .select([
        'f.key',
        'f.scope_kind',
        'f.scope_ref',
        'f.state',
        'f.version',
        'f.updated_at',
        'r.legal_name',
      ])
      .orderBy('f.key')
      .orderBy('f.scope_kind')
      .orderBy('f.scope_ref')
      .execute();
    const markets = await this.db
      .selectFrom('markets')
      .select('country_code')
      .orderBy('country_code')
      .execute();
    return {
      environment: this.environment,
      scopes: {
        markets: markets.map((market) => market.country_code),
        plans: ['basic', 'growth', 'platinum'],
      },
      flags: FLAG_CATALOG.map((entry) => ({
        key: entry.key,
        feature: entry.feature,
        gate: entry.gate,
        gateReason: entry.gateReason,
        environments: entry.environments ?? null,
        activatable: activatable(entry.key, this.environment),
        rows: rows
          .filter((row) => row.key === entry.key)
          .map((row): FlagRowView => ({
            scopeKind: row.scope_kind,
            scopeRef: row.scope_ref,
            scopeLabel: row.legal_name ?? null,
            state: row.state,
            version: Number(row.version),
            updatedAt: row.updated_at.toISOString(),
          })),
      })),
    };
  }

  async history(principal: Principal, key: string, query: PageQuery & { cursor?: string }) {
    await this.#require(principal, 'platform.flags.read');
    if (!catalogEntry(key)) throw flagUnknown();
    const anchorId = cursorAnchor(query.cursor, HISTORY_LIST);
    let anchor: { occurred_at: Date; id: string } | undefined;
    if (anchorId) {
      anchor = await this.db
        .selectFrom('feature_flag_changes')
        .select(['occurred_at', 'id'])
        .where('id', '=', anchorId)
        .where('key', '=', key)
        .executeTakeFirst();
      if (!anchor) throw invalidRequest('Unknown cursor');
    }
    const rows = await this.db
      .selectFrom('feature_flag_changes as c')
      .innerJoin('users as u', 'u.id', 'c.actor_user_id')
      .select([
        'c.id',
        'c.key',
        'c.scope_kind',
        'c.scope_ref',
        'c.previous_state',
        'c.new_state',
        'c.previous_version',
        'c.new_version',
        'c.reason',
        'c.occurred_at',
        'c.correlation_id',
        'u.id as actor_id',
        'u.display_name',
      ])
      .where('c.key', '=', key)
      .$if(anchor !== undefined, (qb) =>
        qb.where(sql<boolean>`(c.occurred_at, c.id) < (${anchor?.occurred_at}, ${anchor?.id}::uuid)`),
      )
      .orderBy('c.occurred_at', 'desc')
      .orderBy('c.id', 'desc')
      .limit(query.limit + 1)
      .execute();
    const page = pageOf(rows, query, HISTORY_LIST);
    return {
      changes: page.rows.map((row): FlagChangeView => ({
        id: row.id,
        key: row.key,
        scopeKind: row.scope_kind,
        scopeRef: row.scope_ref,
        previousState: row.previous_state,
        newState: row.new_state,
        previousVersion: Number(row.previous_version),
        newVersion: Number(row.new_version),
        actor: { id: row.actor_id, displayName: row.display_name },
        reason: row.reason,
        occurredAt: row.occurred_at.toISOString(),
        correlationId: row.correlation_id,
      })),
      nextCursor: page.nextCursor,
    };
  }

  async change(
    principal: Principal,
    target: { key: string; scopeKind: string; scopeRef: string },
    operationKey: string,
    correlationId: string,
    input: FlagChangeRequest,
  ): Promise<{ flag: FlagRowView & { key: string }; change: FlagChangeView }> {
    return this.db.transaction().execute(async (trx) => {
      // 1. The command prefix: the actor's staff rows and MFA session, locked and rechecked here.
      await this.#require(principal, 'platform.flags.manage', trx);
      const { key, scopeKind, scopeRef } = target;
      if (!catalogEntry(key)) throw flagUnknown();
      if (!validScope(scopeKind, scopeRef)) throw scopeUnknown();
      if (scopeKind === 'market') {
        const market = await trx
          .selectFrom('markets')
          .select('country_code')
          .where('country_code', '=', scopeRef)
          .executeTakeFirst();
        if (!market) throw scopeUnknown();
      }
      if (scopeKind === 'retailer') {
        const retailer = await trx
          .selectFrom('retailers')
          .select('id')
          .where('id', '=', scopeRef)
          .executeTakeFirst();
        if (!retailer) throw scopeUnknown();
      }
      const claimed = await claimOperation(trx, {
        actorUserId: principal.userId,
        command: 'platform.flag_change',
        key: operationKey,
        request: { key, scopeKind, scopeRef, body: input },
        record: {},
        now: this.clock.now(),
      });
      // A replay answers with the change it recorded (identifiers only are kept in the record).
      if (claimed.kind === 'replay') return this.#recorded(trx, String(claimed.body.changeId));

      // 2. The scope row, created as `inherit` at version 0 if absent, then locked.
      const created = this.clock.now();
      await trx
        .insertInto('feature_flags')
        .values({
          key,
          scope_kind: scopeKind,
          scope_ref: scopeRef,
          state: 'inherit',
          version: 0,
          created_at: created,
          updated_at: created,
        })
        .onConflict((conflict) => conflict.columns(['key', 'scope_kind', 'scope_ref']).doNothing())
        .execute();
      const row = await trx
        .selectFrom('feature_flags')
        .select(['id', 'state', 'version'])
        .where('key', '=', key)
        .where('scope_kind', '=', scopeKind)
        .where('scope_ref', '=', scopeRef)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const now = this.clock.now(); // after the locks
      const version = Number(row.version);

      // 3. The version check, then 4. the validation.
      if (version !== input.expectedVersion)
        throw new ApiError(HttpStatus.CONFLICT, 'flag_version_stale', 'This flag changed since it was read', {
          details: { currentVersion: version, currentState: row.state },
        });
      if (input.state === 'on' && !activatable(key, this.environment))
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'flag_not_activatable',
          'This feature is not authorized to be switched on',
        );
      const reason = flagReason(input.reason);
      if (reason === null)
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'reason_required',
          'Give a reason of 10 to 500 characters',
        );
      if (row.state === input.state)
        throw new ApiError(HttpStatus.CONFLICT, 'flag_unchanged', 'The flag already has this state', {
          details: { currentVersion: version, currentState: row.state },
        });

      // 5. The row, 6. its history row, 7. the audit event and the operation record.
      await trx
        .updateTable('feature_flags')
        .set({ state: input.state, version: version + 1, updated_at: now, updated_by: principal.userId })
        .where('id', '=', row.id)
        .execute();
      const change = await trx
        .insertInto('feature_flag_changes')
        .values({
          flag_id: row.id,
          key,
          scope_kind: scopeKind,
          scope_ref: scopeRef,
          previous_state: row.state,
          new_state: input.state,
          previous_version: version,
          new_version: version + 1,
          actor_user_id: principal.userId,
          reason,
          operation_key: operationKey,
          correlation_id: correlationId,
          occurred_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await writeAudit(trx, this.clock, {
        action: 'platform_flag.changed',
        actorUserId: principal.userId,
        retailerId: scopeKind === 'retailer' ? scopeRef : null,
        details: {
          changeId: change.id,
          key,
          scopeKind,
          scopeRef,
          from: row.state,
          to: input.state,
          version: version + 1,
          correlationId,
        },
      });
      await completeOperation(trx, {
        actorUserId: principal.userId,
        command: 'platform.flag_change',
        key: operationKey,
        record: { changeId: change.id },
      });
      return this.#recorded(trx, change.id);
    });
  }

  /** A change and the flag row as that change left it. */
  async #recorded(
    trx: Trx,
    changeId: string,
  ): Promise<{ flag: FlagRowView & { key: string }; change: FlagChangeView }> {
    const row = await trx
      .selectFrom('feature_flag_changes as c')
      .innerJoin('users as u', 'u.id', 'c.actor_user_id')
      .leftJoin('retailers as r', (join) =>
        join.on(sql<boolean>`c.scope_kind = 'retailer' AND r.id::text = c.scope_ref`),
      )
      .selectAll('c')
      .select(['u.display_name', 'r.legal_name'])
      .where('c.id', '=', changeId)
      .executeTakeFirstOrThrow();
    return {
      flag: {
        key: row.key,
        scopeKind: row.scope_kind,
        scopeRef: row.scope_ref,
        scopeLabel: row.legal_name ?? null,
        state: row.new_state,
        version: Number(row.new_version),
        updatedAt: row.occurred_at.toISOString(),
      },
      change: {
        id: row.id,
        key: row.key,
        scopeKind: row.scope_kind,
        scopeRef: row.scope_ref,
        previousState: row.previous_state,
        newState: row.new_state,
        previousVersion: Number(row.previous_version),
        newVersion: Number(row.new_version),
        actor: { id: row.actor_user_id, displayName: row.display_name },
        reason: row.reason,
        occurredAt: row.occurred_at.toISOString(),
        correlationId: row.correlation_id,
      },
    };
  }
}
