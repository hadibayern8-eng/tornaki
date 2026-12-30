import { beforeEach, describe, expect, it } from 'vitest';
import type { ProofMethod } from '@tornaki/domain/rewards';
import { createCustomerFlow, type CustomerFlow } from '../src/customer-flow';
import { failureText, pendingText } from '../src/deletion/deletion-text';
import { createVerificationFlow, type VerificationFlow } from '../src/deletion/verification-flow';
import { flush } from './support/controls';
import {
  ASK_CODE,
  CHECK_CODE,
  DeletionServer,
  MASKED,
  PROOF,
  PROVE,
  READ,
  SUBMIT,
} from './support/deletion-server';
import { FakeApi } from './support/fake-api';

/**
 * The proof of identity before a deletion request (owner decision 75, section 7), without React: which way it goes,
 * and that nothing on it sends the request. The clocks are the test's own. Synthetic data only.
 */
const START = Date.parse('2026-12-14T09:30:00.000Z');
const PERSONAS = 'GET /v1/auth/fake/personas';
const CONFIG = 'GET /v1/auth/config';
const OPEN_CODE = { standing: 'open', digits: '' };

let api: FakeApi;
let server: DeletionServer;
let customer: CustomerFlow;
let proof: VerificationFlow;
let now: number;
const state = () => proof.getState();
const clocks = () => ({ steady: now - START, wall: now });
const choose = (method: ProofMethod, locale: 'en' | 'ar' = 'en') => proof.choose(method, locale);
const proved = () => {
  const { deletion } = customer.getState();
  return deletion.status === 'ready' && deletion.value.verification?.provedUntil !== null;
};

beforeEach(async () => {
  now = START;
  api = new FakeApi();
  server = new DeletionServer(api);
  const call = server.call();
  customer = createCustomerFlow({ call });
  proof = createVerificationFlow({
    call,
    clocks,
    status: { shown: () => customer.getState().deletion, read: customer.checkDeletion },
  });
  customer.selectTab('deletion');
  await flush();
});
/** On the choice, then with a code asked for and typed. */
const withCode = async (digits = '123456') => {
  proof.begin();
  await choose('phone');
  proof.setDigits(digits);
};
const withPeople = async () => {
  proof.begin();
  await choose('google');
  const [person] = state().people;
  if (!person) throw new Error('nobody to choose');
  return person;
};

describe('where the way begins', () => {
  it('leads to the proof, or past it when the sign-in is recent or a proof still counts', async () => {
    proof.begin();
    expect(state()).toMatchObject({ page: 'verify', view: 'methods' });
    proof.cancel();
    server.recent = true;
    await customer.checkDeletion();
    proof.begin();
    expect(state().page).toBe('submit');
    proof.cancel();
    server.recent = false;
    server.proved = true;
    await customer.checkDeletion();
    proof.begin();
    expect(state().page).toBe('submit');
  });

  it('does not begin on a status that is out of date', async () => {
    server.refuse(READ, 503);
    await customer.checkDeletion();
    proof.begin();
    expect(state().page).toBe('start');
  });
});

describe('a WhatsApp code', () => {
  it('goes to the number the server holds: the app names the language only', async () => {
    proof.begin();
    let body: unknown;
    const call = api.call;
    api.call = ((...args: Parameters<typeof call>) => {
      if (args[1] === `${PROOF}/phone`) body = args[2];
      return call(...args);
    }) as typeof call;
    await choose('phone', 'ar');
    expect(body).toEqual({ locale: 'ar' });
    expect(state()).toMatchObject({
      view: 'code',
      code: { ...OPEN_CODE, challenge: { maskedPhone: MASKED } },
    });
  });

  it('confirms, forgets the code, and leads to the question without sending anything', async () => {
    await withCode('١٢٣٤٥٦7');
    expect(state().code?.digits).toBe('123456');
    await proof.checkCode();
    expect(state()).toMatchObject({ page: 'submit', view: 'methods', code: null, busy: null, error: null });
    expect(proved()).toBe(true);
    expect(api.count(SUBMIT)).toBe(0);
  });

  it('an incomplete one is not sent', async () => {
    await withCode('12345');
    await proof.checkCode();
    expect(api.count(CHECK_CODE)).toBe(0);
  });

  it('a wrong one can be corrected; the attempts left are told', async () => {
    await withCode();
    server.refuse(CHECK_CODE, 400, 'invalid_code', { attemptsRemaining: 3 });
    await proof.checkCode();
    expect(state()).toMatchObject({
      page: 'verify',
      view: 'code',
      code: { standing: 'open' },
      error: { code: 'invalid_code', attempts: 3 },
    });
    await proof.checkCode();
    expect(state().page).toBe('submit');
  });

  it.each([
    ['challenge_expired', 410, 'expired'],
    ['challenge_locked', 423, 'locked'],
  ])('%s ends it; the next one replaces it', async (code, status, standing) => {
    await withCode();
    server.refuse(CHECK_CODE, status, code);
    await proof.checkCode();
    expect(state()).toMatchObject({ code: { standing, digits: '' }, error: { code } });
    proof.setDigits('123456');
    await proof.checkCode();
    expect(api.count(CHECK_CODE)).toBe(1);
    now += 60_000;
    server.resendAvailableAt = new Date(now + 60_000).toISOString();
    await proof.resend('en');
    expect(state()).toMatchObject({ code: OPEN_CODE, error: null });
    expect(server.codes).toBe(2);
  });

  it('another is asked for only after the wait, and going back and choosing it again sends none', async () => {
    await withCode();
    await proof.resend('en');
    expect(proof.back()).toBe(true);
    expect(state()).toMatchObject({ view: 'methods', code: { digits: '' } });
    await choose('phone');
    expect(state().view).toBe('code');
    expect(server.codes).toBe(1);
    now += 60_000;
    server.resendAvailableAt = new Date(now + 60_000).toISOString();
    await proof.resend('en');
    expect(server.codes).toBe(2);
  });

  it('too many: the wait the server names, and the code before still serves', async () => {
    await withCode();
    now += 60_000;
    server.refuse(ASK_CODE, 429, 'rate_limited', { retryAfterSeconds: 3600 });
    await proof.resend('en');
    expect(state()).toMatchObject({
      code: { standing: 'open', wait: { ms: 3_600_000 } },
      error: { code: 'resend_limited' },
    });
    now += 3_599_000;
    await proof.resend('en');
    expect(api.count(ASK_CODE)).toBe(2);
  });

  it('a first one that is not sent leaves the choice', async () => {
    proof.begin();
    server.refuse(ASK_CODE, 503, 'verification_unavailable');
    await choose('phone');
    expect(state()).toMatchObject({
      view: 'methods',
      code: null,
      error: { code: 'verification_unavailable' },
    });
  });

  it.each([
    ['empty', null],
    ['without the time of the next', { challengeId: '70000000-0000-4000-8000-000000000001' }],
  ])('an answer to the request that is %s counts as lost', async (_, answer) => {
    proof.begin();
    server.answer(ASK_CODE, answer);
    await choose('phone');
    expect(state()).toMatchObject({ view: 'methods', code: null, error: { code: 'network' } });
  });
});

describe('Google, Apple and Facebook', () => {
  it('shows who can confirm there, and gives the answer to the proof only', async () => {
    const person = await withPeople();
    expect(state()).toMatchObject({ view: 'people', people: [{ id: 'cashier-a', method: 'google' }] });
    await proof.confirmAs(person);
    expect(state()).toMatchObject({ page: 'submit', people: [], error: null });
    expect(api.count('POST /v1/auth/sessions')).toBe(0);
    expect(api.count(SUBMIT)).toBe(0);
  });

  it('turning back confirms nothing', async () => {
    await withPeople();
    expect(proof.back()).toBe(true);
    expect(state()).toMatchObject({ page: 'verify', view: 'methods', cancelled: true });
    expect(api.count(PROVE)).toBe(0);
    expect(proof.back()).toBe(true);
    expect(state()).toMatchObject({ page: 'start', cancelled: true });
    expect(proof.back()).toBe(false);
  });

  it('another account is refused, and the choice stays', async () => {
    const person = await withPeople();
    server.refuse(PROVE, 403, 'identity_not_linked');
    await proof.confirmAs(person);
    expect(state()).toMatchObject({ page: 'verify', view: 'people', error: { code: 'identity_not_linked' } });
    expect(proved()).toBe(false);
  });

  it.each([
    ['unavailable', () => server.refuse(PROVE, 503, 'identity_provider_unavailable')],
    ['an old sign-in', () => server.refuse(PROVE, 403, 'stale_credential')],
    ['refused', () => server.refuse(PROVE, 401, 'invalid_credential')],
    ['too many', () => server.refuse(PROVE, 429, 'rate_limited', { retryAfterSeconds: 600 })],
  ])('%s: nothing is confirmed, and trying again repeats the proof only', async (_, refuse) => {
    const person = await withPeople();
    refuse();
    await proof.confirmAs(person);
    expect(state()).toMatchObject({ page: 'verify', busy: null });
    expect(state().error?.code).toBeTruthy();
    await proof.confirmAs(person);
    expect(state().page).toBe('submit');
    expect(api.count(SUBMIT)).toBe(0);
  });

  it('without the local provider the method is said to be unavailable', async () => {
    proof.begin();
    api.answer(CONFIG, 200, { authMode: 'cognito', apiPhoneSignIn: false });
    await choose('google');
    expect(state()).toMatchObject({ view: 'methods', error: { code: 'identity_provider_unavailable' } });
    expect(api.count(PERSONAS)).toBe(0);
  });

  it('a list that cannot be read is a failure, not an empty list', async () => {
    proof.begin();
    api.answer(PERSONAS, 200, { personas: [{ id: 7 }] });
    await choose('google');
    expect(state()).toMatchObject({ view: 'methods', error: { code: 'network' } });
  });
});

/** C4.2-01 and C4.2-02 (owner decision 75C): what the app presents, and what it takes for an answer. */
describe('one confirmation, presented as one', () => {
  const sent = () => api.sent.filter(({ key }) => key === PROVE).map(({ body }) => body);

  it('after a lost answer the same one is presented again, not a new one', async () => {
    const person = await withPeople();
    api.dropRequest(PROVE);
    await proof.confirmAs(person);
    server.refuse(PROVE, 503);
    await proof.confirmAs(person);
    expect(state()).toMatchObject({ page: 'verify', error: {} });
    await proof.confirmAs(person);
    expect(state().page).toBe('submit');
    const [first, second, third] = sent();
    expect(first).toEqual({ credential: expect.stringMatching(/^fake-cashier-a\.[\w-]{8,128}$/) });
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it('found accepted in the status, it is over: after its proof has ended the customer confirms anew', async () => {
    api.loseResponse(PROVE);
    await proof.confirmAs(await withPeople());
    expect(state().page).toBe('submit');
    server.proved = false;
    await customer.checkDeletion();
    await choose('google');
    const [person] = state().people;
    if (!person) throw new Error('nobody to choose');
    await proof.confirmAs(person);
    const [first, second] = sent();
    expect(second).not.toEqual(first);
  });

  it('too many attempts say nothing about it either', async () => {
    const person = await withPeople();
    server.refuse(PROVE, 429, 'rate_limited', { retryAfterSeconds: 60 });
    await proof.confirmAs(person);
    await proof.confirmAs(person);
    const [first, second] = sent();
    expect(second).toEqual(first);
  });

  it.each([
    [403, 'stale_credential'],
    [403, 'identity_not_linked'],
    [401, 'invalid_credential'],
  ])(
    'after %i %s, also of one whose answer was lost before, the customer confirms anew',
    async (status, code) => {
      const person = await withPeople();
      api.dropRequest(PROVE);
      await proof.confirmAs(person);
      server.refuse(PROVE, status, code);
      await proof.confirmAs(person);
      await proof.confirmAs(person);
      const [first, second, third] = sent();
      expect(second).toEqual(first);
      expect(third).not.toEqual(first);
      expect(state().page).toBe('submit');
    },
  );

  it('confirming again later is a new one, and so is leaving and coming back', async () => {
    await proof.confirmAs(await withPeople());
    proof.cancel();
    server.proved = false;
    await customer.checkDeletion();
    api.dropRequest(PROVE);
    await proof.confirmAs(await withPeople());
    proof.cancel();
    await proof.confirmAs(await withPeople());
    expect(new Set(sent().map((body) => JSON.stringify(body))).size).toBe(3);
  });
});

describe('answers that belong to something else (C4.2-02)', () => {
  const UNTIL = '2026-12-14T09:40:00.000Z';

  it('a code checked gives a proof by WhatsApp, or none', async () => {
    await withCode();
    server.answer(CHECK_CODE, { method: 'google', provedUntil: UNTIL });
    await proof.checkCode();
    expect(state()).toMatchObject({ page: 'verify', view: 'code', error: { code: 'network' } });
  });

  it('a provider confirms itself, or names the proof that already stands; never a method nobody offered', async () => {
    const person = await withPeople();
    server.answer(PROVE, { method: 'apple', provedUntil: UNTIL });
    await proof.confirmAs(person);
    expect(state()).toMatchObject({ page: 'verify', error: { code: 'network' } });
    server.proved = true;
    server.answer(PROVE, { method: 'phone', provedUntil: UNTIL });
    await proof.confirmAs(person);
    expect(state()).toMatchObject({ page: 'submit', error: null });
  });

  it('a code for another number than the one offered is not asked for', async () => {
    proof.begin();
    const reads = api.count(READ);
    server.answer(ASK_CODE, {
      challengeId: '70000000-0000-4000-8000-000000000009',
      maskedPhone: '+961•••••77',
      expiresAt: UNTIL,
      resendAvailableAt: '2026-12-14T09:31:00.000Z',
      delivery: 'sent',
    });
    await choose('phone');
    expect(state()).toMatchObject({ view: 'methods', code: null, error: { code: 'network' } });
    // The number may have changed since: the server is asked which one it is.
    expect(api.count(READ)).toBe(reads + 1);
  });

  it.each([
    ['nobody by name', [{ id: 'cashier-a', displayName: '', method: 'google' }]],
    ['an id that is none', [{ id: 'a b', displayName: 'Synthetic', method: 'google' }]],
    ['a method nobody knows', [{ id: 'cashier-a', displayName: 'Synthetic', method: 'fax' }]],
    [
      'the same person twice',
      [1, 2].map(() => ({ id: 'cashier-a', displayName: 'Synthetic', method: 'google' })),
    ],
  ])('people that cannot be shown: %s', async (_, personas) => {
    proof.begin();
    api.answer(PERSONAS, 200, { personas });
    await choose('google');
    expect(state()).toMatchObject({ view: 'methods', people: [], error: { code: 'network' } });
  });
});

describe('answers that are lost or late', () => {
  it('a proof accepted without the app hearing of it is found in the status', async () => {
    await withCode();
    api.loseResponse(CHECK_CODE);
    await proof.checkCode();
    expect(state()).toMatchObject({ page: 'submit', error: null });
    expect(api.count(CHECK_CODE)).toBe(1);
  });

  it('a code already used is refused as expired, and the proof it gave still counts', async () => {
    await withCode();
    server.proved = true;
    server.refuse(CHECK_CODE, 410, 'challenge_expired');
    await proof.checkCode();
    expect(state()).toMatchObject({ page: 'submit', error: null });
  });

  it('one that did not arrive stays where it is', async () => {
    await withCode();
    api.dropRequest(CHECK_CODE);
    await proof.checkCode();
    expect(state()).toMatchObject({
      view: 'code',
      code: { standing: 'open', digits: '123456' },
      error: { code: 'network' },
    });
  });

  it('an answer that is no proof is no proof, unless the status shows one', async () => {
    const person = await withPeople();
    server.answer(PROVE, { method: 'google' });
    await proof.confirmAs(person);
    expect(state()).toMatchObject({ page: 'verify', error: { code: 'network' } });
  });

  it('left before the answer: no page changes, and the proof is known all the same', async () => {
    await withCode();
    const held = api.hold(CHECK_CODE, 'after');
    const checking = proof.checkCode();
    await held.reached;
    proof.cancel();
    const shown = state();
    held.release();
    await checking;
    expect(state()).toBe(shown);
    expect(proved()).toBe(true);
    proof.begin();
    expect(state().page).toBe('submit');
  });

  it('repeated presses give one proof', async () => {
    await withCode();
    await Promise.all([proof.checkCode(), proof.checkCode(), proof.checkCode()]);
    expect(api.count(CHECK_CODE)).toBe(1);
  });

  it('accepted while the status cannot be read: the question waits for the server', async () => {
    await withCode();
    server.refuse(READ, 503);
    await proof.checkCode();
    expect(state().page).toBe('submit');
    expect(customer.getState().deletion).toMatchObject({ stale: {} });
    await customer.requestDeletion();
    expect(api.count(SUBMIT)).toBe(0);
    await customer.checkDeletion();
    await customer.requestDeletion();
    expect(server.records).toBe(1);
  });
});

describe('the words', () => {
  const pending = (pendingRewards: number, openComplaints = 0, pendingOutageClaims = 0) => ({
    pendingRewards,
    openComplaints,
    pendingOutageClaims,
  });
  it('what is left, in correct numbers, and nothing about none', () => {
    expect(pendingText('en', pending(0))).toBeNull();
    expect(pendingText('en', pending(2, 1))).toBe('You still have 2 rewards to collect and 1 open report.');
    expect(pendingText('en', pending(1, 3, 2))).toBe(
      'You still have 1 reward to collect, 3 open reports and 2 outage claims under review.',
    );
    expect(pendingText('ar', pending(2, 1))).toBe('لديك مكافأتان للاستلام وبلاغ واحد مفتوح.');
    expect(pendingText('ar', pending(3, 11, 100))).toBe(
      'لديك 3 مكافآت للاستلام و11 بلاغًا مفتوحًا و100 مطالبة انقطاع قيد المراجعة.',
    );
  });

  it.each([
    [45, 'Too many attempts. Try again in 45 seconds.'],
    [61, 'Too many attempts. Try again in 2 minutes.'],
    [540, 'Too many attempts. Try again in 9 minutes.'],
    [3600, 'Too many attempts. Try again in 1 hour.'],
    [3601, 'Too many attempts. Try again in 2 hours.'],
    [86_000, 'Too many attempts. Try again in 24 hours.'],
  ])('a limit of %i seconds', (seconds, text) => {
    expect(failureText('en', { code: 'rate_limited', seconds })).toBe(text);
  });

  it('a limit in Arabic', () => {
    expect(failureText('ar', { code: 'rate_limited', seconds: 7200 })).toBe(
      'محاولات كثيرة. حاول مجددًا بعد ساعتين.',
    );
  });
});
