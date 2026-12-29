import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  freePort,
  resetTestDatabase,
  startNode,
  TEST_CODE_KEYS,
  testDatabaseUrl,
  testPool,
  waitFor,
  type RunningProcess,
} from '../../../tests/support/integration.js';
import { createSessionRefresher } from '../src/refresh';
import { createSignInFlow } from '../src/sign-in-flow';
import { recipient, shownBefore, type PhoneCountry } from '../src/sign-in/countries';
import { waitLeft } from '../src/sign-in/resend-wait';
import { createTransport } from '../src/transport';
import { ControlledStorage } from './support/controls';

/**
 * Another WhatsApp code against the built API on real PostgreSQL (owner decision 70, D7): the app's own
 * transport and sign-in flow, and what the server's rows say afterwards. The fake sender writes each code to a
 * folder of this test. A minute is staged by moving the app's clocks and removing the server's counter of that
 * minute (the API runs on the system clock). Reserved synthetic numbers only; no code is printed.
 */
const API = 'apps/api/dist/main.js';
const pool = testPool();
const network = globalThis.fetch;

let apiProcess: RunningProcess;
let base: string;
let sink: string;

beforeAll(async () => {
  await resetTestDatabase(pool);
  sink = await mkdtemp(join(tmpdir(), 'tornaki-resend-codes-'));
  const port = await freePort();
  apiProcess = startNode(API, {
    PORT: String(port),
    APP_ENV: 'test',
    AUTH_MODE: 'fake',
    WHATSAPP_MODE: 'fake',
    MFA_MODE: 'fake',
    LOCAL_CODE_SINK_DIR: sink,
    VERIFICATION_CODE_KEYS: TEST_CODE_KEYS,
    DATABASE_URL: testDatabaseUrl(),
  });
  base = `http://127.0.0.1:${port}`;
  await waitFor(async () => ((await fetch(`${base}/v1/health/ready`)).ok ? true : undefined), {
    what: `API ready. Output:\n${apiProcess.output()}`,
  });
});

afterAll(async () => {
  globalThis.fetch = network;
  await apiProcess?.stop();
  await pool.end();
  if (sink) await rm(sink, { recursive: true, force: true });
});

interface Row {
  id: string;
  superseded: boolean;
  consumed: boolean;
  attempts: number;
}
const challenges = async (e164: string) =>
  (
    await pool.query<Row>(
      `SELECT id, superseded_at IS NOT NULL AS superseded, consumed_at IS NOT NULL AS consumed,
              attempts FROM phone_challenges WHERE e164 = $1 ORDER BY created_at`,
      [e164],
    )
  ).rows;

/** The codes the fake WhatsApp delivered to a number, oldest first. */
async function delivered(e164: string): Promise<string[]> {
  const files = (await readdir(sink)).filter((name) => name.startsWith(`${e164.slice(1)}-`)).sort();
  const texts = await Promise.all(files.map((name) => readFile(join(sink, name), 'utf8')));
  return texts.map((text) => (JSON.parse(text) as { code: string }).code);
}

/** The app at the code page of a number. `lose` drops the next answer after the server gave it. */
async function atCode(number: string) {
  const now = { steady: 0, wall: Date.now() };
  let lose = false;
  const sent: string[] = [];
  globalThis.fetch = async (input, init) => {
    const response = await network(input, init);
    sent.push(`${init?.method} ${new URL(String(input)).pathname} ${response.status}`);
    if (!lose) return response;
    lose = false;
    await response.text();
    throw new TypeError('Network request failed');
  };
  const { call, http } = createTransport(base);
  const storage = new ControlledStorage();
  const flow = createSignInFlow({
    call,
    refresher: createSessionRefresher({ http, storage }),
    clocks: () => ({ ...now }),
  });
  await flow.start();
  flow.setPhone(number);
  await flow.sendCode('ar');
  const challengeId = () => {
    const { step } = flow.getState();
    return step.kind === 'code' ? step.challenge.challengeId : null;
  };
  return {
    flow,
    storage,
    sent,
    challengeId,
    loseNext: () => (lose = true),
    left: () => waitLeft(flow.getState().wait, now),
    async minutePasses() {
      now.steady += 60_000;
      now.wall += 60_000;
      await pool.query(
        `DELETE FROM rate_limit_counters WHERE window_end - window_start = interval '1 minute'`,
      );
    },
    async enter(code: string | undefined) {
      flow.setCode(code ?? '');
      await flow.verify();
    },
  };
}

describe('another code', () => {
  it('replaces the earlier one on the server, and the newest signs in', async () => {
    const number = '+12025550101';
    const app = await atCode(number);
    const first = app.challengeId();
    await app.minutePasses();
    await app.flow.resendCode('ar');
    const rows = await challenges(number);
    expect(rows).toMatchObject([{ id: first, superseded: true }, { superseded: false }]);
    expect(app.challengeId()).toBe(rows[1]?.id);
    const [old, fresh] = await delivered(number);
    if (old !== fresh) {
      await app.enter(old);
      expect(app.flow.getState()).toMatchObject({ standing: 'open', error: { code: 'invalid_code' } });
    }
    await app.enter(fresh);
    expect(app.flow.getState().step.kind).toBe('done');
    expect(app.storage.value).not.toBeNull();
  });

  it('whose answer is lost: the server has replaced the code, the app says so and recovers', async () => {
    const number = '+12025550107';
    const app = await atCode(number);
    const first = app.challengeId();
    await app.minutePasses();
    app.loseNext();
    await app.flow.resendCode('ar');

    // What happened on the server: the earlier challenge is dead, a second one is open, its code was sent.
    const rows = await challenges(number);
    expect(rows).toMatchObject([{ id: first, superseded: true }, { superseded: false }]);
    const codes = await delivered(number);
    expect(codes).toHaveLength(2);
    // What the app knows: only the first challenge. It closes it and asks for nothing by itself.
    expect(app.flow.getState()).toMatchObject({ standing: 'unconfirmed', error: { code: 'network' } });
    expect(app.challengeId()).toBe(first);
    const requests = app.sent.length;
    await app.enter(codes[1]);
    expect(app.sent).toHaveLength(requests);

    // Why the code is not tried: checked against the first challenge, the right code is refused for good.
    const tried = await network(`${base}/v1/auth/phone/challenges/${first}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: codes[1], client: 'mobile' }),
    });
    expect([tried.status, ((await tried.json()) as { code: string }).code]).toEqual([
      410,
      'challenge_expired',
    ]);

    // The way on is the customer's next request, within the same limits.
    expect(app.left()).toBeGreaterThan(0);
    await app.minutePasses();
    await app.flow.resendCode('ar');
    expect(app.flow.getState()).toMatchObject({ standing: 'open', error: null });
    expect(await challenges(number)).toMatchObject([
      { superseded: true },
      { superseded: true },
      { superseded: false },
    ]);
    await app.enter((await delivered(number)).at(-1));
    expect(app.flow.getState()).toMatchObject({ step: { kind: 'done' }, error: null });
  });

  it('beyond the server’s limits is refused with its wait, and the code in use still signs in', async () => {
    const number = '+12025550103';
    const app = await atCode(number);
    await app.minutePasses();
    // The day's ten requests are used up; the longest window decides the wait.
    await pool.query(
      `UPDATE rate_limit_counters SET hits = 10
        WHERE window_end - window_start = interval '1 day' AND bucket LIKE 'send:phone:%'`,
    );
    await app.flow.resendCode('ar');
    expect(app.sent.at(-1)).toBe('POST /v1/auth/phone/challenges 429');
    expect(app.flow.getState()).toMatchObject({ standing: 'open', error: { code: 'resend_limited' } });
    const seconds = app.flow.getState().error?.seconds;
    expect(seconds === undefined || app.left() === seconds * 1000).toBe(true);
    expect(app.left()).toBeLessThanOrEqual(86_400_000);
    expect(await challenges(number)).toMatchObject([{ superseded: false }]);
    expect(await delivered(number)).toHaveLength(1);
    await app.enter((await delivered(number))[0]);
    expect(app.flow.getState().step.kind).toBe('done');
  });

  it('is the way on after five wrong codes', async () => {
    const number = '+12025550104';
    const app = await atCode(number);
    const [right] = await delivered(number);
    const wrong = right === '000000' ? '111111' : '000000';
    for (let n = 0; n < 5; n += 1) await app.enter(wrong);
    if (app.flow.getState().standing === 'open') await app.enter(right);
    expect(app.flow.getState()).toMatchObject({ standing: 'locked', error: { code: 'challenge_locked' } });
    await app.minutePasses();
    await app.flow.resendCode('ar');
    await app.enter((await delivered(number)).at(-1));
    expect(app.flow.getState().step.kind).toBe('done');
  });

  it('that has expired is closed, and another follows', async () => {
    const number = '+12025550105';
    const app = await atCode(number);
    await pool.query(
      `UPDATE phone_challenges SET created_at = created_at - interval '11 minutes',
              expires_at = expires_at - interval '11 minutes' WHERE e164 = $1`,
      [number],
    );
    await app.enter((await delivered(number))[0]);
    expect(app.flow.getState()).toMatchObject({ standing: 'expired', error: { code: 'challenge_expired' } });
    await app.minutePasses();
    await app.flow.resendCode('ar');
    expect(app.flow.getState().standing).toBe('open');
  });

  it('whose delivery WhatsApp does not confirm can be entered, and be asked for again', async () => {
    const number = '+12025550193';
    const app = await atCode(number);
    expect(app.flow.getState().step).toMatchObject({ kind: 'code', challenge: { delivery: 'uncertain' } });
    await app.enter((await delivered(number))[0]);
    expect(app.flow.getState().step.kind).toBe('done');
  });
});

describe('a number and its country', () => {
  // Each number is another customer: the hourly limit of one address is not what is tested here.
  beforeEach(() => pool.query('DELETE FROM rate_limit_counters'));

  it.each<[string, PhoneCountry]>([
    ['71 123 401', 'LB'],
    ['050 123 4567', 'AE'],
    ['06 39 98 12 34', 'FR'],
    ['٥٠٠ ١٢٣٤٥', 'KW'],
    ['050 123 4568', 'SA'],
    ['(416) 555-0123', 'CA'],
    ['+1 416 555 0124', 'LB'],
    ['+61 412 345 678', 'LB'],
    ['0033 639 981 235', 'LB'],
  ])('%s with %s reaches the server as the number the page showed', async (typed, country) => {
    const { call, http } = createTransport(base);
    globalThis.fetch = network;
    const flow = createSignInFlow({
      call,
      refresher: createSessionRefresher({ http, storage: new ControlledStorage() }),
    });
    await flow.start();
    flow.setCountry(country);
    flow.setPhone(typed);
    await flow.sendCode('en');
    // The fake sender serves its reserved numbers only, so nothing is sent; the challenge names the number.
    expect(flow.getState().error).toEqual({ code: 'whatsapp_unreachable' });
    expect(await challenges(recipient(flow.getState().phone, flow.getState().country) ?? '')).toMatchObject([
      { superseded: true },
    ]);
  });

  /** Owner decision 71C, C3-05: what stands beside a shared code changes the flag, never the one request or its number. */
  it.each<[string, PhoneCountry | null, PhoneCountry | null, string]>([
    ['a country taken from the number before', null, null, '+1 800 555 1212'],
    ['Canada chosen', 'CA', 'CA', '+1 800 555 1213'],
    ['the United States chosen, with 00', 'US', 'US', '001 800 555 1214'],
    ['Christmas Island chosen', 'CX', 'CX', '+61 412 345 679'],
  ])('%s: the ambiguous number reaches the server whole, once', async (_name, chosen, beside, typed) => {
    const { call, http } = createTransport(base);
    globalThis.fetch = network;
    const flow = createSignInFlow({
      call,
      refresher: createSessionRefresher({ http, storage: new ControlledStorage() }),
    });
    await flow.start();
    if (chosen) flow.setCountry(chosen);
    else flow.setPhone('+1 416 555 0123');
    flow.setPhone(typed);
    const { phone, country, countryFrom } = flow.getState();
    expect(shownBefore(phone, country, countryFrom)).toEqual({ country: beside, prefix: null });
    const before = await pool.query('SELECT count(*)::int AS n FROM phone_challenges');
    await flow.sendCode('en');
    const number = `+${typed.replace(/\D/g, '').replace(/^00/, '')}`;
    expect(await challenges(number)).toHaveLength(1);
    const after = await pool.query('SELECT count(*)::int AS n FROM phone_challenges');
    expect(after.rows[0].n).toBe(before.rows[0].n + 1);
  });
});
