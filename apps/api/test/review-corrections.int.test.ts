import { createHash } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Kysely } from 'kysely';
import { createDb, SYNTHETIC_TENANTS, type Database } from '@tornaki/db';
import { FakeClock, FakeVerificationSender } from '@tornaki/platform';
import { FakeIdentityProvider } from '../src/auth/identity-provider.js';
import { FAKE_BACKUP_CODES, FakeMfaAdapter, backupCodeDigest } from '../src/auth/mfa.js';
import { SESSION_POLICY, SessionService, digest, type Principal } from '../src/auth/session.service.js';
import { AuthorizationService } from '../src/authorization/authorization.service.js';
import { StaffService } from '../src/authorization/staff.service.js';
import { ApiError } from '../src/errors.js';
import { VerificationCodeKeyring } from '../src/identity/code-keys.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { CHALLENGE_POLICY, PhoneVerificationService } from '../src/identity/phone.service.js';
import { LIMITS, PostgresRateLimiter } from '../src/rate-limit.js';
import { resetTestDatabase, testPool } from '../../../tests/support/integration.js';

/**
 * Regression tests for the phase 01 independent technical review (December 11, 2026):
 * keyed code digests, durable refresh-token replay detection, persistent single-use backup
 * codes and MFA limits, and authorization that holds against concurrent revocation.
 * In-process services against real PostgreSQL, with a fake clock.
 */
const pool = testPool(10);
const db = createDb(pool);
const SHOP_ONE = SYNTHETIC_TENANTS.retailerA.brands.cedarCup.shops.one.id;
const SHOP_TWO = SYNTHETIC_TENANTS.retailerA.brands.cedarCup.shops.two.id;
const CASHIER_SHOP_ONE_ASSIGNMENT = '00000000-0000-4000-8000-0000000e0003';
const KEY_A = 'key-a:synthetic-test-only-verification-key-aaaaaa';
const KEY_B = 'key-b:synthetic-test-only-verification-key-bbbbbb';

let clock: FakeClock;
let sessions: SessionService;
let identities: IdentityService;
let sender: FakeVerificationSender;
let provider: FakeIdentityProvider;
let limiter: PostgresRateLimiter;

beforeEach(async () => {
  await resetTestDatabase(pool);
  clock = new FakeClock('2026-12-11T08:00:00Z');
  sessions = new SessionService(db, clock, 'fake');
  identities = new IdentityService(db, clock, sessions);
  sender = new FakeVerificationSender(clock, 'test');
  provider = new FakeIdentityProvider('test', clock);
  limiter = new PostgresRateLimiter(db, clock);
});

afterAll(async () => {
  await pool.end();
});

async function signIn(persona: string, client: 'mobile' | 'web' = 'mobile') {
  const verified = await provider.verify(['fake', persona].join('-'));
  if (!verified.ok) throw new Error(persona);
  const outcome = await identities.signIn(verified.identity, client);
  if (!outcome.ok) throw new Error(outcome.code);
  return outcome;
}

async function principalOf(accessToken: string): Promise<Principal> {
  const result = await sessions.authenticate(accessToken);
  if (!result.ok) throw new Error(result.code);
  return result.principal;
}

async function sessionRow(sessionId: string) {
  const { rows } = await pool.query<{ revoked_at: Date | null; revoke_reason: string | null }>(
    'SELECT revoked_at, revoke_reason FROM sessions WHERE id = $1',
    [sessionId],
  );
  return rows[0];
}

async function auditCount(action: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM audit_events WHERE action = $1',
    [action],
  );
  return rows[0]?.n ?? 0;
}

/** Rotate n times and return every refresh token, oldest first. */
async function rotate(initial: string, times: number): Promise<string[]> {
  const tokens = [initial];
  for (let i = 0; i < times; i += 1) {
    clock.advance(60_000);
    const next = await sessions.refresh(tokens.at(-1) ?? '');
    if (!next) throw new Error(`rotation ${i + 1} failed`);
    tokens.push(next.issued.refreshToken);
  }
  return tokens;
}

let keyCounter = 0;
/** A new shift operation key (ST-04). */
const newKey = () => `review-op-${(keyCounter += 1)}-${Date.now()}`;

function statusOf(error: unknown): { status: number; code: string } {
  if (!(error instanceof ApiError)) throw error;
  return { status: error.getStatus(), code: (error.getResponse() as { code: string }).code };
}

/** Resolve whether a promise is still pending after a short wait. */
async function stillPending(promise: Promise<unknown>, ms = 300): Promise<boolean> {
  let settled = false;
  promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  await new Promise((resolve) => setTimeout(resolve, ms));
  return !settled;
}

describe('refresh-token replay protection (finding 2)', () => {
  it('revokes the session when the immediately previous token is replayed', async () => {
    const { session } = await signIn('synthetic-customer-1');
    const next = await sessions.refresh(session.refreshToken);
    expect(next).not.toBeNull();
    expect(await sessions.refresh(session.refreshToken)).toBeNull();
    expect(await sessionRow(session.sessionId)).toMatchObject({ revoke_reason: 'refresh_reuse' });
    expect((await sessions.authenticate(next?.issued.accessToken ?? '')).ok).toBe(false);
    expect(await sessions.refresh(next?.issued.refreshToken ?? '')).toBeNull();
    expect(await auditCount('session.refresh_reuse')).toBe(1);
  });

  it('revokes the session when a token rotated away several refreshes ago is replayed', async () => {
    const { session } = await signIn('synthetic-customer-1');
    const tokens = await rotate(session.refreshToken, 5);
    // The earlier design remembered only the previous digest; this token is four rotations older.
    const { rows } = await pool.query<{ previous_refresh_digest: string }>(
      'SELECT previous_refresh_digest FROM sessions WHERE id = $1',
      [session.sessionId],
    );
    expect(rows[0]?.previous_refresh_digest).toBe(digest(tokens[4] ?? ''));
    expect(await sessions.refresh(tokens[1] ?? '')).toBeNull();
    expect(await sessionRow(session.sessionId)).toMatchObject({ revoke_reason: 'refresh_reuse' });
    expect(await sessions.refresh(tokens[5] ?? '')).toBeNull();
  });

  it('still recognizes the very first token after weeks of daily refreshes', async () => {
    const { session } = await signIn('synthetic-customer-1');
    let current = session.refreshToken;
    for (let day = 0; day < 25; day += 1) {
      clock.advance(24 * 60 * 60 * 1000);
      const next = await sessions.refresh(current);
      current = next?.issued.refreshToken ?? '';
    }
    expect(await sessions.refresh(session.refreshToken)).toBeNull();
    expect(await sessionRow(session.sessionId)).toMatchObject({ revoke_reason: 'refresh_reuse' });
  });

  it('stores only digests of retired tokens, bounded by the session expiry', async () => {
    const { session } = await signIn('synthetic-customer-1');
    const tokens = await rotate(session.refreshToken, 3);
    const { rows } = await pool.query<{ token_digest: string; expires_at: Date }>(
      'SELECT token_digest, expires_at FROM retired_refresh_tokens WHERE session_id = $1 ORDER BY retired_at',
      [session.sessionId],
    );
    expect(rows.map((row) => row.token_digest)).toEqual(tokens.slice(0, 3).map((token) => digest(token)));
    for (const row of rows) {
      expect(row.token_digest).toMatch(/^[0-9a-f]{64}$/);
      expect(row.expires_at.toISOString()).toBe(session.expiresAt.toISOString());
    }
    const dump = JSON.stringify((await pool.query('SELECT * FROM retired_refresh_tokens')).rows);
    for (const token of tokens) expect(dump).not.toContain(token);
  });

  it('lets exactly one of several concurrent refreshes with one token succeed, then ends the session', async () => {
    const { session } = await signIn('synthetic-customer-1');
    const results = await Promise.all(
      Array.from({ length: 5 }, () => sessions.refresh(session.refreshToken)),
    );
    expect(results.filter((result) => result !== null)).toHaveLength(1);
    // Strict: the duplicates are replays, so the session is revoked and the winner's tokens die with it.
    expect(await sessionRow(session.sessionId)).toMatchObject({ revoke_reason: 'refresh_reuse' });
    const winner = results.find((result) => result !== null);
    expect((await sessions.authenticate(winner?.issued.accessToken ?? '')).ok).toBe(false);
  });

  it('serial refreshes, each with the token the previous one returned, keep the session alive', async () => {
    const { session } = await signIn('synthetic-customer-1', 'web');
    const tokens = await rotate(session.refreshToken, 10);
    const last = await sessions.refresh(tokens.at(-1) ?? '');
    expect(last?.issued.csrfToken).toMatch(/^tkc_/);
    expect(await sessionRow(session.sessionId)).toMatchObject({ revoked_at: null });
  });

  it('a revoked session stays revoked: neither its current nor its retired tokens refresh, and no second audit', async () => {
    const { session, userId } = await signIn('synthetic-customer-1');
    const tokens = await rotate(session.refreshToken, 2);
    await sessions.revoke(session.sessionId, userId, 'sign_out');
    expect(await sessions.refresh(tokens[2] ?? '')).toBeNull();
    expect(await sessions.refresh(tokens[0] ?? '')).toBeNull();
    expect(await sessionRow(session.sessionId)).toMatchObject({ revoke_reason: 'sign_out' });
    expect(await auditCount('session.refresh_reuse')).toBe(0);
  });

  it('an expired session cannot be refreshed, and replaying its old tokens changes nothing', async () => {
    const { session } = await signIn('synthetic-customer-2');
    const tokens = await rotate(session.refreshToken, 2);
    clock.advance(SESSION_POLICY.absoluteMs);
    expect(await sessions.refresh(tokens[2] ?? '')).toBeNull();
    expect(await sessions.refresh(tokens[0] ?? '')).toBeNull();
    expect(await sessionRow(session.sessionId)).toMatchObject({ revoked_at: null });
    expect(await auditCount('session.refresh_reuse')).toBe(0);
  });

  it('caps refreshes per session, which bounds retired-token rows', async () => {
    const { session } = await signIn('synthetic-customer-1');
    await pool.query('UPDATE sessions SET refresh_count = $1 WHERE id = $2', [
      SESSION_POLICY.maxRefreshes,
      session.sessionId,
    ]);
    expect(await sessions.refresh(session.refreshToken)).toBeNull();
    expect(await sessionRow(session.sessionId)).toMatchObject({ revoked_at: null });
  });

  it('still detects reuse of a token rotated by the earlier release (previous digest only)', async () => {
    const { session } = await signIn('synthetic-customer-1');
    const next = await sessions.refresh(session.refreshToken);
    // Simulate a rotation done before 0003: no retired row, only previous_refresh_digest.
    await pool.query('DELETE FROM retired_refresh_tokens');
    expect(next).not.toBeNull();
    expect(await sessions.refresh(session.refreshToken)).toBeNull();
    expect(await sessionRow(session.sessionId)).toMatchObject({ revoke_reason: 'refresh_reuse' });
  });
});

describe('keyed verification-code digests (finding 1)', () => {
  function phoneService(keys: string | null) {
    return new PhoneVerificationService(
      db,
      clock,
      sender,
      limiter,
      identities,
      keys === null ? null : VerificationCodeKeyring.parse(keys, 'test'),
    );
  }

  async function challengeRow(id: string) {
    const { rows } = await pool.query<{ code_digest: string; code_key_id: string | null; attempts: number }>(
      'SELECT code_digest, code_key_id, attempts FROM phone_challenges WHERE id = $1',
      [id],
    );
    return rows[0];
  }

  it('stores an HMAC under the active key, never the unkeyed digest or the code', async () => {
    const phones = phoneService(KEY_A);
    const started = await phones.start({
      purpose: 'sign_in',
      phone: '+12025550140',
      locale: 'en',
      userId: null,
      ip: '192.0.2.1',
    });
    if (!started.ok) throw new Error(started.code);
    const code = sender.delivered.at(-1)?.code ?? '';
    const row = await challengeRow(started.challengeId);
    expect(row?.code_key_id).toBe('key-a');
    expect(row?.code_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.code_digest).not.toBe(
      createHash('sha256').update(`${started.challengeId}:${code}`).digest('hex'),
    );
    expect(row?.code_digest).not.toContain(code);
    // The same code under another key gives another digest: the database alone cannot test codes.
    const other = VerificationCodeKeyring.parse(KEY_B, 'test');
    expect(other.matches('key-b', started.challengeId, code, row?.code_digest ?? '')).toBe(false);
    expect(
      await phones.confirm({
        purpose: 'sign_in',
        challengeId: started.challengeId,
        code,
        userId: null,
        sessionId: null,
        ip: '192.0.2.1',
      }),
    ).toMatchObject({ ok: true, e164: '+12025550140' });
  });

  it('confirms outstanding codes after rotation while the old key is kept, and signs new ones with the new key', async () => {
    const before = phoneService(KEY_A);
    const outstanding = await before.start({
      purpose: 'sign_in',
      phone: '+12025550141',
      locale: 'en',
      userId: null,
      ip: '192.0.2.1',
    });
    if (!outstanding.ok) throw new Error(outstanding.code);
    const oldCode = sender.delivered.at(-1)?.code ?? '';

    const rotated = phoneService(`${KEY_B},${KEY_A}`);
    const fresh = await rotated.start({
      purpose: 'sign_in',
      phone: '+12025550142',
      locale: 'en',
      userId: null,
      ip: '192.0.2.2',
    });
    if (!fresh.ok) throw new Error(fresh.code);
    expect((await challengeRow(fresh.challengeId))?.code_key_id).toBe('key-b');
    expect(
      await rotated.confirm({
        purpose: 'sign_in',
        challengeId: outstanding.challengeId,
        code: oldCode,
        userId: null,
        sessionId: null,
        ip: '192.0.2.1',
      }),
    ).toMatchObject({ ok: true });
  });

  it('fails closed for a challenge whose key was removed, without counting an attempt', async () => {
    const before = phoneService(KEY_A);
    const started = await before.start({
      purpose: 'sign_in',
      phone: '+12025550143',
      locale: 'en',
      userId: null,
      ip: '192.0.2.1',
    });
    if (!started.ok) throw new Error(started.code);
    const code = sender.delivered.at(-1)?.code ?? '';
    const after = phoneService(KEY_B);
    expect(
      await after.confirm({
        purpose: 'sign_in',
        challengeId: started.challengeId,
        code,
        userId: null,
        sessionId: null,
        ip: '192.0.2.1',
      }),
    ).toEqual({ ok: false, code: 'challenge_expired' });
    expect((await challengeRow(started.challengeId))?.attempts).toBe(0);
  });

  it('never confirms a challenge written before keyed digests (no key ID)', async () => {
    const phones = phoneService(KEY_A);
    const started = await phones.start({
      purpose: 'sign_in',
      phone: '+12025550144',
      locale: 'en',
      userId: null,
      ip: '192.0.2.1',
    });
    if (!started.ok) throw new Error(started.code);
    const code = sender.delivered.at(-1)?.code ?? '';
    // What the earlier release wrote: an unkeyed SHA-256 and no key ID.
    await pool.query('UPDATE phone_challenges SET code_key_id = NULL, code_digest = $1 WHERE id = $2', [
      createHash('sha256').update(`${started.challengeId}:${code}`).digest('hex'),
      started.challengeId,
    ]);
    expect(
      await phones.confirm({
        purpose: 'sign_in',
        challengeId: started.challengeId,
        code,
        userId: null,
        sessionId: null,
        ip: '192.0.2.1',
      }),
    ).toEqual({ ok: false, code: 'challenge_expired' });
  });

  it('without keys sends nothing and creates no challenge', async () => {
    const phones = phoneService(null);
    expect(
      await phones.start({
        purpose: 'sign_in',
        phone: '+12025550145',
        locale: 'en',
        userId: null,
        ip: '192.0.2.1',
      }),
    ).toEqual({ ok: false, code: 'verification_unavailable', retryAfterSeconds: 60 });
    expect(sender.delivered).toHaveLength(0);
    expect((await pool.query('SELECT 1 FROM phone_challenges')).rowCount).toBe(0);
  });

  it('keeps expiry, attempt limits and single use', async () => {
    const phones = phoneService(KEY_A);
    const started = await phones.start({
      purpose: 'sign_in',
      phone: '+12025550146',
      locale: 'en',
      userId: null,
      ip: '192.0.2.1',
    });
    if (!started.ok) throw new Error(started.code);
    const code = sender.delivered.at(-1)?.code ?? '';
    const wrong = code === '000000' ? '111111' : '000000';
    const answer = (value: string) =>
      phones.confirm({
        purpose: 'sign_in',
        challengeId: started.challengeId,
        code: value,
        userId: null,
        sessionId: null,
        ip: '192.0.2.1',
      });
    expect(await answer(wrong)).toEqual({ ok: false, code: 'invalid_code', attemptsRemaining: 4 });
    expect(await answer(code)).toMatchObject({ ok: true });
    expect(await answer(code)).toEqual({ ok: false, code: 'challenge_expired' });

    clock.advance(CHALLENGE_POLICY.resendAfterMs);
    const second = await phones.start({
      purpose: 'sign_in',
      phone: '+12025550146',
      locale: 'en',
      userId: null,
      ip: '192.0.2.1',
    });
    if (!second.ok) throw new Error(second.code);
    const secondCode = sender.delivered.at(-1)?.code ?? '';
    const secondWrong = secondCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i += 1) {
      await phones.confirm({
        purpose: 'sign_in',
        challengeId: second.challengeId,
        code: secondWrong,
        userId: null,
        sessionId: null,
        ip: '192.0.2.1',
      });
    }
    expect(
      await phones.confirm({
        purpose: 'sign_in',
        challengeId: second.challengeId,
        code: secondWrong,
        userId: null,
        sessionId: null,
        ip: '192.0.2.1',
      }),
    ).toEqual({ ok: false, code: 'challenge_locked' });
    expect(
      await phones.confirm({
        purpose: 'sign_in',
        challengeId: second.challengeId,
        code: secondCode,
        userId: null,
        sessionId: null,
        ip: '192.0.2.1',
      }),
    ).toEqual({ ok: false, code: 'challenge_locked' });

    clock.advance(CHALLENGE_POLICY.resendAfterMs);
    const third = await phones.start({
      purpose: 'sign_in',
      phone: '+12025550146',
      locale: 'en',
      userId: null,
      ip: '192.0.2.1',
    });
    if (!third.ok) throw new Error(third.code);
    clock.advance(CHALLENGE_POLICY.codeTtlMs);
    expect(
      await phones.confirm({
        purpose: 'sign_in',
        challengeId: third.challengeId,
        code: sender.delivered.at(-1)?.code ?? '',
        userId: null,
        sessionId: null,
        ip: '192.0.2.1',
      }),
    ).toEqual({ ok: false, code: 'challenge_expired' });
  });
});

describe('MFA backup codes and limits (finding 4)', () => {
  const asDb = db as Kysely<Database>;

  it('a backup code stays spent across adapter instances (process restarts)', async () => {
    const { userId } = await signIn('synthetic-owner-a');
    const [code] = FAKE_BACKUP_CODES;
    expect(await new FakeMfaAdapter('test', asDb, clock).redeemBackupCode(userId, code ?? '')).toBe(
      'verified',
    );
    expect(await new FakeMfaAdapter('test', asDb, clock).redeemBackupCode(userId, code ?? '')).toBe(
      'invalid',
    );
    const { rows } = await pool.query<{ code_digest: string }>(
      'SELECT code_digest FROM mfa_backup_code_redemptions WHERE user_id = $1',
      [userId],
    );
    expect(rows).toEqual([{ code_digest: backupCodeDigest(code ?? '') }]);
    expect(JSON.stringify(rows)).not.toContain(code);
  });

  it('of concurrent redemptions of one code, across instances, exactly one succeeds', async () => {
    const { userId } = await signIn('synthetic-owner-a');
    const [, code] = FAKE_BACKUP_CODES;
    const adapters = [new FakeMfaAdapter('test', asDb, clock), new FakeMfaAdapter('test', asDb, clock)];
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => adapters[i % 2]?.redeemBackupCode(userId, code ?? '')),
    );
    expect(results.filter((result) => result === 'verified')).toHaveLength(1);
    expect(results.filter((result) => result === 'invalid')).toHaveLength(7);
  });

  it('spending a code for one user leaves it usable for another, and unknown codes never insert', async () => {
    const owner = await signIn('synthetic-owner-a');
    const other = await signIn('synthetic-owner-b');
    const mfa = new FakeMfaAdapter('test', asDb, clock);
    const [code] = FAKE_BACKUP_CODES;
    expect(await mfa.redeemBackupCode(owner.userId, code ?? '')).toBe('verified');
    expect(await mfa.redeemBackupCode(other.userId, code ?? '')).toBe('verified');
    expect(await mfa.redeemBackupCode(owner.userId, 'guess')).toBe('invalid');
    expect((await pool.query('SELECT 1 FROM mfa_backup_code_redemptions')).rowCount).toBe(2);
  });

  it('verification and recovery share one per-user budget: 5 per 15 minutes and 20 per day', async () => {
    const { userId } = await signIn('synthetic-owner-a');
    let allowed = 0;
    let denied = 0;
    // Spread attempts so that only the daily cap can stop them.
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (attempt > 0 && attempt % 5 === 0) clock.advance(15 * 60 * 1000);
      const decision = await limiter.consume(LIMITS.mfaAttempt(userId));
      if (decision.allowed) allowed += 1;
      else denied += 1;
    }
    expect(allowed).toBe(20);
    expect(denied).toBe(10);
    const burst = await signIn('synthetic-owner-b');
    const decisions = [];
    for (let attempt = 0; attempt < 6; attempt += 1)
      decisions.push(await limiter.consume(LIMITS.mfaAttempt(burst.userId)));
    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(5);
  });
});

describe('authorization against concurrent revocation (finding 5)', () => {
  let staff: StaffService;

  beforeEach(() => {
    staff = new StaffService(db, clock, new AuthorizationService(db), sessions);
  });

  it('a shift start racing an assignment revocation is denied once the revocation commits', async () => {
    const { session } = await signIn('synthetic-cashier-a');
    const principal = await principalOf(session.accessToken);
    const revoker = await pool.connect();
    try {
      await revoker.query('BEGIN');
      await revoker.query(
        "UPDATE role_assignments SET status = 'revoked', revoked_at = now(), revoke_reason = 'race test' WHERE id = $1",
        [CASHIER_SHOP_ONE_ASSIGNMENT],
      );
      const shift = staff.startShift(principal, SHOP_ONE, newKey()).then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, ...statusOf(error) }),
      );
      // The protected write waits on the assignment instead of reading the pre-revocation state.
      expect(await stillPending(shift)).toBe(true);
      await revoker.query('COMMIT');
      expect(await shift).toEqual({ ok: false, status: 403, code: 'forbidden' });
    } finally {
      revoker.release();
    }
    const { rows } = await pool.query('SELECT active_shop_id FROM sessions WHERE id = $1', [
      session.sessionId,
    ]);
    expect(rows[0]).toEqual({ active_shop_id: null });
    expect(await auditCount('shift.started')).toBe(0);
    // The other assignment still works.
    expect((await staff.startShift(principal, SHOP_TWO, newKey())).shop.id).toBe(SHOP_TWO);
  });

  it('a revocation racing an in-progress shift start waits for it, then clears the selected shop', async () => {
    const owner = await signIn('synthetic-owner-a');
    await sessions.markMfaVerified(owner.session.sessionId);
    const ownerPrincipal = await principalOf(owner.session.accessToken);
    const cashier = await signIn('synthetic-cashier-a');
    const holder = await pool.connect();
    try {
      // A protected write holding the assignment, as startShift does.
      await holder.query('BEGIN');
      await holder.query("SELECT id FROM role_assignments WHERE id = $1 AND status = 'active' FOR SHARE", [
        CASHIER_SHOP_ONE_ASSIGNMENT,
      ]);
      await holder.query('UPDATE sessions SET active_retailer_id = $1, active_shop_id = $2 WHERE id = $3', [
        SYNTHETIC_TENANTS.retailerA.id,
        SHOP_ONE,
        cashier.session.sessionId,
      ]);
      const revoke = staff.revoke(
        ownerPrincipal,
        SYNTHETIC_TENANTS.retailerA.id,
        CASHIER_SHOP_ONE_ASSIGNMENT,
        'race test',
      );
      expect(await stillPending(revoke)).toBe(true);
      await holder.query('COMMIT');
      expect((await revoke).status).toBe('revoked');
    } finally {
      holder.release();
    }
    const { rows } = await pool.query('SELECT active_shop_id FROM sessions WHERE id = $1', [
      cashier.session.sessionId,
    ]);
    expect(rows[0]).toEqual({ active_shop_id: null });
  });

  it('a shift start racing a sign-out of the same session is refused once the sign-out commits', async () => {
    const { session } = await signIn('synthetic-cashier-a');
    const principal = await principalOf(session.accessToken);
    const signOut = await pool.connect();
    try {
      await signOut.query('BEGIN');
      await signOut.query(
        "UPDATE sessions SET revoked_at = now(), revoke_reason = 'sign_out' WHERE id = $1",
        [session.sessionId],
      );
      const shift = staff.startShift(principal, SHOP_ONE, newKey()).then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, ...statusOf(error) }),
      );
      expect(await stillPending(shift)).toBe(true);
      await signOut.query('COMMIT');
      expect(await shift).toEqual({ ok: false, status: 401, code: 'unauthenticated' });
    } finally {
      signOut.release();
    }
    expect(await auditCount('shift.started')).toBe(0);
  });

  it('an owner revocation is refused if the owner session is signed out while it runs', async () => {
    const owner = await signIn('synthetic-owner-a');
    await sessions.markMfaVerified(owner.session.sessionId);
    const ownerPrincipal = await principalOf(owner.session.accessToken);
    const signOut = await pool.connect();
    try {
      await signOut.query('BEGIN');
      await signOut.query(
        "UPDATE sessions SET revoked_at = now(), revoke_reason = 'sign_out' WHERE id = $1",
        [owner.session.sessionId],
      );
      const revoke = staff
        .revoke(ownerPrincipal, SYNTHETIC_TENANTS.retailerA.id, CASHIER_SHOP_ONE_ASSIGNMENT, 'race test')
        .then(
          () => ({ ok: true as const }),
          (error: unknown) => ({ ok: false as const, ...statusOf(error) }),
        );
      expect(await stillPending(revoke)).toBe(true);
      await signOut.query('COMMIT');
      expect(await revoke).toEqual({ ok: false, status: 401, code: 'unauthenticated' });
    } finally {
      signOut.release();
    }
    const { rows } = await pool.query('SELECT status FROM role_assignments WHERE id = $1', [
      CASHIER_SHOP_ONE_ASSIGNMENT,
    ]);
    expect(rows[0]).toEqual({ status: 'active' });
  });

  it('an identity link racing sign-out everywhere is refused once the revocation commits', async () => {
    const { session, userId } = await signIn('synthetic-customer-1');
    const principal = await principalOf(session.accessToken);
    const spare = await provider.verify('fake-synthetic-spare-apple');
    if (!spare.ok) throw new Error('spare');
    const revokeAll = await pool.connect();
    try {
      await revokeAll.query('BEGIN');
      await revokeAll.query(
        "UPDATE sessions SET revoked_at = now(), revoke_reason = 'sign_out_all' WHERE user_id = $1 AND revoked_at IS NULL",
        [userId],
      );
      const link = identities.link(principal, spare.identity).then(
        (outcome) => ({ ok: true as const, outcome }),
        (error: unknown) => ({ ok: false as const, ...statusOf(error) }),
      );
      expect(await stillPending(link)).toBe(true);
      await revokeAll.query('COMMIT');
      expect(await link).toEqual({ ok: false, status: 401, code: 'unauthenticated' });
    } finally {
      revokeAll.release();
    }
    const { rows } = await pool.query(
      'SELECT count(*)::int AS n FROM linked_identities WHERE user_id = $1 AND unlinked_at IS NULL',
      [userId],
    );
    expect(rows[0]).toEqual({ n: 1 });
  });

  it('two concurrent unlinks from two sessions of one account finish without a deadlock', async () => {
    const first = await signIn('synthetic-customer-1');
    const p1 = await principalOf(first.session.accessToken);
    const spare = await provider.verify('fake-synthetic-spare-apple');
    if (!spare.ok) throw new Error('spare');
    const linked = await identities.link(p1, spare.identity);
    if (!linked.ok) throw new Error(linked.code);
    const second = await identities.signIn(spare.identity, 'mobile');
    if (!second.ok) throw new Error(second.code);
    const p2 = await principalOf(second.session.accessToken);
    // A third identity, so either unlink is allowed on its own.
    const third = await provider.verify('fake-synthetic-spare-facebook');
    if (!third.ok) throw new Error('third');
    const linkedThird = await identities.link(p1, third.identity);
    expect(linkedThird.ok).toBe(true);

    const outcomes = await Promise.all([
      identities.unlink(p1, second.identityId).then(
        (outcome) => (outcome.ok ? 'ok' : outcome.code),
        (error: unknown) => statusOf(error).code,
      ),
      identities.unlink(p2, first.identityId).then(
        (outcome) => (outcome.ok ? 'ok' : outcome.code),
        (error: unknown) => statusOf(error).code,
      ),
    ]);
    // One wins; the other's session was revoked by the winner's unlink, so it is refused.
    expect(outcomes.sort()).toEqual(['ok', 'unauthenticated']);
  });
});
