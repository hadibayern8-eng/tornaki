import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_IDENTITY_ISSUER, SYNTHETIC_PERSONAS } from '@tornaki/db';
import {
  APPLE,
  CUSTOMER_1,
  FACEBOOK,
  GOOGLE,
  PHONE,
  add,
  code,
  createIdentityHarness,
  key,
  remove,
} from './support/identity-harness.js';

/**
 * Owner decision 77A, C43.1-02: a session whose absolute end passes while its request waits for a lock. The clock is
 * the test's, and the waits are real locks of PostgreSQL. What is told apart: the end of the session, the end of the
 * access token, the age of the sign-in, and the age of the proof.
 */
const t = createIdentityHarness();
const { h, db, r, s, now, reset, hold, blocked, credential, confirmed, session, late, linked } = t;
const { methodsOf, audits, sendCode } = t;
const CUSTOMER_2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
type Who = Awaited<ReturnType<typeof session>>;

beforeEach(() => reset());
afterAll(() => db.destroy());

const endsIn = (who: Who, ms: number) =>
  db
    .updateTable('sessions')
    .set({ expires_at: new Date(now() + ms), idle_expires_at: new Date(now() + ms) })
    .where('id', '=', who.sessionId)
    .execute();
/** Everything a refused request must leave as it was. */
async function state() {
  const [identities, proofs, records, codes, sessions, events] = await Promise.all([
    db.selectFrom('linked_identities').selectAll().orderBy('id').execute(),
    db.selectFrom('identity_change_proofs').selectAll().orderBy('session_id').execute(),
    db.selectFrom('idempotency_records').selectAll().orderBy('idempotency_key').execute(),
    db.selectFrom('phone_challenges').selectAll().orderBy('id').execute(),
    db.selectFrom('sessions').selectAll().orderBy('id').execute(),
    db.selectFrom('audit_events').select(['id', 'action']).orderBy('id').execute(),
  ]);
  return { identities, proofs, records, codes, sessions, events };
}

/** Each protected request, made ready by an account whose sign-in is recent enough or whose proof stands. */
const requests = {
  'a proof by a provider': async () => {
    const me = await late(CUSTOMER_1);
    const by = credential(GOOGLE);
    return { me, run: () => s.proofs.prove(me, { change: add('apple'), credential: by }) };
  },
  'a proof by a code': async () => {
    const me = await late(PHONE.userId);
    const sent = await sendCode(me, add('google'));
    return { me, run: () => s.proofs.confirmPhone(me, sent) };
  },
  'adding, after a recent sign-in': async () => {
    const me = await session(CUSTOMER_1);
    const apple = await confirmed(APPLE);
    return { me, run: () => s.identities.link(me, apple) };
  },
  'adding, with a proof': async () => {
    const me = await late(CUSTOMER_1);
    await s.proofs.prove(me, { change: add('apple'), credential: credential(GOOGLE) });
    const apple = await confirmed(APPLE);
    return { me, run: () => s.identities.link(me, apple) };
  },
  'removing, after a recent sign-in': async () => {
    const facebook = await linked(CUSTOMER_1, FACEBOOK);
    const me = await session(CUSTOMER_1);
    return { me, run: () => s.identities.unlink(me, facebook) };
  },
  'removing, with a proof': async () => {
    const facebook = await linked(CUSTOMER_1, FACEBOOK);
    const me = await late(CUSTOMER_1);
    await s.proofs.prove(me, { change: remove(facebook), credential: credential(GOOGLE) });
    return { me, run: () => s.identities.unlink(me, facebook) };
  },
} as const;
const names = Object.keys(requests) as (keyof typeof requests)[];
/** Where it waits, in the lock mode of real writes: behind another request of the session, or a change of the account. */
const waits = {
  session: (me: Who) => hold('SELECT 1 FROM sessions WHERE id = $1 FOR NO KEY UPDATE', [me.sessionId]),
  account: (me: Who) => hold('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [me.userId]),
} as const;
const cases = names.flatMap((name) => (['session', 'account'] as const).map((lock) => [name, lock] as const));

describe('the absolute end of the session, reached while waiting (C43.1-02)', () => {
  it.each(cases)('%s, behind the %s: refused, and nothing is left of it', async (name, lock) => {
    const { me, run } = await requests[name]();
    await endsIn(me, 1_000);
    const before = await state();
    const release = await waits[lock](me);
    const answer = code(run());
    await blocked(1);
    h.clock.advance(1_000);
    await release();
    expect(await answer).toBe('unauthenticated');
    expect(await state()).toEqual(before);
  });

  it.each(cases)('%s, behind the %s: a millisecond before the end it still counts', async (name, lock) => {
    const { me, run } = await requests[name]();
    await endsIn(me, 1_000);
    const release = await waits[lock](me);
    const answer = run();
    await blocked(1);
    h.clock.advance(999);
    await release();
    expect(await answer).toMatchObject({ ok: true });
  });

  it('adding: also when it ends behind another account that then gives the identity up', async () => {
    const me = await session(CUSTOMER_1);
    await endsIn(me, 1_000);
    const apple = await confirmed(APPLE);
    const before = await state();
    const other = await t.pool.connect();
    await other.query('BEGIN');
    await other.query(
      `INSERT INTO linked_identities (user_id, method, issuer, subject, linked_at) VALUES ($1, 'apple', $2, $3, now())`,
      [CUSTOMER_2, FAKE_IDENTITY_ISSUER, APPLE],
    );
    const answer = code(s.identities.link(me, apple));
    await blocked(1);
    h.clock.advance(1_000);
    await other.query('ROLLBACK');
    other.release();
    expect(await answer).toBe('unauthenticated');
    expect(await state()).toEqual(before);
  });

  it.each(['the session', 'the confirmation'] as const)(
    'a proof: also when %s ends behind the same confirmation in another session, which then fails',
    async (what) => {
      const [tablet, me] = [await late(CUSTOMER_1), await late(CUSTOMER_1)];
      const by = `${GOOGLE}@${now() - 599_000}`;
      if (what === 'the session') await endsIn(me, 1_001);
      const prove = (who: Who) => s.dated.prove(who, { change: add('apple'), credential: by });
      await t.pool.query(`CREATE FUNCTION fail_0077a() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.details->>'sessionId' = '${tablet.sessionId}' THEN RAISE EXCEPTION 'staged'; END IF; RETURN NEW; END $$`);
      await t.pool.query(
        'CREATE TRIGGER fail_0077a BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION fail_0077a()',
      );
      const before = await state();
      const release = await hold('LOCK TABLE audit_events IN SHARE MODE', []);
      const first = expect(prove(tablet)).rejects.toThrow('staged');
      await blocked(1);
      const second = what === 'the session' ? code(prove(me)) : prove(me);
      await blocked(2);
      h.clock.advance(1_001);
      await release();
      await first;
      if (what === 'the session') {
        expect(await second).toBe('unauthenticated');
        expect(await state()).toEqual(before);
      } else {
        expect(await second).toEqual({ ok: false, code: 'stale_credential' });
        expect((await state()).proofs).toEqual([]);
        expect(await audits('identity.change_proof_given')).toEqual([]);
        expect(await audits('identity.change_proof_refused')).toHaveLength(1);
      }
    },
  );
});

describe('a deletion request shares the lock of the session, and nothing else', () => {
  it.each(['session', 'account'] as const)(
    'behind the %s it is refused as well, and its proof stays',
    async (lock) => {
      const me = await late(CUSTOMER_1);
      expect(await r.proofs.prove(me, credential(GOOGLE))).toMatchObject({ ok: true });
      await endsIn(me, 1_000);
      const before = await state();
      const release = await waits[lock](me);
      const answer = code(r.deletion.request(me, key(), { channel: 'app' }));
      await blocked(1);
      h.clock.advance(1_000);
      await release();
      expect(await answer).toBe('unauthenticated');
      expect(await state()).toEqual(before);
    },
  );
});

describe('what is not the end of the session', () => {
  it('an access token that runs out, or is renewed, while a change waits: the change is made', async () => {
    const facebook = await linked(CUSTOMER_1, FACEBOOK);
    const me = await late(CUSTOMER_1);
    h.clock.advance(14 * 60_000);
    await s.proofs.prove(me, { change: remove(facebook), credential: credential(GOOGLE) });
    const release = await waits.session(me);
    const renewal = h.sessions.refresh(me.refreshToken);
    await blocked(1);
    const removal = s.identities.unlink(me, facebook);
    await blocked(2);
    h.clock.advance(2 * 60_000);
    await release();
    expect(await renewal).not.toBeNull();
    expect(await removal).toEqual({ ok: true });
    expect(await h.sessions.authenticate(me.accessToken)).toMatchObject({ ok: false });
  });

  it('a renewal does not move the absolute end', async () => {
    const me = await session(CUSTOMER_1);
    await endsIn(me, 1_000);
    expect(await h.sessions.refresh(me.refreshToken)).not.toBeNull();
    h.clock.advance(1_000);
    expect(await code(s.identities.link(me, await confirmed(APPLE)))).toBe('unauthenticated');
  });

  it('a proof that runs out in a living session asks for another, and one that stands saves no ended session', async () => {
    const [me, tablet] = [await late(CUSTOMER_1), await late(CUSTOMER_1)];
    for (const who of [me, tablet])
      await s.proofs.prove(who, { change: add('apple'), credential: credential(GOOGLE) });
    await endsIn(tablet, 600_000);
    // Its tenth minute: the proofs still stand, and one of the sessions has just ended.
    h.clock.advance(600_000);
    expect(await t.standing(tablet)).not.toBeNull();
    expect(await code(s.identities.link(tablet, await confirmed(APPLE)))).toBe('unauthenticated');
    const release = await waits.session(me);
    const answer = s.identities.link(me, await confirmed(APPLE));
    await blocked(1);
    h.clock.advance(1);
    await release();
    expect(await answer).toEqual({ ok: false, code: 'reauthentication_required' });
    expect(await methodsOf(CUSTOMER_1)).toHaveLength(1);
  });
});
