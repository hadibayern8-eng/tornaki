import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, SYNTHETIC_PERSONAS } from '@tornaki/db';
import { FakeClock } from '@tornaki/platform';
import { RETENTION, runHousekeeping } from '../src/housekeeping.js';
import { resetTestDatabase, testPool } from '../../../tests/support/integration.js';

const pool = testPool();
const db = createDb(pool);
const user = SYNTHETIC_PERSONAS['synthetic-customer-1'].userId;
const DAY = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  await resetTestDatabase(pool);
});

afterAll(async () => {
  await pool.end();
});

async function insertSession(digestChar: string, createdAt: Date, expiresAt: Date, revokedAt: Date | null) {
  await pool.query(
    `INSERT INTO sessions (user_id, client_kind, access_token_digest, access_expires_at, refresh_token_digest,
       created_at, authenticated_at, idle_expires_at, expires_at, revoked_at, revoke_reason)
     VALUES ($1, 'mobile', repeat($2, 64), $3, repeat($4, 64), $3, $3, $5, $5, $6, $7)`,
    [
      user,
      digestChar,
      createdAt,
      digestChar.toUpperCase(),
      expiresAt,
      revokedAt,
      revokedAt ? 'sign_out' : null,
    ],
  );
}

describe('identity housekeeping', () => {
  it('deletes only expired counters, old challenges and long-ended sessions', async () => {
    const clock = new FakeClock('2026-12-10T12:00:00Z');
    const now = clock.now().getTime();
    const at = (offsetMs: number) => new Date(now + offsetMs);

    await pool.query(
      `INSERT INTO rate_limit_counters (bucket, window_start, window_end, hits) VALUES
         ('old', $1, $2, 3), ('current', $3, $4, 1)`,
      [at(-3 * DAY), at(-RETENTION.rateLimitCountersMs - 1000), at(-60_000), at(60_000)],
    );
    await pool.query(
      `INSERT INTO phone_challenges (purpose, e164, code_digest, max_attempts, created_at, expires_at) VALUES
         ('sign_in', '+12025550101', repeat('0', 64), 5, $1, $2),
         ('sign_in', '+12025550101', repeat('0', 64), 5, $3, $4)`,
      [at(-2 * DAY), at(-2 * DAY + 600_000), at(-60_000), at(540_000)],
    );
    await insertSession('a', at(-40 * DAY), at(-35 * DAY), null);
    await insertSession('b', at(-40 * DAY), at(5 * DAY), at(-31 * DAY));
    await insertSession('c', at(-1 * DAY), at(29 * DAY), null);
    await insertSession('d', at(-2 * DAY), at(28 * DAY), at(-1 * DAY));
    // Retired refresh-token digests (0003): kept only while their session can still be refreshed.
    await pool.query(
      `INSERT INTO retired_refresh_tokens (token_digest, session_id, retired_at, expires_at)
       SELECT repeat(t.digest_char, 64), s.id, t.retired_at, t.expires_at
       FROM (VALUES ('1', 'a', $1::timestamptz, $2::timestamptz),
                    ('2', 'b', $1, $3),
                    ('3', 'c', $4, $5),
                    ('4', 'c', $1, $6),
                    ('5', 'd', $4, $7)) AS t (digest_char, session_char, retired_at, expires_at)
       JOIN sessions s ON left(s.access_token_digest, 1) = t.session_char`,
      [at(-38 * DAY), at(-35 * DAY), at(5 * DAY), at(-1 * DAY), at(29 * DAY), at(-60_000), at(28 * DAY)],
    );

    expect(await runHousekeeping(db, clock)).toEqual({
      checkoutReplayRecords: 0,
      deviceBindings: 0,
      replacedDeviceTokens: 0,
      rateLimitCounters: 1,
      phoneChallenges: 1,
      sessions: 2,
      // a and the second row of c are past expiry; b and d belong to revoked sessions.
      retiredRefreshTokens: 4,
    });
    const { rows } = await pool.query('SELECT left(access_token_digest, 1) AS d FROM sessions ORDER BY 1');
    expect(rows).toEqual([{ d: 'c' }, { d: 'd' }]);
    const retired = await pool.query('SELECT left(token_digest, 1) AS d FROM retired_refresh_tokens');
    expect(retired.rows).toEqual([{ d: '3' }]);
    expect(await runHousekeeping(db, clock)).toEqual({
      checkoutReplayRecords: 0,
      deviceBindings: 0,
      replacedDeviceTokens: 0,
      rateLimitCounters: 0,
      phoneChallenges: 0,
      sessions: 0,
      retiredRefreshTokens: 0,
    });
  });

  it('deletes checkout replay records after 30 days and never shift-start or billing records (ADR 0017)', async () => {
    const clock = new FakeClock('2027-03-01T00:00:00Z');
    const record = (command: string, key: string, ageMs: number) =>
      pool.query(
        `INSERT INTO idempotency_records (actor_user_id, command, idempotency_key, request_hash, response_status, response_body, created_at)
         VALUES ($1, $2, $3, repeat('a', 64), 200, '{}', $4)`,
        [user, command, key, new Date(clock.now().getTime() - ageMs)],
      );
    await record('checkout.claim', 'old-checkout-key', RETENTION.checkoutReplayMs + 1);
    await record('checkout.confirm_paid', 'new-checkout-key', RETENTION.checkoutReplayMs - 1);
    await record('shift.start', 'old-shift-key', 400 * DAY);
    await record('subscription.change', 'old-billing-key', 400 * DAY);
    const result = await runHousekeeping(db, clock);
    expect(result.checkoutReplayRecords).toBe(1);
    const { rows } = await pool.query(
      `SELECT idempotency_key FROM idempotency_records WHERE idempotency_key LIKE '%-key' ORDER BY 1`,
    );
    expect(rows.map((row) => row.idempotency_key)).toEqual([
      'new-checkout-key',
      'old-billing-key',
      'old-shift-key',
    ]);
  });

  it('deletes device bindings 30 days after they were detached, never attached ones (phase 06 checkpoint 3)', async () => {
    const clock = new FakeClock('2027-04-01T00:00:00Z');
    const now = clock.now().getTime();
    await insertSession('f', new Date(now - 50 * DAY), new Date(now + 5 * DAY), null);
    const binding = (installation: string, seq: number, detachedAgoMs: number | null, token: string | null) =>
      pool
        .query(
          `INSERT INTO device_bindings (customer_id, installation_id, session_id, platform, registration_seq, push_token,
           push_token_digest, token_generation, token_state, os_permission, app_version, attached_at, last_seen_at, updated_at)
         SELECT $1, $2, s.id, 'android', $3, $4::text, CASE WHEN $4::text IS NULL THEN NULL ELSE encode(sha256(convert_to($4::text, 'UTF8')), 'hex') END,
                CASE WHEN $4::text IS NULL THEN 0 ELSE 1 END, CASE WHEN $4::text IS NULL THEN 'none' ELSE 'active' END,
                'unknown', '1.0.0', $5, $5, $5
           FROM sessions s WHERE left(s.access_token_digest, 1) = 'f'
         RETURNING id`,
          [user, installation, seq, token, new Date(now - 45 * DAY)],
        )
        .then(async (result) => {
          const id = result.rows[0].id as string;
          if (detachedAgoMs !== null)
            await pool.query(
              `UPDATE device_bindings SET detached_at = $2, detach_reason = 'session_replaced', updated_at = $2 WHERE id = $1`,
              [id, new Date(now - detachedAgoMs)],
            );
          return id;
        });
    const old = await binding('housekeeping-install-1', 1, 31 * DAY, 'synthetic-token-housekeeping-1');
    const recent = await binding('housekeeping-install-2', 1, 29 * DAY, null);
    const attached = await binding('housekeeping-install-3', 1, null, 'synthetic-token-housekeeping-3');
    const result = await runHousekeeping(db, clock);
    expect(result.deviceBindings).toBe(1);
    const left = await pool.query('SELECT id FROM device_bindings WHERE id = ANY($1::uuid[]) ORDER BY id', [
      [old, recent, attached],
    ]);
    expect(left.rows.map((row) => row.id).sort()).toEqual([recent, attached].sort());
  });

  it('deleting a session deletes its retired refresh-token digests', async () => {
    await insertSession('e', new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'), null);
    await pool.query(
      `INSERT INTO retired_refresh_tokens (token_digest, session_id, retired_at, expires_at)
       SELECT repeat('9', 64), id, created_at, expires_at FROM sessions WHERE left(access_token_digest, 1) = 'e'`,
    );
    await pool.query("DELETE FROM sessions WHERE left(access_token_digest, 1) = 'e'");
    expect(
      (await pool.query("SELECT 1 FROM retired_refresh_tokens WHERE token_digest = repeat('9', 64)"))
        .rowCount,
    ).toBe(0);
  });
});
