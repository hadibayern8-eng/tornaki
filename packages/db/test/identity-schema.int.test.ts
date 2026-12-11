import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FAKE_IDENTITY_ISSUER,
  SYNTHETIC_PERSONAS,
  SYNTHETIC_PHONES,
  SYNTHETIC_TENANTS,
} from '../src/fixtures.js';
import { appliedVersions, migrate, readMigrations } from '../src/migrate.js';
import { seed } from '../src/maintenance.js';
import {
  MIGRATIONS_DIR,
  SEEDS_DIR,
  dropSchema,
  resetTestDatabase,
  testPool,
} from '../../../tests/support/integration.js';

/** Database-enforced identity and tenancy invariants of 0002_identity, on real PostgreSQL. */
const pool = testPool(6);
const A = SYNTHETIC_TENANTS.retailerA;
const B = SYNTHETIC_TENANTS.retailerB;
const customer1 = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const customer2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
const cashierA = SYNTHETIC_PERSONAS['synthetic-cashier-a'].userId;

async function rejects(sql: string, params: unknown[], constraint: string): Promise<void> {
  await expect(pool.query(sql, params)).rejects.toMatchObject({ constraint });
}

const insertPhone =
  'INSERT INTO verified_phones (user_id, e164, verified_via, verified_at) VALUES ($1, $2, $3, now())';
const insertAssignment =
  'INSERT INTO role_assignments (user_id, role, retailer_id, shop_id, granted_at) VALUES ($1, $2, $3, $4, now())';

beforeEach(async () => {
  await resetTestDatabase(pool);
});

afterAll(async () => {
  await pool.end();
});

describe('0002_identity on a populated phase 00 database', () => {
  it('applies forward over 0001 data without touching it', async () => {
    await dropSchema(pool);
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-legacy-'));
    await copyFile(join(MIGRATIONS_DIR, '0001_foundation.sql'), join(dir, '0001_foundation.sql'));
    await migrate(pool, dir);
    await pool.query(
      await (
        await import('node:fs/promises')
      ).readFile(join(SEEDS_DIR, '0001_synthetic_tenants.sql'), 'utf8'),
    );
    await pool.query("INSERT INTO jobs (kind, payload) VALUES ('synthetic.legacy', '{}')");
    const before = await pool.query(
      'SELECT (SELECT count(*) FROM shops)::int AS shops, (SELECT count(*) FROM jobs)::int AS jobs',
    );

    const result = await migrate(pool, MIGRATIONS_DIR);
    expect(result.applied).toEqual(
      (await readMigrations(MIGRATIONS_DIR)).slice(1).map((file) => file.version),
    );
    const after = await pool.query(
      'SELECT (SELECT count(*) FROM shops)::int AS shops, (SELECT count(*) FROM jobs)::int AS jobs',
    );
    expect(after.rows).toEqual(before.rows);
    // A 0001-era release keeps reading: its required version is still applied.
    expect(await appliedVersions(pool)).toContain('0001_foundation');
    await seed(pool, SEEDS_DIR, 'test');
    await seed(pool, SEEDS_DIR, 'test');
  });
});

describe('0003_auth_hardening on a populated 0002 database', () => {
  it('applies forward over phase 01 data without rewriting it', async () => {
    await dropSchema(pool);
    const dir = await mkdtemp(join(tmpdir(), 'tornaki-0002-'));
    for (const name of ['0001_foundation.sql', '0002_identity.sql']) {
      await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
    }
    await migrate(pool, dir);
    await seed(pool, SEEDS_DIR, 'test');
    // Rows as the earlier release wrote them: an unkeyed challenge and a rotated session.
    await pool.query(
      `INSERT INTO phone_challenges (purpose, e164, code_digest, max_attempts, created_at, expires_at)
       VALUES ('sign_in', '+12025550101', repeat('a', 64), 5, now(), now() + interval '10 minutes')`,
    );
    await pool.query(
      `INSERT INTO sessions (user_id, client_kind, access_token_digest, access_expires_at, refresh_token_digest,
         previous_refresh_digest, created_at, authenticated_at, idle_expires_at, expires_at)
       VALUES ($1, 'mobile', repeat('b', 64), now(), repeat('c', 64), repeat('d', 64), now(), now(),
         now() + interval '7 days', now() + interval '30 days')`,
      [customer1],
    );

    // Later migrations (0004 onwards) apply too; this test checks what 0003 did to 0002 rows.
    expect((await migrate(pool, MIGRATIONS_DIR)).applied[0]).toBe('0003_auth_hardening');
    const { rows } = await pool.query(
      `SELECT (SELECT code_key_id FROM phone_challenges) AS key_id,
              (SELECT previous_refresh_digest FROM sessions) AS previous,
              (SELECT count(*)::int FROM retired_refresh_tokens) AS retired,
              (SELECT count(*)::int FROM mfa_backup_code_redemptions) AS spent`,
    );
    expect(rows[0]).toEqual({ key_id: null, previous: 'd'.repeat(64), retired: 0, spent: 0 });
    // The phase 01 release's required version is still applied, so it keeps serving after a rollback.
    expect(await appliedVersions(pool)).toContain('0002_identity');
    await seed(pool, SEEDS_DIR, 'test');
  });

  it('enforces the new tables’ constraints', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO sessions (user_id, client_kind, access_token_digest, access_expires_at, refresh_token_digest,
         created_at, authenticated_at, idle_expires_at, expires_at)
       VALUES ($1, 'mobile', repeat('e', 64), now(), repeat('f', 64), now(), now(),
         now() + interval '7 days', now() + interval '30 days') RETURNING id`,
      [customer1],
    );
    const sessionId = rows[0]?.id;
    const insertRetired =
      'INSERT INTO retired_refresh_tokens (token_digest, session_id, retired_at, expires_at) VALUES ($1, $2, $3, $4)';
    await pool.query(insertRetired, [
      '1'.repeat(64),
      sessionId,
      '2026-12-11T00:00:00Z',
      '2027-01-10T00:00:00Z',
    ]);
    await rejects(
      insertRetired,
      ['1'.repeat(64), sessionId, '2026-12-11T00:00:00Z', '2027-01-10T00:00:00Z'],
      'retired_refresh_tokens_pkey',
    );
    await rejects(
      insertRetired,
      ['2'.repeat(64), sessionId, '2026-12-11T00:00:00Z', '2026-12-10T00:00:00Z'],
      'retired_refresh_tokens_window_check',
    );
    await expect(
      pool.query(insertRetired, ['short', sessionId, '2026-12-11T00:00:00Z', '2027-01-10T00:00:00Z']),
    ).rejects.toMatchObject({ code: '23514' });

    const insertSpent =
      'INSERT INTO mfa_backup_code_redemptions (user_id, code_digest, redeemed_at) VALUES ($1, $2, now())';
    await pool.query(insertSpent, [customer1, '3'.repeat(64)]);
    await rejects(insertSpent, [customer1, '3'.repeat(64)], 'mfa_backup_code_redemptions_pkey');
    await pool.query(insertSpent, [customer2, '3'.repeat(64)]);

    await expect(
      pool.query(
        `INSERT INTO phone_challenges (purpose, e164, code_digest, code_key_id, max_attempts, created_at, expires_at)
         VALUES ('sign_in', '+12025550101', repeat('a', 64), 'Not Valid!', 5, now(), now() + interval '1 minute')`,
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('synthetic identity fixtures', () => {
  it('match SYNTHETIC_PERSONAS and SYNTHETIC_PHONES exactly', async () => {
    const { rows: identities } = await pool.query<{ subject: string; user_id: string; method: string }>(
      'SELECT subject, user_id, method FROM linked_identities WHERE issuer = $1 ORDER BY subject',
      [FAKE_IDENTITY_ISSUER],
    );
    const expected: { subject: string; user_id: string | null; method: string }[] = Object.entries(
      SYNTHETIC_PERSONAS,
    )
      .filter(([, persona]) => persona.userId !== null)
      .map(([subject, persona]) => ({ subject, user_id: persona.userId, method: persona.method }));
    expected.push({
      subject: `phone:${SYNTHETIC_PHONES.phoneCustomer.e164}`,
      user_id: SYNTHETIC_PHONES.phoneCustomer.userId,
      method: 'phone',
    });
    expect(identities).toEqual(expected.sort((a, b) => a.subject.localeCompare(b.subject)));

    const { rows: assignments } = await pool.query<{
      user_id: string;
      role: string;
      retailer_id: string;
      shop_id: string | null;
    }>(
      "SELECT user_id, role, retailer_id, shop_id FROM role_assignments WHERE status = 'active' ORDER BY id",
    );
    const expectedAssignments = Object.values(SYNTHETIC_PERSONAS).flatMap((persona) =>
      persona.assignments.map((a) => ({
        user_id: persona.userId,
        role: a.role,
        retailer_id: a.retailerId,
        shop_id: a.shopId,
      })),
    );
    expect(assignments).toEqual(expectedAssignments);

    const { rows: phones } = await pool.query(
      "SELECT user_id, e164 FROM verified_phones WHERE status = 'active' ORDER BY e164",
    );
    expect(phones).toEqual([
      { user_id: SYNTHETIC_PHONES.phoneCustomer.userId, e164: SYNTHETIC_PHONES.phoneCustomer.e164 },
      { user_id: SYNTHETIC_PHONES.customer2.userId, e164: SYNTHETIC_PHONES.customer2.e164 },
    ]);
    const { rows: users } = await pool.query('SELECT count(*)::int AS n FROM users WHERE NOT is_synthetic');
    expect(users[0]).toEqual({ n: 0 });
  });
});

describe('verified phone constraints', () => {
  it('allow one active identity per normalized number, and reuse after release', async () => {
    await rejects(
      insertPhone,
      [customer1, SYNTHETIC_PHONES.customer2.e164, 'whatsapp_code'],
      'verified_phones_active_number_key',
    );
    await pool.query(
      "UPDATE verified_phones SET status = 'released', released_at = now(), release_reason = 'user_released' WHERE e164 = $1",
      [SYNTHETIC_PHONES.customer2.e164],
    );
    await pool.query(insertPhone, [customer1, SYNTHETIC_PHONES.customer2.e164, 'whatsapp_code']);
  });

  it('allow one active number per user', async () => {
    await rejects(
      insertPhone,
      [customer2, '+12025550199', 'whatsapp_code'],
      'verified_phones_active_user_key',
    );
  });

  it.each(['+961 3 123456', '9613123456', '+0961', '+96131234567890123'])(
    'refuse the non-E.164 value %j',
    async (value) => {
      await expect(pool.query(insertPhone, [customer1, value, 'whatsapp_code'])).rejects.toMatchObject({
        code: '23514',
      });
    },
  );

  it('let exactly one of two concurrent transactions claim a number', async () => {
    const results = await Promise.allSettled([
      pool.query(insertPhone, [customer1, '+12025550177', 'whatsapp_code']),
      pool.query(insertPhone, [cashierA, '+12025550177', 'whatsapp_code']),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { constraint: 'verified_phones_active_number_key' },
    });
  });
});

describe('identity mapping constraints', () => {
  const insertIdentity =
    'INSERT INTO linked_identities (user_id, method, issuer, subject, linked_at) VALUES ($1, $2, $3, $4, now())';

  it('map one provider issuer and subject to one active user', async () => {
    await rejects(
      insertIdentity,
      [customer2, 'google', FAKE_IDENTITY_ISSUER, 'synthetic-customer-1'],
      'linked_identities_issuer_subject_key',
    );
    await pool.query(
      "UPDATE linked_identities SET unlinked_at = now() WHERE subject = 'synthetic-customer-1'",
    );
    await pool.query(insertIdentity, [customer2, 'google', FAKE_IDENTITY_ISSUER, 'synthetic-customer-1']);
  });

  it('accept only the four business-flow sign-in methods', async () => {
    await expect(
      pool.query(insertIdentity, [customer1, 'password', FAKE_IDENTITY_ISSUER, 'x']),
    ).rejects.toMatchObject({
      code: '23514',
    });
  });
});

describe('role assignment constraints', () => {
  it('keep a shop assignment inside the shop’s own retailer', async () => {
    await rejects(
      insertAssignment,
      [customer1, 'cashier', B.id, A.brands.cedarCup.shops.one.id],
      'role_assignments_shop_fkey',
    );
  });

  it('allow one active role per user and shop', async () => {
    await rejects(
      insertAssignment,
      [cashierA, 'manager', A.id, A.brands.cedarCup.shops.one.id],
      'role_assignments_active_shop_key',
    );
  });

  it('allow one active owner per retailer, and scope owner and shop roles correctly', async () => {
    await rejects(insertAssignment, [customer1, 'owner', A.id, null], 'role_assignments_active_owner_key');
    await rejects(
      insertAssignment,
      [customer1, 'owner', A.id, A.brands.cedarCup.shops.one.id],
      'role_assignments_scope_check',
    );
    await rejects(insertAssignment, [customer1, 'cashier', A.id, null], 'role_assignments_scope_check');
  });

  it('require a reason and time for revocation', async () => {
    await expect(
      pool.query(
        "UPDATE role_assignments SET status = 'revoked' WHERE id = '00000000-0000-4000-8000-0000000e0003'",
      ),
    ).rejects.toMatchObject({ constraint: 'role_assignments_revoke_state_check' });
  });
});

describe('session constraints', () => {
  it('keep the selected shift shop inside its retailer', async () => {
    await expect(
      pool.query(
        `INSERT INTO sessions (user_id, client_kind, access_token_digest, access_expires_at, refresh_token_digest,
           created_at, authenticated_at, idle_expires_at, expires_at, active_retailer_id, active_shop_id)
         VALUES ($1, 'mobile', repeat('a', 64), now(), repeat('b', 64), now(), now(), now() + interval '1 day',
           now() + interval '2 days', $2, $3)`,
        [cashierA, B.id, A.brands.cedarCup.shops.one.id],
      ),
    ).rejects.toMatchObject({ constraint: 'sessions_active_shop_fkey' });
  });
});
