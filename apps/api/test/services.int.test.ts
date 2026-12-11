import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, SYNTHETIC_PERSONAS } from '@tornaki/db';
import { FakeClock, FakeVerificationSender } from '@tornaki/platform';
import { FakeIdentityProvider } from '../src/auth/identity-provider.js';
import { SESSION_POLICY, SessionService, type Principal } from '../src/auth/session.service.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { VerificationCodeKeyring } from '../src/identity/code-keys.js';
import { CHALLENGE_POLICY, PhoneVerificationService } from '../src/identity/phone.service.js';
import { PostgresRateLimiter } from '../src/rate-limit.js';
import { TEST_CODE_KEYS, resetTestDatabase, testPool } from '../../../tests/support/integration.js';

/**
 * The identity services in-process against real PostgreSQL, with a fake clock so that
 * expiry, idle and recent-authentication rules can be driven deterministically.
 */
const pool = testPool(8);
const db = createDb(pool);
let clock: FakeClock;
let sessions: SessionService;
let identities: IdentityService;
let phones: PhoneVerificationService;
let sender: FakeVerificationSender;
let provider: FakeIdentityProvider;
let keys: VerificationCodeKeyring;

beforeEach(async () => {
  await resetTestDatabase(pool);
  clock = new FakeClock('2026-12-10T08:00:00Z');
  sessions = new SessionService(db, clock, 'fake');
  identities = new IdentityService(db, clock, sessions);
  sender = new FakeVerificationSender(clock, 'test');
  keys = VerificationCodeKeyring.parse(TEST_CODE_KEYS, 'test');
  phones = new PhoneVerificationService(
    db,
    clock,
    sender,
    new PostgresRateLimiter(db, clock),
    identities,
    keys,
  );
  provider = new FakeIdentityProvider('test', clock);
  sessionByUser.clear();
});

afterAll(async () => {
  await pool.end();
});

/** The latest session signed in per user, used as the acting session for "verify" confirmations. */
const sessionByUser = new Map<string, string>();

async function signIn(persona: string, client: 'mobile' | 'web' = 'mobile') {
  const verified = await provider.verify(['fake', persona].join('-'));
  if (!verified.ok) throw new Error(persona);
  const outcome = await identities.signIn(verified.identity, client);
  if (!outcome.ok) throw new Error(outcome.code);
  sessionByUser.set(outcome.userId, outcome.session.sessionId);
  return outcome;
}

function confirmAs(input: Omit<Parameters<PhoneVerificationService['confirm']>[0], 'sessionId'>) {
  return phones.confirm({
    ...input,
    sessionId: input.userId ? (sessionByUser.get(input.userId) ?? null) : null,
  });
}

async function principalOf(accessToken: string): Promise<Principal> {
  const result = await sessions.authenticate(accessToken);
  if (!result.ok) throw new Error(result.code);
  return result.principal;
}

describe('session lifetimes', () => {
  it('expires the access token after 15 minutes and refreshes within the idle window', async () => {
    const { session } = await signIn('synthetic-customer-1');
    clock.advance(SESSION_POLICY.accessTtlMs - 1);
    expect((await sessions.authenticate(session.accessToken)).ok).toBe(true);
    clock.advance(1);
    expect(await sessions.authenticate(session.accessToken)).toEqual({ ok: false, code: 'session_expired' });
    const refreshed = await sessions.refresh(session.refreshToken);
    expect(refreshed).not.toBeNull();
    expect((await sessions.authenticate(refreshed?.issued.accessToken ?? '')).ok).toBe(true);
  });

  it('ends a session idle for seven days, and every session after 30 days', async () => {
    const idle = await signIn('synthetic-customer-1');
    clock.advance(SESSION_POLICY.idleMs + 1);
    expect(await sessions.refresh(idle.session.refreshToken)).toBeNull();

    const active = await signIn('synthetic-customer-2');
    let refresh = active.session.refreshToken;
    for (let day = 0; day < 29; day += 1) {
      clock.advance(24 * 60 * 60 * 1000);
      const next = await sessions.refresh(refresh);
      expect(next, `day ${day + 1}`).not.toBeNull();
      refresh = next?.issued.refreshToken ?? '';
    }
    clock.advance(24 * 60 * 60 * 1000);
    expect(await sessions.refresh(refresh)).toBeNull();
  });

  it('treats an MFA verification as fresh for 12 hours only, across refreshes', async () => {
    const { session } = await signIn('synthetic-owner-a');
    await sessions.markMfaVerified(session.sessionId);
    expect((await principalOf(session.accessToken)).mfaVerified).toBe(true);
    let refresh = session.refreshToken;
    let access = session.accessToken;
    for (let hour = 0; hour < 12; hour += 1) {
      clock.advance(60 * 60 * 1000);
      const next = await sessions.refresh(refresh);
      refresh = next?.issued.refreshToken ?? '';
      access = next?.issued.accessToken ?? '';
    }
    expect((await principalOf(access)).mfaVerified).toBe(false);
    await sessions.markMfaVerified(session.sessionId);
    expect((await principalOf(access)).mfaVerified).toBe(true);
  });

  it('stops authenticating a disabled user immediately', async () => {
    const { session, userId } = await signIn('synthetic-customer-1');
    await pool.query("UPDATE users SET status = 'disabled', disabled_at = now() WHERE id = $1", [userId]);
    expect(await sessions.authenticate(session.accessToken)).toEqual({ ok: false, code: 'unauthenticated' });
    expect(await sessions.refresh(session.refreshToken)).toBeNull();
  });
});

describe('proof of control when linking', () => {
  it('requires a sign-in within the last ten minutes', async () => {
    const { session } = await signIn('synthetic-customer-1');
    const spare = await provider.verify('fake-synthetic-spare-apple');
    if (!spare.ok) throw new Error('spare');
    clock.advance(SESSION_POLICY.recentAuthMs + 1);
    const principal = await principalOf(
      (await sessions.refresh(session.refreshToken))?.issued.accessToken ?? '',
    );
    const fresh = await provider.verify('fake-synthetic-spare-apple');
    if (!fresh.ok) throw new Error('spare');
    expect(await identities.link(principal, fresh.identity)).toEqual({
      ok: false,
      code: 'reauthentication_required',
    });
  });

  it('refuses a stale credential for the identity being linked', async () => {
    const stale = await provider.verify('fake-synthetic-spare-apple');
    if (!stale.ok) throw new Error('spare');
    clock.advance(SESSION_POLICY.recentAuthMs + 1);
    const { session } = await signIn('synthetic-customer-1');
    const principal = await principalOf(session.accessToken);
    expect(await identities.link(principal, stale.identity)).toEqual({ ok: false, code: 'stale_credential' });
  });
});

describe('phone challenges', () => {
  it('expire after ten minutes', async () => {
    const { userId } = await signIn('synthetic-customer-1');
    const started = await phones.start({
      purpose: 'verify',
      phone: '+12025550160',
      locale: 'en',
      userId,
      ip: '192.0.2.1',
    });
    if (!started.ok) throw new Error(started.code);
    clock.advance(CHALLENGE_POLICY.codeTtlMs);
    const code = sender.delivered.at(-1)?.code ?? '';
    expect(
      await confirmAs({
        purpose: 'verify',
        challengeId: started.challengeId,
        code,
        userId,
        ip: '192.0.2.1',
      }),
    ).toEqual({
      ok: false,
      code: 'challenge_expired',
    });
  });

  it('supersede an earlier code when a new one is sent', async () => {
    const { userId } = await signIn('synthetic-customer-1');
    const first = await phones.start({
      purpose: 'verify',
      phone: '+12025550161',
      locale: 'en',
      userId,
      ip: '192.0.2.1',
    });
    const firstCode = sender.delivered.at(-1)?.code ?? '';
    clock.advance(CHALLENGE_POLICY.resendAfterMs);
    const second = await phones.start({
      purpose: 'verify',
      phone: '+12025550161',
      locale: 'ar',
      userId,
      ip: '192.0.2.1',
    });
    if (!first.ok || !second.ok) throw new Error('start');
    expect(sender.delivered.at(-1)?.locale).toBe('ar');
    expect(
      await confirmAs({
        purpose: 'verify',
        challengeId: first.challengeId,
        code: firstCode,
        userId,
        ip: '192.0.2.1',
      }),
    ).toEqual({ ok: false, code: 'challenge_expired' });
  });

  it('give one active identity per number when two accounts confirm the same number concurrently', async () => {
    const one = await signIn('synthetic-customer-1');
    const two = await signIn('synthetic-manager-a');
    const a = await phones.start({
      purpose: 'verify',
      phone: '+12025550170',
      locale: 'en',
      userId: one.userId,
      ip: '192.0.2.1',
    });
    const codeA = sender.delivered.at(-1)?.code ?? '';
    clock.advance(CHALLENGE_POLICY.resendAfterMs);
    const b = await phones.start({
      purpose: 'verify',
      phone: '+12025550170',
      locale: 'en',
      userId: two.userId,
      ip: '192.0.2.2',
    });
    const codeB = sender.delivered.at(-1)?.code ?? '';
    if (!a.ok || !b.ok) throw new Error('start');
    const results = await Promise.all([
      confirmAs({
        purpose: 'verify',
        challengeId: a.challengeId,
        code: codeA,
        userId: one.userId,
        ip: '192.0.2.1',
      }),
      confirmAs({
        purpose: 'verify',
        challengeId: b.challengeId,
        code: codeB,
        userId: two.userId,
        ip: '192.0.2.2',
      }),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok && result.code === 'phone_in_use')).toHaveLength(1);
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM verified_phones WHERE e164 = '+12025550170' AND status = 'active'",
    );
    expect(rows[0]).toEqual({ n: 1 });
  });

  it('replace the previous number in the same transaction, and free it for others', async () => {
    const { userId } = await signIn('synthetic-customer-2');
    const started = await phones.start({
      purpose: 'verify',
      phone: '+12025550171',
      locale: 'en',
      userId,
      ip: '192.0.2.1',
    });
    if (!started.ok) throw new Error('start');
    const done = await confirmAs({
      purpose: 'verify',
      challengeId: started.challengeId,
      code: sender.delivered.at(-1)?.code ?? '',
      userId,
      ip: '192.0.2.1',
    });
    expect(done.ok).toBe(true);
    const { rows } = await pool.query(
      'SELECT e164, status, release_reason FROM verified_phones WHERE user_id = $1 ORDER BY verified_at',
      [SYNTHETIC_PERSONAS['synthetic-customer-2'].userId],
    );
    expect(rows).toEqual([
      { e164: '+12025550102', status: 'released', release_reason: 'replaced' },
      { e164: '+12025550171', status: 'active', release_reason: null },
    ]);
  });

  it('open the WhatsApp breaker after five timeouts and fail fast without calling the provider', async () => {
    const { userId } = await signIn('synthetic-customer-1');
    for (let i = 0; i < 5; i += 1) {
      // The per-number limit allows one send a minute.
      if (i > 0) clock.advance(CHALLENGE_POLICY.resendAfterMs);
      const result = await phones.start({
        purpose: 'verify',
        phone: '+12025550191',
        locale: 'en',
        userId,
        ip: `192.0.2.${10 + i}`,
      });
      expect(result.ok && result.delivery).toBe('uncertain');
    }
    const before = sender.delivered.length;
    const blocked = await phones.start({
      purpose: 'verify',
      phone: '+12025550180',
      locale: 'en',
      userId,
      ip: '192.0.2.30',
    });
    expect(blocked).toEqual({ ok: false, code: 'verification_unavailable', retryAfterSeconds: 60 });
    expect(sender.delivered.length).toBe(before);
    clock.advance(30_000);
    const recovered = await phones.start({
      purpose: 'verify',
      phone: '+12025550181',
      locale: 'en',
      userId,
      ip: '192.0.2.31',
    });
    expect(recovered.ok && recovered.delivery).toBe('sent');
  });
});
