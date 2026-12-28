import { describe, expect, it } from 'vitest';
import type { ClockReading } from '../src/clocks';
import { createSessionRefresher } from '../src/refresh';
import { createSignInFlow } from '../src/sign-in-flow';
import { readChallenge, standingAfterCheck, standingAfterResend } from '../src/sign-in/challenge';
import { recipient } from '../src/sign-in/countries';
import {
  RESEND_WAIT_MS,
  waitAfterCode,
  waitAfterRefusal,
  waitLeft,
  waitText,
} from '../src/sign-in/resend-wait';
import { ControlledStorage, ManualDeadline } from './support/controls';
import { FakeApi } from './support/fake-api';

/**
 * Another code for the same number, and the country of a number (owner decision 70, D7 and D8). The server
 * replaces the earlier code as soon as it accepts the request, so every test here also says what the app may
 * still believe about that code. The same against the real service: sign-in-resend.int.test.ts.
 */
const SEND = 'POST /v1/auth/phone/challenges';
const check = (n: number) => `${SEND}/ch-${n}/verify`;
const PHONE = '71 123 401';
const at = (steady: number, wall = steady): ClockReading => ({ steady, wall });

describe('the wait before another code', () => {
  const NAMED = '2027-01-12T08:01:00.000Z';
  const OPENED = Date.parse(NAMED) - RESEND_WAIT_MS;

  it('lasts until the moment the server named, where the clocks agree', () => {
    expect(waitAfterCode(NAMED, at(0, OPENED - 400), at(1000, OPENED + 600)).ms).toBe(59_400);
  });

  it.each([
    ['an hour ahead', 3_600_000, 59_000],
    ['an hour behind', -3_600_000, 60_000],
  ])('with the phone %s stays within what is certain', (_, off, ms) => {
    expect(waitAfterCode(NAMED, at(0, OPENED + off), at(1000, OPENED + 1000 + off)).ms).toBe(ms);
  });

  it('is over at once when the answer took longer than the wait', () => {
    expect(waitAfterCode(NAMED, at(0, OPENED), at(70_000, OPENED + 70_000)).ms).toBe(0);
  });

  it('counts sleep and a changed clock, and never grows', () => {
    const wait = { ms: 60_000, from: at(0, 1_000_000) };
    expect(waitLeft(wait, at(20_000, 1_020_000))).toBe(40_000);
    expect(waitLeft(wait, at(5_000, 1_045_000))).toBe(15_000); // steady stood still in sleep
    expect(waitLeft(wait, at(30_000, 0))).toBe(30_000); // the clock was set back
    expect(waitLeft(wait, at(5_000, 9_000_000))).toBe(0);
    expect(waitLeft(null, at(0))).toBe(0);
  });

  it.each([
    [90, 90_000],
    [0, 0],
    [undefined, RESEND_WAIT_MS],
    [-1, RESEND_WAIT_MS],
    [Number.NaN, RESEND_WAIT_MS],
    ['30', RESEND_WAIT_MS],
  ])('after a refusal that says %s seconds is %s ms', (seconds, ms) => {
    expect(waitAfterRefusal(seconds, at(0)).ms).toBe(ms);
  });

  it.each([
    [45_000, '00:45'],
    [44_001, '00:45'],
    [60_000, '01:00'],
    [3_900_000, '1:05:00'],
    [86_400_000, '24:00:00'],
  ])('%s ms reads %s', (ms, text) => {
    expect(waitText(ms)).toBe(text);
  });
});

describe('the answer to a request for a code', () => {
  const answer = {
    challengeId: 'ch-2',
    maskedPhone: '+961•••••01',
    resendAvailableAt: '2027-01-12T08:01:00.000Z',
    delivery: 'sent',
  };
  const earlier = { ...answer, challengeId: 'ch-1' } as Parameters<typeof readChallenge>[1];

  it('is taken with exactly the fields the app uses', () => {
    expect(readChallenge({ ...answer, devOnlyCode: '1' }, earlier)).toEqual(answer);
  });

  it.each<[string, unknown]>([
    ['nothing', null],
    ['a text', 'ok'],
    ['an empty object', {}],
    ['no challenge', { ...answer, challengeId: undefined }],
    ['a challenge that would leave its address', { ...answer, challengeId: '../sessions' }],
    ['no number', { ...answer, maskedPhone: '' }],
    ['no moment', { ...answer, resendAvailableAt: 'soon' }],
    ['an unknown delivery', { ...answer, delivery: 'failed' }],
    ['the code it should have replaced', { ...answer, challengeId: 'ch-1' }],
    ['the number of somebody else', { ...answer, maskedPhone: '+961•••••02' }],
  ])('counts as lost with %s', (_, body) => {
    expect(() => readChallenge(body, earlier)).toThrow();
  });

  it('says what a refused check and a failed request leave of the code', () => {
    expect(standingAfterCheck('invalid_code')).toBe('open');
    expect(standingAfterCheck('network')).toBe('open');
    expect(standingAfterCheck('challenge_expired')).toBe('expired');
    expect(standingAfterCheck('challenge_not_found')).toBe('expired');
    expect(standingAfterCheck('challenge_locked')).toBe('locked');
    expect(standingAfterResend({ code: 'network' }, 'open')).toBe('unconfirmed');
    expect(standingAfterResend({ status: 500 }, 'open')).toBe('unconfirmed');
    expect(standingAfterResend({ code: 'whatsapp_unreachable', status: 422 }, 'open')).toBe('notSent');
    expect(standingAfterResend({ code: 'verification_unavailable', status: 503 }, 'open')).toBe('notSent');
    expect(standingAfterResend({ code: 'rate_limited', status: 429 }, 'locked')).toBe('locked');
    expect(standingAfterResend({ status: 429 }, 'open')).toBe('open');
  });
});

describe('the country of a number', () => {
  it.each([
    ['71 123 401', 'LB', '+96171123401'],
    ['071123401', 'LB', '+96171123401'],
    ['03 123 456', 'LB', '+9613123456'],
    ['٧١ ١٢٣ ٤٠١', 'LB', '+96171123401'],
    ['050 123 4567', 'AE', '+971501234567'],
    ['50-123-4567', 'AE', '+971501234567'],
    // A number typed whole keeps its own prefix, whatever is chosen.
    ['+961 71 123 401', 'AE', '+96171123401'],
    ['00971501234567', 'LB', '+971501234567'],
    ['+33 6 39 98 12 34', 'LB', '+33639981234'],
    ['06 39 98 12 34', 'FR', '+33639981234'],
    ['0033639981234', 'FR', '+33639981234'],
    ['500 12345', 'KW', '+96550012345'],
    ['71 123 401', 'KW', null],
    ['12', 'LB', null],
    ['', 'LB', null],
  ] as const)('%s with %s goes to %s', (typed, country, number) => {
    expect(recipient(typed, country)).toBe(number);
  });
});

/** The code page of one customer, with the clocks in the test's hand. */
async function atCode() {
  const api = new FakeApi();
  const now = { steady: 1_000_000, wall: Date.parse('2026-12-15T10:00:00Z') };
  api.challenge.resendAvailableAt = '2026-12-15T10:01:00Z';
  const refresher = createSessionRefresher({
    http: api.http,
    storage: new ControlledStorage(),
    signOutDeadline: new ManualDeadline().start,
  });
  const flow = createSignInFlow({ call: api.call, refresher, clocks: () => ({ ...now }) });
  const passes = (ms: number) => {
    now.steady += ms;
    now.wall += ms;
    api.challenge.resendAvailableAt = new Date(now.wall + RESEND_WAIT_MS).toISOString();
  };
  await flow.start();
  flow.setPhone(PHONE);
  await flow.sendCode('en');
  const enter = async (code: string) => {
    flow.setCode(code);
    await flow.verify();
  };
  const left = () => waitLeft(flow.getState().wait, now);
  const challengeId = () => {
    const { step } = flow.getState();
    return step.kind === 'code' ? step.challenge.challengeId : null;
  };
  return { api, flow, passes, enter, left, challengeId };
}

describe('asking for another code', () => {
  it('waits for the server’s minute; earlier presses send nothing', async () => {
    const { api, flow, passes, left } = await atCode();
    expect(left()).toBe(60_000);
    await flow.resendCode('en');
    passes(59_999);
    await flow.resendCode('en');
    expect(api.count(SEND)).toBe(1);
    passes(1);
    expect(left()).toBe(0);
    expect(api.count(SEND)).toBe(1); // the end of the wait sends nothing by itself
    await flow.resendCode('ar');
    expect(api.challenges).toEqual([
      { phone: PHONE, country: 'LB', locale: 'en' },
      { phone: PHONE, country: 'LB', locale: 'ar' },
    ]);
  });

  it('replaces the challenge, forgets the typed code and waits anew', async () => {
    const { api, flow, passes, left, challengeId, enter } = await atCode();
    flow.setCode('123');
    passes(60_000);
    await flow.resendCode('en');
    expect(challengeId()).toBe('ch-2');
    expect(flow.getState()).toMatchObject({ code: '', standing: 'open', error: null, busy: false });
    expect(left()).toBe(60_000);
    await enter('123456');
    expect(api.requests.at(-1)).toBe(check(2));
    expect(flow.getState().step.kind).toBe('done');
  });

  it('sends one request however often it is pressed, and nothing else can start meanwhile', async () => {
    const { api, flow, passes } = await atCode();
    passes(60_000);
    const held = api.hold(SEND);
    const first = flow.resendCode('en');
    void flow.resendCode('en');
    flow.setCode('123456');
    void flow.verify();
    flow.back();
    expect(flow.getState()).toMatchObject({ busy: true, resending: true, code: '', step: { kind: 'code' } });
    held.release();
    await first;
    expect(api.count(SEND)).toBe(2);
    expect(api.count(check(1))).toBe(0);
    expect(flow.getState().resending).toBe(false);
  });

  it.each([
    ['challenge_expired', 'expired'],
    ['challenge_locked', 'locked'],
  ])('is the way on after %s: that code is not checked again', async (code, standing) => {
    const { api, flow, passes, enter, challengeId } = await atCode();
    api.answer(check(1), 410, { code });
    await enter('123456');
    expect(flow.getState()).toMatchObject({ standing, error: { code } });
    await flow.verify();
    flow.setCode('654321');
    expect(flow.getState().code).toBe('123456');
    expect(api.count(check(1))).toBe(1);
    passes(60_000);
    await flow.resendCode('en');
    expect([challengeId(), flow.getState().standing]).toEqual(['ch-2', 'open']);
  });

  it('takes the wait of a refusal for the limits, and leaves the code as it is', async () => {
    const { api, flow, passes, left, enter } = await atCode();
    passes(60_000);
    api.answer(SEND, 429, { code: 'rate_limited', retryAfterSeconds: 1800 });
    flow.setCode('123456');
    await flow.resendCode('en');
    expect(flow.getState()).toMatchObject({
      standing: 'open',
      code: '123456',
      error: { code: 'resend_limited' },
    });
    expect(left()).toBe(1_800_000);
    await flow.resendCode('en');
    expect(api.count(SEND)).toBe(2);
    await enter('123456');
    expect(flow.getState().step.kind).toBe('done');
  });

  it.each([
    [422, { code: 'whatsapp_unreachable' }, 60_000],
    [503, { code: 'verification_unavailable', retryAfterSeconds: 60 }, 60_000],
  ])('after a refusal to send (%s) no code is open', async (status, body, wait) => {
    const { api, flow, passes, left } = await atCode();
    passes(60_000);
    api.answer(SEND, status, body);
    flow.setCode('123');
    await flow.resendCode('en');
    expect(flow.getState()).toMatchObject({ standing: 'notSent', code: '', error: { code: body.code } });
    expect(left()).toBe(wait);
  });

  it('keeps nothing for a later customer: Back keeps the number, leaving the entry drops it', async () => {
    const { flow, passes } = await atCode();
    passes(60_000);
    flow.back();
    expect(flow.getState()).toMatchObject({ phone: PHONE, country: 'LB', wait: null, standing: 'open' });
    flow.back();
    expect(flow.getState()).toMatchObject({ phone: '', country: 'LB' });
  });
});

describe('a replacement whose answer is lost', () => {
  it('closes the earlier code, asks for nothing by itself, and recovers with the next request', async () => {
    const { api, flow, passes, enter, left, challengeId } = await atCode();
    passes(60_000);
    api.loseResponse(SEND); // the server made ch-2, ended ch-1 and sent the code of ch-2
    await flow.resendCode('en');
    expect(api.challenges).toHaveLength(2);
    expect(flow.getState()).toMatchObject({
      step: { kind: 'code' },
      standing: 'unconfirmed',
      error: { code: 'network' },
    });
    // The code of ch-2 arrives. The app does not know ch-2, and does not check the code against ch-1.
    await enter('123456');
    expect(api.count(check(1))).toBe(0);
    expect(left()).toBe(60_000);
    passes(59_999);
    await flow.resendCode('en');
    expect(api.count(SEND)).toBe(2);
    passes(1);
    expect(api.count(SEND)).toBe(2);
    await flow.resendCode('en');
    expect([challengeId(), flow.getState().standing]).toEqual(['ch-3', 'open']);
    await enter('123456');
    expect(flow.getState().step.kind).toBe('done');
  });

  it('stays closed when the next request meets the limits, and when that one is lost as well', async () => {
    const { api, flow, passes } = await atCode();
    passes(60_000);
    api.loseResponse(SEND);
    await flow.resendCode('en');
    passes(60_000);
    api.answer(SEND, 429, { code: 'rate_limited', retryAfterSeconds: 20 });
    await flow.resendCode('en');
    expect(flow.getState()).toMatchObject({ standing: 'unconfirmed', error: { code: 'resend_limited' } });
    passes(20_000);
    api.dropRequest(SEND);
    await flow.resendCode('en');
    expect(flow.getState().standing).toBe('unconfirmed');
  });

  it.each([
    ['a server error', 500, { status: 500 }],
    ['an unusable answer', 201, { challengeId: 'ch-2' }],
    [
      'an answer about the same code',
      201,
      {
        challengeId: 'ch-1',
        maskedPhone: '+961•••••01',
        resendAvailableAt: '2026-12-15T10:02:00Z',
        delivery: 'sent',
      },
    ],
  ])('counts the same after %s', async (_, status, body) => {
    const { api, flow, passes } = await atCode();
    passes(60_000);
    api.answer(SEND, status, body);
    await flow.resendCode('en');
    expect(flow.getState()).toMatchObject({ standing: 'unconfirmed', code: '' });
  });
});
