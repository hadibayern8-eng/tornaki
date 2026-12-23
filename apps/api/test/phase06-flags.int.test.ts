import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { SYNTHETIC_PERSONAS } from '@tornaki/db';
import { resolveFlag, type FlagRow } from '@tornaki/domain';
import type { Principal } from '../src/auth/session.service.js';
import { FlagsService } from '../src/platform/flags.service.js';
import { PlatformAuthorizationService } from '../src/platform/platform-authorization.service.js';
import {
  A,
  CASHIER_A,
  CUSTOMER_1,
  MANAGER_A,
  OWNER_A,
  code,
  createCheckoutHarness,
  errorBody,
} from './support/checkout-harness.js';

/**
 * FLG-01 to FLG-05 (owner decisions 58, D6, and 59, D14; revision R26; docs/decisions/0022, section 3.4),
 * against the real services and PostgreSQL with a fake clock. Synthetic data only.
 */
const t = createCheckoutHarness(12);
const { db, h } = t;
const ADMIN = SYNTHETIC_PERSONAS['synthetic-platform-admin'].userId;
const ADMIN_2 = '00000000-0000-4000-8000-0000000d00f2';
const FAKE = 'proximity.fake_adapter';
const BLOCKED = 'proximity.background_alerts';
const REASON = 'Enable the fake adapter for the synthetic pilot';
let flags: FlagsService;
let keyCounter = 0;
const opKey = () => `flag-op-${process.pid}-${(keyCounter += 1)}`;

beforeEach(async () => {
  await t.reset();
  flags = new FlagsService(db, h.clock, new PlatformAuthorizationService(db, h.clock, h.sessions), 'test');
});

afterAll(async () => {
  await t.pool.end();
});

const counts = async () => {
  const one = async (table: 'feature_flags' | 'feature_flag_changes') =>
    Number((await db.selectFrom(table).select(db.fn.countAll().as('n')).executeTakeFirstOrThrow()).n);
  const audits = await db
    .selectFrom('audit_events')
    .select(['action', db.fn.countAll().as('n')])
    .where('action', 'in', ['platform_flag.changed', 'platform.access_denied'])
    .groupBy('action')
    .execute();
  const records = await db
    .selectFrom('idempotency_records')
    .select(db.fn.countAll().as('n'))
    .where('command', '=', 'platform.flag_change')
    .executeTakeFirstOrThrow();
  return {
    flags: await one('feature_flags'),
    changes: await one('feature_flag_changes'),
    changedEvents: Number(audits.find((row) => row.action === 'platform_flag.changed')?.n ?? 0),
    denials: Number(audits.find((row) => row.action === 'platform.access_denied')?.n ?? 0),
    records: Number(records.n),
  };
};

const change = (
  principal: Principal,
  body: { state: 'on' | 'off' | 'inherit'; expectedVersion: number; reason?: string },
  target: { key?: string; scopeKind?: string; scopeRef?: string } = {},
  key = opKey(),
) =>
  flags.change(
    principal,
    {
      key: target.key ?? FAKE,
      scopeKind: target.scopeKind ?? 'global',
      scopeRef: target.scopeRef ?? 'global',
    },
    key,
    'correlation-test-1',
    body,
  );

async function secondAdmin() {
  await db
    .insertInto('users')
    .values({ id: ADMIN_2, display_name: 'Synthetic Platform Admin 2', is_synthetic: true })
    .execute();
  await db
    .insertInto('platform_staff_assignments')
    .values({ user_id: ADMIN_2, role: 'platform_admin', granted_by: ADMIN, granted_at: h.clock.now() })
    .execute();
}

describe('FLG-01: only an active platform administrator with MFA', () => {
  it('the administrator with MFA changes a flag; every other actor is refused, audited, and changes nothing', async () => {
    const before = await counts();
    const others: [string, string][] = [
      ['reviewer', SYNTHETIC_PERSONAS['synthetic-reviewer'].userId],
      ['moderator', SYNTHETIC_PERSONAS['synthetic-moderator'].userId],
      ['finance operator', SYNTHETIC_PERSONAS['synthetic-finance-operator'].userId],
      ['finance approver', SYNTHETIC_PERSONAS['synthetic-finance-approver'].userId],
      ['support agent', SYNTHETIC_PERSONAS['synthetic-support'].userId],
      ['retailer owner', OWNER_A],
      ['manager', MANAGER_A],
      ['cashier', CASHIER_A],
      ['customer', CUSTOMER_1],
    ];
    for (const [who, userId] of others) {
      const principal = await t.sessionFor(userId, true);
      expect({
        who,
        change: await code(change(principal, { state: 'on', expectedVersion: 0, reason: REASON })),
      }).toEqual({
        who,
        change: 'forbidden',
      });
      expect({ who, list: await code(flags.list(principal)) }).toEqual({ who, list: 'forbidden' });
      expect({ who, history: await code(flags.history(principal, FAKE, { limit: 20 })) }).toEqual({
        who,
        history: 'forbidden',
      });
    }
    const withoutMfa = await t.sessionFor(ADMIN, false);
    expect(await code(change(withoutMfa, { state: 'on', expectedVersion: 0, reason: REASON }))).toBe(
      'mfa_required',
    );
    expect(await code(flags.list(withoutMfa))).toBe('mfa_required');
    const after = await counts();
    expect(after).toEqual({ ...before, denials: before.denials + others.length * 3 + 2 });
    const mfaDenials = await db
      .selectFrom('audit_events')
      .select('details')
      .where('action', '=', 'platform.access_denied')
      .where('actor_user_id', '=', ADMIN)
      .execute();
    expect(mfaDenials.map((row) => row.details)).toEqual([
      { capability: 'platform.flags.manage', reason: 'mfa_required' },
      { capability: 'platform.flags.read', reason: 'mfa_required' },
    ]);
    // The administrator with MFA succeeds, and reads.
    const admin = await t.sessionFor(ADMIN, true);
    const result = await change(admin, { state: 'on', expectedVersion: 0, reason: `  ${REASON}  ` });
    expect(result.flag).toMatchObject({
      key: FAKE,
      scopeKind: 'global',
      scopeRef: 'global',
      state: 'on',
      version: 1,
    });
    expect(result.change).toMatchObject({
      previousState: 'inherit',
      newState: 'on',
      previousVersion: 0,
      newVersion: 1,
      reason: REASON,
    });
    expect(result.change.correlationId).toBe('correlation-test-1');
    expect((await flags.list(admin)).flags.find((flag) => flag.key === FAKE)?.rows).toEqual([
      expect.objectContaining({ scopeKind: 'global', scopeRef: 'global', state: 'on', version: 1 }),
    ]);
  });

  it('a revoked administrator is refused, also when the revocation commits while the change waits', async () => {
    await secondAdmin();
    const admin = await t.sessionFor(ADMIN, true);
    const other = await t.sessionFor(ADMIN_2, true);
    // Revoked before the request.
    await db
      .updateTable('platform_staff_assignments')
      .set({
        status: 'revoked',
        revoked_at: h.clock.now(),
        revoked_by: ADMIN,
        revoke_reason: 'Left the team',
      })
      .where('user_id', '=', ADMIN_2)
      .execute();
    expect(await code(change(other, { state: 'on', expectedVersion: 0, reason: REASON }))).toBe('forbidden');
    // Revoked while the change waits on the staff row (the revocation holds it FOR UPDATE).
    const release = await t.hold(
      `UPDATE platform_staff_assignments SET status = 'revoked', revoked_at = now(), revoked_by = $2, revoke_reason = 'Revoked mid-request'
        WHERE user_id = $1 AND status = 'active'`,
      [ADMIN, ADMIN_2],
    );
    const pending = code(change(admin, { state: 'on', expectedVersion: 0, reason: REASON }));
    await t.blocked(1);
    await release();
    expect(await pending).toBe('forbidden');
    expect(await counts()).toMatchObject({ flags: 0, changes: 0, changedEvents: 0, records: 0 });
  });

  it('a suspended (disabled) administrator account or a revoked session cannot change anything', async () => {
    const admin = await t.sessionFor(ADMIN, true);
    await db
      .updateTable('users')
      .set({ status: 'disabled', disabled_at: h.clock.now() })
      .where('id', '=', ADMIN)
      .execute();
    expect(await code(change(admin, { state: 'on', expectedVersion: 0, reason: REASON }))).toBe(
      'unauthenticated',
    );
    await db
      .updateTable('users')
      .set({ status: 'active', disabled_at: null })
      .where('id', '=', ADMIN)
      .execute();
    const revoked = await t.sessionFor(ADMIN, true);
    await db
      .updateTable('sessions')
      .set({ revoked_at: h.clock.now(), revoke_reason: 'sign_out' })
      .where('id', '=', revoked.sessionId)
      .execute();
    expect(await code(change(revoked, { state: 'on', expectedVersion: 0, reason: REASON }))).toBe(
      'unauthenticated',
    );
    expect(await counts()).toMatchObject({ flags: 0, changes: 0, changedEvents: 0 });
  });
});

describe('FLG-02: the change contract', () => {
  it('refuses a missing or short reason, unknown keys and scopes, an unchanged state and a blocked key, writing nothing', async () => {
    const admin = await t.sessionFor(ADMIN, true);
    const refusals: [string, () => Promise<unknown>][] = [
      ['reason_required', () => change(admin, { state: 'on', expectedVersion: 0 })],
      ['reason_required', () => change(admin, { state: 'on', expectedVersion: 0, reason: '           ' })],
      ['reason_required', () => change(admin, { state: 'on', expectedVersion: 0, reason: ' too short ' })],
      ['reason_required', () => change(admin, { state: 'on', expectedVersion: 0, reason: 'x'.repeat(501) })],
      [
        'flag_unknown',
        () => change(admin, { state: 'on', expectedVersion: 0, reason: REASON }, { key: 'not.in_catalog' }),
      ],
      [
        'flag_scope_unknown',
        () =>
          change(
            admin,
            { state: 'on', expectedVersion: 0, reason: REASON },
            { scopeKind: 'shop', scopeRef: A.id },
          ),
      ],
      [
        'flag_scope_unknown',
        () =>
          change(
            admin,
            { state: 'on', expectedVersion: 0, reason: REASON },
            { scopeKind: 'market', scopeRef: 'ZZ' },
          ),
      ],
      [
        'flag_scope_unknown',
        () =>
          change(
            admin,
            { state: 'on', expectedVersion: 0, reason: REASON },
            { scopeKind: 'plan', scopeRef: 'gold' },
          ),
      ],
      [
        'flag_scope_unknown',
        () =>
          change(
            admin,
            { state: 'on', expectedVersion: 0, reason: REASON },
            { scopeKind: 'retailer', scopeRef: '00000000-0000-4000-8000-0000000000ff' },
          ),
      ],
      [
        'flag_scope_unknown',
        () =>
          change(
            admin,
            { state: 'on', expectedVersion: 0, reason: REASON },
            { scopeKind: 'global', scopeRef: 'LB' },
          ),
      ],
      [
        'flag_not_activatable',
        () => change(admin, { state: 'on', expectedVersion: 0, reason: REASON }, { key: BLOCKED }),
      ],
      ['flag_unchanged', () => change(admin, { state: 'inherit', expectedVersion: 0, reason: REASON })],
    ];
    for (const [expected, attempt] of refusals) expect(await code(attempt())).toBe(expected);
    expect(await counts()).toMatchObject({ flags: 0, changes: 0, changedEvents: 0, records: 0 });
    // A blocked key may still be set off explicitly (narrowing is always allowed), at market scope.
    const off = await change(
      admin,
      { state: 'off', expectedVersion: 0, reason: 'Explicitly off for Lebanon' },
      { key: BLOCKED, scopeKind: 'market', scopeRef: 'LB' },
    );
    expect(off.flag.state).toBe('off');
    const unchanged = await errorBody(
      change(
        admin,
        { state: 'off', expectedVersion: 1, reason: REASON },
        { key: BLOCKED, scopeKind: 'market', scopeRef: 'LB' },
      ),
    );
    expect(unchanged).toMatchObject({
      code: 'flag_unchanged',
      details: { currentVersion: 1, currentState: 'off' },
    });
  });
});

describe('FLG-03: concurrency and idempotency', () => {
  it('a stale version changes nothing and says what is current', async () => {
    const admin = await t.sessionFor(ADMIN, true);
    await change(admin, { state: 'on', expectedVersion: 0, reason: REASON });
    expect(
      await errorBody(change(admin, { state: 'off', expectedVersion: 0, reason: 'Turn it off again now' })),
    ).toMatchObject({
      code: 'flag_version_stale',
      details: { currentVersion: 1, currentState: 'on' },
    });
    expect(await counts()).toMatchObject({ flags: 1, changes: 1, changedEvents: 1, records: 1 });
  });

  it('two administrators with the same expected version: exactly one change, the other is stale', async () => {
    await secondAdmin();
    const one = await t.sessionFor(ADMIN, true);
    const two = await t.sessionFor(ADMIN_2, true);
    await change(one, { state: 'on', expectedVersion: 0, reason: REASON });
    const release = await t.hold(`SELECT id FROM feature_flags WHERE key = $1 FOR UPDATE`, [FAKE]);
    const first = change(one, {
      state: 'off',
      expectedVersion: 1,
      reason: 'Administrator one turns it off',
    }).then(
      () => 'ok',
      (error) => (error as { getResponse(): { code: string } }).getResponse().code,
    );
    const second = change(two, {
      state: 'off',
      expectedVersion: 1,
      reason: 'Administrator two turns it off',
    }).then(
      () => 'ok',
      (error) => (error as { getResponse(): { code: string } }).getResponse().code,
    );
    await t.blocked(2);
    await release();
    expect([await first, await second].sort()).toEqual(['flag_version_stale', 'ok']);
    expect(await counts()).toMatchObject({ flags: 1, changes: 2, changedEvents: 2, records: 2 });
    const versions = await db
      .selectFrom('feature_flag_changes')
      .select(['new_version', 'actor_user_id'])
      .orderBy('new_version')
      .execute();
    expect(versions.map((row) => row.new_version)).toEqual(['1', '2']);
  });

  it('a replay returns the stored result once; the same key with another body is refused', async () => {
    const admin = await t.sessionFor(ADMIN, true);
    const key = opKey();
    const first = await change(admin, { state: 'on', expectedVersion: 0, reason: REASON }, {}, key);
    const replay = await change(admin, { state: 'on', expectedVersion: 0, reason: REASON }, {}, key);
    expect(replay).toEqual(first);
    expect(await code(change(admin, { state: 'off', expectedVersion: 1, reason: REASON }, {}, key))).toBe(
      'idempotency_key_reused',
    );
    expect(await counts()).toMatchObject({ flags: 1, changes: 1, changedEvents: 1, records: 1 });
    // A replay after the role was revoked is refused, not answered.
    await db
      .updateTable('platform_staff_assignments')
      .set({ status: 'revoked', revoked_at: h.clock.now(), revoked_by: ADMIN, revoke_reason: 'Gone' })
      .where('user_id', '=', ADMIN)
      .execute();
    expect(await code(change(admin, { state: 'on', expectedVersion: 0, reason: REASON }, {}, key))).toBe(
      'forbidden',
    );
  });

  it('commits the row, its history, one audit event and the operation record together', async () => {
    const admin = await t.sessionFor(ADMIN, true);
    const result = await change(
      admin,
      { state: 'on', expectedVersion: 0, reason: REASON },
      { scopeKind: 'retailer', scopeRef: A.id },
    );
    const audit = await db
      .selectFrom('audit_events')
      .select(['retailer_id', 'details'])
      .where('action', '=', 'platform_flag.changed')
      .execute();
    expect(audit).toEqual([
      {
        retailer_id: A.id,
        details: {
          changeId: result.change.id,
          key: FAKE,
          scopeKind: 'retailer',
          scopeRef: A.id,
          from: 'inherit',
          to: 'on',
          version: 1,
          correlationId: 'correlation-test-1',
        },
      },
    ]);
    const record = await db
      .selectFrom('idempotency_records')
      .select('response_body')
      .where('command', '=', 'platform.flag_change')
      .executeTakeFirstOrThrow();
    expect(record.response_body).toEqual({ changeId: result.change.id });
  });
});

describe('FLG-04: resolution, rollback and history', () => {
  it('resolves the narrowest explicit state; a rollback is a new change; history pages newest first', async () => {
    const admin = await t.sessionFor(ADMIN, true);
    await change(admin, { state: 'on', expectedVersion: 0, reason: 'Global on for the pilot' });
    await change(
      admin,
      { state: 'off', expectedVersion: 0, reason: 'Retailer A stays off' },
      { scopeKind: 'retailer', scopeRef: A.id },
    );
    await change(
      admin,
      { state: 'off', expectedVersion: 0, reason: 'Lebanon stays off for now' },
      { scopeKind: 'market', scopeRef: 'LB' },
    );
    await change(
      admin,
      { state: 'on', expectedVersion: 0, reason: 'Growth plan on for the pilot' },
      { scopeKind: 'plan', scopeRef: 'growth' },
    );
    const rows: FlagRow[] = (
      await db.selectFrom('feature_flags').selectAll().where('key', '=', FAKE).execute()
    ).map((row) => ({
      scopeKind: row.scope_kind,
      scopeRef: row.scope_ref,
      state: row.state,
      version: Number(row.version),
    }));
    expect(resolveFlag(FAKE, rows, { market: 'LB', plan: 'growth', retailerId: A.id }, 'test')).toMatchObject(
      { enabled: false, decidedBy: { scopeKind: 'retailer' } },
    );
    expect(resolveFlag(FAKE, rows, { market: 'LB', plan: 'growth', retailerId: null }, 'test')).toMatchObject(
      { enabled: true, decidedBy: { scopeKind: 'plan' } },
    );
    expect(resolveFlag(FAKE, rows, { market: 'LB', plan: 'basic' }, 'test')).toMatchObject({
      enabled: false,
      decidedBy: { scopeKind: 'market' },
    });
    expect(resolveFlag(FAKE, rows, { market: 'AE', plan: 'basic' }, 'test')).toMatchObject({
      enabled: true,
      decidedBy: { scopeKind: 'global' },
    });
    // Rollback of the global change: a new audited change back to inherit; history is never edited.
    h.clock.advance(60_000);
    await change(admin, {
      state: 'inherit',
      expectedVersion: 1,
      reason: 'Roll back the global pilot change',
    });
    const pages: string[][] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await flags.history(admin, FAKE, { limit: 2, ...(cursor ? { cursor } : {}) });
      pages.push(page.changes.map((entry) => `${entry.scopeKind}:${entry.previousState}->${entry.newState}`));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect(pages.flat()).toHaveLength(5);
    expect(pages[0]?.[0]).toBe('global:on->inherit');
    expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
    // A cursor of another key's history is refused.
    expect(
      await code(flags.history(admin, 'discovery.foreground', { limit: 2, cursor: cursor as string })),
    ).toBe('invalid_request');
    expect(await code(flags.history(admin, 'not.in_catalog', { limit: 2 }))).toBe('flag_unknown');
    for (const statement of [
      `UPDATE feature_flag_changes SET reason = 'Edited later on'`,
      `DELETE FROM feature_flag_changes`,
      `TRUNCATE feature_flag_changes`,
    ]) {
      const refused = await sql
        .raw(statement)
        .execute(db)
        .then(
          () => 'ok',
          (error: { constraint?: string }) => error.constraint,
        );
      expect({ statement, refused }).toEqual({ statement, refused: 'feature_flag_changes_append_only' });
    }
  });
});

describe('FLG-05: a flag never activates what is not authorized', () => {
  it('a blocked key written on directly in the database still resolves off; real background geofencing is unavailable', async () => {
    const now = h.clock.now();
    await db.transaction().execute(async (trx) => {
      const row = await trx
        .insertInto('feature_flags')
        .values({
          key: BLOCKED,
          scope_kind: 'global',
          scope_ref: 'global',
          state: 'inherit',
          version: 0,
          created_at: now,
          updated_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx
        .updateTable('feature_flags')
        .set({ state: 'on', version: 1, updated_at: now, updated_by: ADMIN })
        .where('id', '=', row.id)
        .execute();
      await trx
        .insertInto('feature_flag_changes')
        .values({
          flag_id: row.id,
          key: BLOCKED,
          scope_kind: 'global',
          scope_ref: 'global',
          previous_state: 'inherit',
          new_state: 'on',
          previous_version: 0,
          new_version: 1,
          actor_user_id: ADMIN,
          reason: 'Direct database write',
          operation_key: 'direct-db-write',
          correlation_id: 'direct-db-write',
          occurred_at: now,
        })
        .execute();
    });
    const rows: FlagRow[] = (
      await db.selectFrom('feature_flags').selectAll().where('key', '=', BLOCKED).execute()
    ).map((row) => ({
      scopeKind: row.scope_kind,
      scopeRef: row.scope_ref,
      state: row.state,
      version: Number(row.version),
    }));
    expect(rows[0]?.state).toBe('on');
    for (const env of ['local', 'test', 'staging', 'production'] as const)
      expect(resolveFlag(BLOCKED, rows, { market: 'LB', plan: 'platinum', retailerId: A.id }, env)).toEqual({
        enabled: false,
        reason: 'blocked',
      });
    // The API refuses to set it on, and the console marks it not activatable.
    const admin = await t.sessionFor(ADMIN, true);
    expect(
      await code(
        change(
          admin,
          { state: 'on', expectedVersion: 0, reason: REASON },
          { key: BLOCKED, scopeKind: 'market', scopeRef: 'LB' },
        ),
      ),
    ).toBe('flag_not_activatable');
    expect((await flags.list(admin)).flags.find((flag) => flag.key === BLOCKED)).toMatchObject({
      gate: 'blocked',
      activatable: false,
    });
    // In production even the fake adapter cannot be set on.
    const production = new FlagsService(
      db,
      h.clock,
      new PlatformAuthorizationService(db, h.clock, h.sessions),
      'production',
    );
    expect(
      await code(
        production.change(
          admin,
          { key: FAKE, scopeKind: 'global', scopeRef: 'global' },
          opKey(),
          'correlation-prod',
          {
            state: 'on',
            expectedVersion: 0,
            reason: REASON,
          },
        ),
      ),
    ).toBe('flag_not_activatable');
  });
});
