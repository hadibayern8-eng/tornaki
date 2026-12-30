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
 *
 * Owner decision 77B, C43.1-05: a proof that stood already, answered after a wait, and the same for deletion proofs.
 */
const t = createIdentityHarness();
const { h, db, r, s, now, reset, hold, blocked, credential, confirmed, session, late, linked } = t;
const { methodsOf, audits, sendCode, endsIn, state } = t;
const CUSTOMER_2 = SYNTHETIC_PERSONAS['synthetic-customer-2'].userId;
type Who = Awaited<ReturnType<typeof session>>;

beforeEach(() => reset());
afterAll(() => db.destroy());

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

/** The two kinds of proof, given by a provider that dates its confirmations. */
const kinds = {
  'a proof for a change': {
    prove: (who: Who, credential: string) => s.dated.prove(who, { change: add('apple'), credential }),
    until: async (who: Who) => (await t.standing(who))?.provedUntil ?? null,
    given: 'identity.change_proof_given',
  },
  'a deletion proof': {
    prove: (who: Who, credential: string) => s.datedDeletion.prove(who, credential),
    until: async (who: Who) => (await r.deletion.status(who)).verification.provedUntil,
    given: 'privacy.deletion_proof_given',
  },
} as const;
const googleAt = (time: number) => `${GOOGLE}@${time}`;
const ofSession = (all: Awaited<ReturnType<typeof state>>, { sessionId }: Who) => ({
  session: all.sessions.find(({ id }) => id === sessionId),
  proof: all.proofs.find(({ session_id }) => session_id === sessionId),
});

describe.each(Object.keys(kinds) as (keyof typeof kinds)[])(
  '%s, while the same confirmation is being used in another session (C43.1-05)',
  (kind) => {
    const { prove, until, given } = kinds[kind];

    /**
     * The tablet uses a confirmation and is stopped before its end; this session presents the same one and waits for
     * the record. `standingFor`: how long the proof that this session already has still counts then.
     */
    async function waiting(input: { standingFor?: number; endsIn?: number; fails?: boolean; age?: number }) {
      const [tablet, me] = [await late(CUSTOMER_1), await late(CUSTOMER_1)];
      let stood: string | null = null;
      if (input.standingFor !== undefined) {
        expect(await prove(me, googleAt(now() - 600_000 + input.standingFor))).toMatchObject({ ok: true });
        stood = await until(me);
      }
      if (input.endsIn !== undefined) await endsIn(me, input.endsIn);
      if (input.fails) {
        await t.pool.query(`CREATE FUNCTION fail_0077b() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
          IF NEW.details->>'sessionId' = '${tablet.sessionId}' THEN RAISE EXCEPTION 'staged'; END IF; RETURN NEW; END $$`);
        await t.pool.query(
          'CREATE TRIGGER fail_0077b BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION fail_0077b()',
        );
      }
      const by = googleAt(now() - (input.age ?? 0));
      const before = await state();
      const release = await hold('LOCK TABLE audit_events IN SHARE MODE', []);
      const first = prove(tablet, by).then(
        ({ ok }) => ok,
        () => 'failed' as const,
      );
      await blocked(1);
      const answer = prove(me, by).catch((error: unknown) => code(Promise.reject(error)));
      await blocked(2);
      return {
        me,
        stood,
        before,
        async after(ms: number) {
          h.clock.advance(ms);
          await release();
          expect(await first).toBe(input.fails ? 'failed' : true);
          return answer;
        },
      };
    }

    it.each([999, 1_000])(
      'the proof that stood is the answer, unchanged, after %i of its last 1000 ms',
      async (ms) => {
        const { me, stood, before, after } = await waiting({ standingFor: 1_000 });
        expect(await after(ms)).toMatchObject({ ok: true, proof: { provedUntil: stood } });
        expect(ofSession(await state(), me)).toEqual(ofSession(before, me));
      },
    );

    it('a proof that ended meanwhile is no answer, and is neither renewed nor replaced', async () => {
      const { me, before, after } = await waiting({ standingFor: 1_000 });
      expect(await after(1_001)).toEqual({ ok: false, code: 'stale_credential' });
      expect(await until(me)).toBeNull();
      expect(ofSession(await state(), me)).toEqual(ofSession(before, me));
    });

    it('a session that ended meanwhile gets no answer from a proof that still stands', async () => {
      const { me, before, after } = await waiting({ standingFor: 60_000, endsIn: 1_000 });
      expect(await after(1_000)).toBe('unauthenticated');
      expect(ofSession(await state(), me)).toEqual(ofSession(before, me));
    });

    it('a millisecond before the end of the session it does', async () => {
      const { stood, after } = await waiting({ standingFor: 60_000, endsIn: 1_000 });
      expect(await after(999)).toMatchObject({ ok: true, proof: { provedUntil: stood } });
    });

    it('if the other use fails, the confirmation gives a new proof, counted from its own time', async () => {
      const { me, before, after } = await waiting({ standingFor: 1_000, fails: true });
      const end = new Date(now() + 600_000).toISOString();
      expect(await after(1_001)).toMatchObject({ ok: true, proof: { provedUntil: end } });
      expect(await until(me)).toBe(end);
      expect(await audits(given)).toHaveLength(
        before.events.filter(({ action }) => action === given).length + 1,
      );
    });

    it('if the other use fails after this session ended, nothing is left of either', async () => {
      const { before, after } = await waiting({ endsIn: 1_000, fails: true });
      expect(await after(1_000)).toBe('unauthenticated');
      expect(await state()).toEqual(before);
    });

    it.each([
      [1_000, true],
      [1_001, false],
    ])(
      'if the other use fails after %i of the last 1000 ms of the confirmation, a proof is given: %s',
      async (ms, ok) => {
        const { me, after } = await waiting({ age: 599_000, fails: true });
        expect(await after(ms)).toMatchObject(ok ? { ok } : { ok, code: 'stale_credential' });
        expect((await until(me)) !== null).toBe(ok);
        expect(await audits(given)).toHaveLength(ok ? 1 : 0);
      },
    );
  },
);

it('a confirmation being used elsewhere moves no proof to another change, whether that stands or has ended', async () => {
  for (const ms of [0, 1_001]) {
    await reset();
    const [tablet, me] = [await late(CUSTOMER_1), await late(CUSTOMER_1)];
    await s.dated.prove(me, { change: add('apple'), credential: googleAt(now() - 599_000) });
    const by = { change: add('facebook'), credential: googleAt(now()) };
    const release = await hold('LOCK TABLE audit_events IN SHARE MODE', []);
    const first = s.dated.prove(tablet, by);
    await blocked(1);
    const second = s.dated.prove(me, by);
    await blocked(2);
    h.clock.advance(ms);
    await release();
    expect(await first).toMatchObject({ ok: true });
    expect(await second).toEqual({ ok: false, code: 'stale_credential' });
    expect(await t.standing(me)).toEqual(ms === 0 ? expect.objectContaining({ change: add('apple') }) : null);
  }
});

describe('a deletion request behind one of another session that then fails', () => {
  async function waiting() {
    const me = await late(CUSTOMER_1);
    const other = await t.pool.connect();
    await other.query('BEGIN');
    await other.query(
      `INSERT INTO deletion_requests (user_id, reference, channel, status, pending_summary, verified_at, confirmed_at,
         acknowledged_at, operation_key)
       VALUES ($1, 'ABCDEFGH', 'app', 'received', '{}', $2, $2, $2, $3)`,
      [CUSTOMER_1, new Date(now()), key()],
    );
    return {
      me,
      async after(ms: number) {
        const before = await state();
        const answer = r.deletion.request(me, key(), { channel: 'app' }).then(
          () => 'recorded',
          (error: unknown) => code(Promise.reject(error)),
        );
        await blocked(1);
        h.clock.advance(ms);
        await other.query('ROLLBACK');
        other.release();
        return { answer: await answer, before };
      },
    };
  }
  it.each([
    ['the proof', 1_000, 'recorded'],
    ['the proof', 1_001, 'reauthentication_required'],
    ['the session', 999, 'recorded'],
    ['the session', 1_000, 'unauthenticated'],
  ])('%s, after %i of its last 1000 ms: %s', async (what, ms, expected) => {
    const { me, after } = await waiting();
    const proved = now() - (what === 'the proof' ? 599_000 : 0);
    expect(await s.datedDeletion.prove(me, googleAt(proved))).toMatchObject({ ok: true });
    if (what === 'the session') await endsIn(me, 1_000);
    const { answer, before } = await after(ms);
    expect(answer).toBe(expected);
    if (expected !== 'recorded') expect(await state()).toEqual(before);
    else expect((await state()).requests).toHaveLength(1);
  });
});
