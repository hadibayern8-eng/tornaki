import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCustomerFlow, type CustomerFlow } from '../src/customer-flow';
import { REQUEST_MS } from '../src/request-deadline';
import { CLOCKS_AGREE_MS, readClocks, timeLeft, type IssuedCode } from '../src/rewards/code-time';
import { CURRENT, NOW, card, cardsApi, detail, earned, rewardPage, wallet } from './support/cards';
import { MINUTE, simulatedPhone, type SimulatedPhone } from './support/phone';

/**
 * Owner decision 68A, C2-01 and C2-02, in the flow: how long a pickup code is shown, whatever happens to
 * the phone's clocks, and what is left of it while the outcome of a replacement is unknown. The phone, its
 * clocks, its sleep and the server are simulated. Owner decision 68B, C2-03: after the background a code
 * waits for an answer to a request sent since the return, whatever the clocks say.
 */
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
const PAGE = `/v1/me/rewards/${A}`;
const CODE = `${PAGE}/code`;
const NETWORK = { fail: { code: 'network' } };
const COFFEE = card('coffee', { balance: 10, completed: true });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(phone: SimulatedPhone = simulatedPhone(), over = {}) {
  const requests: { path: string; key?: string; body: unknown }[] = [];
  const page = (more = {}) => rewardPage({ ...earned('coffee', { id: A }), ...over, ...more });
  const answer = (more = {}) => ({ ...page(more), serverTime: phone.serverIso() });
  const codes = ['ABCDE2', 'FGHJK3', 'MNPQR4', 'STUVW5'];
  const issue = (more = {}) => ({
    code: codes.shift(),
    recovered: false,
    active: true,
    expiresAt: phone.serverIso(10 * MINUTE),
    serverTime: phone.serverIso(),
    ...more,
  });
  const api = cardsApi({
    [CURRENT]: wallet([COFFEE], [earned('coffee', { id: A })]),
    [PAGE]: () => answer(),
    [CODE]: () => issue(),
    '/v1/me/programs/coffee': detail(COFFEE, { reward: earned('coffee', { id: A }) }),
    [`/v1/me/rewards/${B}/code`]: { fail: { code: 'reward_reserved', status: 409 } },
    [`/v1/me/rewards/${B}`]: () => ({
      ...page({ id: B, programId: 'books' }),
      serverTime: phone.serverIso(),
    }),
  });
  let ids = 0;
  const flow = createCustomerFlow({
    call: ((method, path, headers, body) => {
      if (method === 'POST') requests.push({ path, key: headers?.['idempotency-key'], body });
      return api.call(method, path);
    }) as Parameters<typeof createCustomerFlow>[0]['call'],
    clocks: phone.clocks,
    newId: () => `key-${(ids += 1)}`,
  });
  return { api, flow, phone, requests, answer, issue, state: flow.getState };
}
async function withCode(phone?: SimulatedPhone, over = {}) {
  const all = setup(phone, over);
  await all.flow.start();
  await all.flow.openReward(A);
  await all.flow.showCode();
  expect(all.flow.codeNow()).toBe('valid');
  return all;
}
/** What the customer sees of the code: its text and whole seconds, or what stands in its place. */
const seen = (flow: CustomerFlow) => {
  const now = flow.codeNow();
  const { code } = flow.getState();
  return now === 'valid' && code && 'code' in code
    ? `${code.code} ${Math.ceil((flow.codeLeft() ?? 0) / 1000)}`
    : now;
};
/** The app returns to the front and reads its page again, as CustomerHome does. */
const resume = (flow: CustomerFlow) => {
  flow.setForeground(true);
  return flow.refresh();
};

describe('C2-01: the time a code has left', () => {
  it('counts down and ends exactly when the server ends it; the code is then forgotten', async () => {
    const { flow, phone, state } = await withCode();
    expect(seen(flow)).toBe('ABCDE2 600');
    phone.pass(8 * MINUTE);
    flow.checkCode();
    expect(seen(flow)).toBe('ABCDE2 120');
    phone.pass(2 * MINUTE - 1);
    flow.checkCode();
    expect(seen(flow)).toBe('ABCDE2 1');
    phone.pass(1);
    expect(seen(flow)).toBe('expired');
    flow.checkCode();
    expect(state().code).toEqual({ rewardId: A, expired: true });
    expect(JSON.stringify(state())).not.toContain('ABCDE2');
  });

  it.each([
    ['ahead of', 3 * 60 * MINUTE],
    ['behind', -3 * 60 * MINUTE],
  ])('a phone whose clock is hours %s the server counts the same', async (_name, ahead) => {
    const { flow, phone } = await withCode(simulatedPhone({ ahead }));
    phone.pass(4 * MINUTE);
    flow.checkCode();
    expect(seen(flow)).toBe('ABCDE2 360');
    phone.pass(6 * MINUTE);
    expect(seen(flow)).toBe('expired');
  });

  it.each([
    ['back five minutes', [-5 * MINUTE]],
    ['forward five minutes', [5 * MINUTE]],
    ['back and forth', [-5 * MINUTE, 9 * MINUTE, -30 * MINUTE, 26.5 * MINUTE]],
  ])('the clock moved %s: never more time; the server says how much is left', async (_name, moves) => {
    const { api, flow, phone, requests } = await withCode();
    phone.pass(8 * MINUTE);
    const release = api.hold(PAGE);
    for (const ms of moves) {
      phone.setClock(ms);
      expect(seen(flow)).toBe('unchecked');
      flow.checkCode();
    }
    expect(seen(flow)).toBe('unchecked');
    release();
    await flush();
    // Moved again while the server was asked, the clocks cannot place that answer: it is asked again.
    expect(seen(flow)).toBe(moves.length > 1 ? 'unchecked' : 'ABCDE2 120');
    await flow.refresh();
    expect(seen(flow)).toBe('ABCDE2 120');
    phone.pass(2 * MINUTE);
    expect(seen(flow)).toBe('expired');
    expect(requests).toHaveLength(1);
  });

  it('a disagreement once seen is not forgotten when the clocks agree again', async () => {
    const { api, flow, phone } = await withCode();
    api.answers[PAGE] = NETWORK;
    phone.sleep(5 * MINUTE);
    flow.checkCode();
    await flush();
    phone.setClock(-5 * MINUTE);
    flow.checkCode();
    expect(seen(flow)).toBe('unchecked');
  });

  it('moving the clock back after the end brings nothing back', async () => {
    const { flow, phone, state } = await withCode();
    phone.pass(10 * MINUTE);
    flow.checkCode();
    for (const ms of [-5 * MINUTE, -60 * MINUTE, 65 * MINUTE]) {
      phone.setClock(ms);
      flow.checkCode();
      flow.setForeground(false);
      await resume(flow);
      expect(seen(flow)).toBe('expired');
      expect(state().code).toEqual({ rewardId: A, expired: true });
    }
  });

  it('an end nobody was looking at is an end too, even if the clock went back meanwhile', async () => {
    const { api, flow, phone } = await withCode();
    api.answers[PAGE] = NETWORK;
    phone.pass(10 * MINUTE);
    phone.setClock(-5 * MINUTE);
    expect(seen(flow)).toBe('expired');
  });

  it('another time zone changes nothing', async () => {
    const before = process.env.TZ;
    try {
      process.env.TZ = 'Asia/Beirut';
      const { flow, phone } = await withCode();
      phone.pass(3 * MINUTE);
      const shown = seen(flow);
      const offset = new Date(NOW).getTimezoneOffset();
      process.env.TZ = 'America/New_York';
      expect(new Date(NOW).getTimezoneOffset()).not.toBe(offset);
      expect(seen(flow)).toBe(shown);
      expect(shown).toBe('ABCDE2 420');
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it('a slow answer shortens what is shown, never the other way', async () => {
    const { api, flow, phone } = setup();
    await flow.start();
    await flow.openReward(A);
    const release = api.hold(CODE);
    const shown = flow.showCode();
    phone.pass(9_000);
    release();
    await shown;
    expect(seen(flow)).toBe('ABCDE2 591');
  });

  it('an answer that arrives after its code ended never shows it', async () => {
    const { api, flow, phone, state } = setup();
    const drawn: unknown[] = [];
    await flow.start();
    await flow.openReward(A);
    flow.subscribe(() => drawn.push(seen(flow)));
    const release = api.hold(CODE);
    const shown = flow.showCode();
    phone.pass(10 * MINUTE);
    release();
    await shown;
    expect(state().code).toEqual({ rewardId: A, expired: true });
    expect(drawn.filter((text) => String(text).includes('ABCDE2'))).toEqual([]);
  });

  it('the reward’s own deadline ends it when that is earlier', async () => {
    const { flow, phone } = await withCode(undefined, {
      deadline: new Date(Date.parse(NOW) + 2 * MINUTE).toISOString(),
    });
    expect(seen(flow)).toBe('ABCDE2 120');
    phone.pass(2 * MINUTE);
    expect(seen(flow)).toBe('expired');
  });

  it('a later answer of the server can shorten it, and never lengthens it', async () => {
    const { api, flow, phone, answer } = await withCode();
    phone.pass(MINUTE);
    api.answers[PAGE] = { ...answer(), serverTime: phone.serverIso(-MINUTE) };
    await flow.refresh();
    expect(seen(flow)).toBe('ABCDE2 540');
    api.answers[PAGE] = { ...answer(), serverTime: phone.serverIso(3 * MINUTE) };
    await flow.refresh();
    expect(seen(flow)).toBe('ABCDE2 360');
  });
});

describe('C2-01: background, sleep and what the phone cannot tell', () => {
  it('is not drawn while the app is away, nor on return before the server answered', async () => {
    const { api, flow, phone } = await withCode();
    flow.setForeground(false);
    expect(seen(flow)).toBe('unchecked');
    phone.pass(MINUTE);
    const release = api.hold(PAGE);
    const read = resume(flow);
    // Before the answer: both clocks agree, but they would also after a sleep and a clock set back (C2-03).
    expect(seen(flow)).toBe('unchecked');
    release();
    await read;
    expect(seen(flow)).toBe('ABCDE2 540');
  });

  it('after a sleep it waits for the server’s time', async () => {
    const { api, flow, phone } = await withCode();
    flow.setForeground(false);
    phone.sleep(3 * MINUTE);
    const release = api.hold(PAGE);
    const read = resume(flow);
    expect(seen(flow)).toBe('unchecked');
    release();
    await read;
    expect(seen(flow)).toBe('ABCDE2 420');
  });

  it('ended while the app was away: never drawn on return, with or without an answer', async () => {
    const { api, flow, phone } = await withCode();
    const drawn: unknown[] = [];
    flow.setForeground(false);
    phone.sleep(11 * MINUTE);
    flow.subscribe(() => drawn.push(seen(flow)));
    const release = api.hold(PAGE);
    const read = resume(flow);
    expect(seen(flow)).toBe('unchecked');
    release();
    await read;
    expect(seen(flow)).toBe('expired');
    expect(drawn.filter((text) => String(text).includes('ABCDE2'))).toEqual([]);
  });

  it.each([-5, -7.5, 5, -60])(
    'asleep for 8 minutes with the clock moved by %s: only the server is believed',
    async (minutes) => {
      const { api, flow, phone } = await withCode();
      flow.setForeground(false);
      phone.sleep(8 * MINUTE);
      phone.setClock(minutes * MINUTE);
      const release = api.hold(PAGE);
      const read = resume(flow);
      expect(seen(flow)).toBe('unchecked');
      release();
      await read;
      expect(seen(flow)).toBe('ABCDE2 120');
    },
  );

  it('a failed refresh keeps a code whose time is known, and its end', async () => {
    const { api, flow, phone, state } = await withCode();
    api.answers[PAGE] = NETWORK;
    phone.pass(5 * MINUTE);
    await flow.refresh();
    expect(state().reward).toMatchObject({ status: 'ready', stale: { code: 'network' } });
    expect(seen(flow)).toBe('ABCDE2 300');
    phone.pass(5 * MINUTE);
    await flow.refresh();
    expect(seen(flow)).toBe('expired');
  });

  it('a failed refresh after a sleep: hidden until one succeeds; nothing is issued', async () => {
    const { api, flow, phone, answer, requests } = await withCode();
    api.answers[PAGE] = NETWORK;
    flow.setForeground(false);
    phone.sleep(MINUTE);
    await resume(flow);
    expect(seen(flow)).toBe('unchecked');
    await flow.refresh();
    expect(seen(flow)).toBe('unchecked');
    api.answers[PAGE] = () => answer();
    await flow.refresh();
    expect(seen(flow)).toBe('ABCDE2 540');
    expect(requests).toHaveLength(1);
  });

  it.each([
    ['went back', 10],
    ['is no number', Number.NaN],
  ])('a steady clock that %s proves nothing: hidden, and asked about once', async (_name, steady) => {
    const { api, flow, phone } = await withCode();
    const reads = () => api.sent.filter((path) => path === PAGE).length;
    const before = reads();
    phone.breakSteady(steady);
    flow.checkCode();
    await flush();
    flow.checkCode();
    await flush();
    expect(reads()).toBe(before + 1);
    expect(seen(flow)).toBe(Number.isNaN(steady) ? 'unchecked' : 'ABCDE2 600');
  });

  it('small corrections of the phone’s clock are not a disagreement, and add no time', () => {
    const from = { serverMs: Date.parse(NOW), at: { steady: 0, wall: 0 } };
    const issued: IssuedCode = {
      code: 'ABCDE2',
      expiresAt: new Date(from.serverMs + 600_000).toISOString(),
      from,
    };
    const left = (steady: number, wall: number) => timeLeft(issued, null, { steady, wall });
    expect(left(60_000, 60_000 - CLOCKS_AGREE_MS)).toBe(540_000);
    expect(left(60_000, 60_000 + CLOCKS_AGREE_MS)).toBe(538_000);
    expect(left(60_000, 60_000 - CLOCKS_AGREE_MS - 1)).toBeNull();
    expect(left(60_000, 60_000 + CLOCKS_AGREE_MS + 1)).toBeNull();
    expect(left(600_000, 0)).toBe(0);
    expect(timeLeft({ ...issued, unchecked: true }, null, { steady: 1, wall: 1 })).toBeNull();
  });

  it('the app’s own clocks are the runtime’s steady and wall clocks', () => {
    const steady = vi.spyOn(performance, 'now').mockReturnValue(7);
    const wall = vi.spyOn(Date, 'now').mockReturnValue(9);
    expect(readClocks()).toEqual({ steady: 7, wall: 9 });
    steady.mockRestore();
    wall.mockRestore();
  });

  it('left for the shops, the terms or a report: checked again on return', async () => {
    const { flow, phone } = await withCode();
    flow.openPickup();
    phone.pass(4 * MINUTE);
    flow.back();
    await flush();
    expect(seen(flow)).toBe('ABCDE2 360');
    await flow.openTerms();
    phone.pass(6 * MINUTE);
    flow.back();
    expect(seen(flow)).toBe('expired');
  });
});

describe('C2-01: whose code it is', () => {
  it('a confirmed replacement takes its place, with its own end', async () => {
    const { flow, phone, state } = await withCode();
    phone.pass(9 * MINUTE);
    await flow.showCode();
    expect(seen(flow)).toBe('FGHJK3 600');
    expect(JSON.stringify(state())).not.toContain('ABCDE2');
  });

  it('sign-out and another account: gone, and no later answer, timer or return brings it back', async () => {
    const { api, flow, phone, state } = await withCode();
    const release = api.hold(CODE);
    const late = flow.showCode();
    flow.dispose();
    release();
    await late;
    phone.setClock(-5 * MINUTE);
    flow.checkCode();
    await resume(flow);
    expect(state().code).toBeNull();
    expect(flow.codeNow()).toBeNull();
    const other = setup(phone);
    expect(other.state().code).toBeNull();
  });

  it('an earlier read that answers late neither revives nor shortens the newer code', async () => {
    const { api, flow, phone } = await withCode();
    const release = api.hold(PAGE);
    const old = flow.refresh();
    phone.pass(MINUTE);
    await flow.showCode();
    release();
    await old;
    expect(seen(flow)).toBe('FGHJK3 600');
  });

  it('is never shown on another reward', async () => {
    const { flow } = await withCode();
    await flow.openReward(B);
    expect(flow.codeNow()).toBeNull();
  });
});

describe('C2-02: a replacement without an answer', () => {
  const LOST: [string, unknown][] = [
    ['no connection', NETWORK],
    ['a server fault', { fail: { code: 'internal', status: 500 } }],
    ['a gateway page', { fail: { status: 502 } }],
    ['unavailable', { fail: { status: 503 } }],
    ['an empty answer', {}],
    ['an answer cut off', { code: 'ABC' }],
    ['an answer without its end', { code: 'FGHJK3', recovered: false, active: true, serverTime: NOW }],
  ];

  it.each(LOST)('%s: the code stays to its own end, the same request is sent again', async (_name, lost) => {
    const { api, flow, phone, requests, state, issue } = await withCode();
    phone.pass(4 * MINUTE);
    api.answers[CODE] = lost;
    await flow.showCode();
    expect(state()).toMatchObject({ uncertain: 'code', held: [{ name: 'code', sending: false }] });
    expect(seen(flow)).toBe('ABCDE2 360');
    await flow.retry();
    await flow.showCode();
    expect(state().held).toHaveLength(1);
    // It had never arrived: the request sent again issues the new code.
    api.answers[CODE] = () => issue();
    const release = api.hold(CODE);
    const again = flow.retry();
    expect(state()).toMatchObject({ busy: 'code', held: [{ name: 'code', sending: true, resending: true }] });
    expect(seen(flow)).toBe('ABCDE2 360');
    release();
    await again;
    expect(seen(flow)).toBe('FGHJK3 600');
    expect(state()).toMatchObject({ uncertain: null, held: [] });
    const [first, ...others] = requests;
    expect(first?.key).toBe('key-1');
    expect(others).toHaveLength(4);
    for (const request of others) expect(request).toEqual({ path: CODE, key: 'key-2', body: undefined });
  });

  it('the old code ends meanwhile: it goes, the request stays, and its code is recovered', async () => {
    const { api, flow, phone, requests, state } = await withCode();
    api.answers[CODE] = NETWORK;
    await flow.showCode();
    phone.pass(10 * MINUTE);
    flow.checkCode();
    expect(state()).toMatchObject({ code: { expired: true }, uncertain: 'code', held: [{ name: 'code' }] });
    api.answers[CODE] = {
      code: null,
      recovered: true,
      active: true,
      expiresAt: phone.serverIso(MINUTE),
      serverTime: phone.serverIso(),
    };
    await flow.retry();
    expect(state()).toMatchObject({ code: { recovered: true }, uncertain: null, held: [] });
    expect(requests.map(({ key }) => key)).toEqual(['key-1', 'key-2', 'key-2']);
  });

  it('nothing is sent by itself: not by time, a refresh or a return to the app', async () => {
    const { api, flow, phone, requests } = await withCode();
    api.answers[CODE] = NETWORK;
    await flow.showCode();
    for (let minute = 0; minute < 12; minute += 1) {
      phone.pass(MINUTE);
      flow.checkCode();
      flow.setForeground(false);
      await resume(flow);
    }
    expect(requests).toHaveLength(2);
  });

  it.each([
    ['paused', {}],
    ['collected', { collectedAt: NOW, collectedShop: 'Shop 1' }],
    ['expired', { deadline: '2026-12-10T09:00:00.000Z' }],
  ])('the reward is %s meanwhile: that comes first, and the request is kept', async (status, more) => {
    const { api, flow, state, answer } = await withCode();
    api.answers[CODE] = NETWORK;
    await flow.showCode();
    api.answers[PAGE] = () => answer({ state: status, ...more });
    await flow.refresh();
    expect(state()).toMatchObject({
      code: null,
      reward: { value: { state: status } },
      held: [{ name: 'code' }],
    });
  });

  it.each(['reward_paused', 'reward_expired', 'reward_already_collected'])(
    'a definite refusal (%s) ends the doubt and the code',
    async (code) => {
      const { api, flow, state } = await withCode();
      api.answers[CODE] = NETWORK;
      await flow.showCode();
      api.answers[CODE] = { fail: { code, status: 409 } };
      await flow.retry();
      expect(state()).toMatchObject({ code: null, held: [], uncertain: null, error: { code } });
    },
  );

  it('too many requests while in doubt answers nothing: the doubt stays', async () => {
    const { api, flow, state } = await withCode();
    api.answers[CODE] = NETWORK;
    await flow.showCode();
    api.answers[CODE] = { fail: { code: 'rate_limited', status: 429 } };
    await flow.retry();
    expect(state()).toMatchObject({ uncertain: 'code', held: [{ name: 'code' }] });
    expect(seen(flow)).toBe('ABCDE2 600');
  });

  it('an answer to a handover question is sent again before a request for a code', async () => {
    const { api, flow, requests, answer } = await withCode();
    api.answers[CODE] = NETWORK;
    await flow.showCode();
    const handover = { reviewId: B, reportedAt: NOW, shop: 'Shop 1' };
    api.answers[PAGE] = () => answer({ handoverPending: true, handover });
    await flow.refresh();
    api.answers[`${PAGE}/handover`] = NETWORK;
    await flow.answerHandover('not_received');
    expect(flow.getState().uncertain).toBe('handover');
    await flow.retry();
    expect(requests.at(-1)).toMatchObject({
      path: `${PAGE}/handover`,
      body: { reviewId: B, answer: 'not_received' },
    });
  });

  it('another account starts without it, and its late answer is dropped', async () => {
    const { api, flow, state } = await withCode();
    api.answers[CODE] = NETWORK;
    await flow.showCode();
    const release = api.hold(CODE);
    const late = flow.retry();
    flow.dispose();
    release();
    await late;
    expect(state().code).toBeNull();
    expect(setup().state()).toMatchObject({ held: [], uncertain: null, code: null });
  });
});

/** Everything the customer could have seen of a code, at every change of the page. */
const watch = (flow: CustomerFlow) => {
  const drawn: string[] = [];
  flow.subscribe(() => drawn.push(String(seen(flow))));
  return () => drawn.filter((text) => /[A-Z0-9]{6} /.test(text));
};
const reads = (api: { sent: string[] }) => api.sent.filter((path) => path === PAGE).length;
/** Away and back, with the clock set back by just the time asleep: both clocks then agree on no time at all. */
const awayAsleep = (flow: CustomerFlow, phone: SimulatedPhone, ms: number) => {
  flow.setForeground(false);
  phone.sleep(ms);
  phone.setClock(-ms);
};

describe('C2-03: back in front, a code waits for the server', () => {
  it.each([
    ['8 minutes', 8 * MINUTE, 'ABCDE2 120'],
    ['11 minutes', 11 * MINUTE, 'expired'],
    ['less than the clocks may differ', CLOCKS_AGREE_MS - 100, 'ABCDE2 599'],
  ])('asleep for %s and the clock set back as much: hidden, then the true time', async (_name, ms, after) => {
    const { api, flow, phone, requests } = await withCode();
    const shown = watch(flow);
    awayAsleep(flow, phone, ms);
    const before = reads(api);
    const release = api.hold(PAGE);
    const read = resume(flow);
    expect(seen(flow)).toBe('unchecked');
    expect(flow.getState().reward).toMatchObject({ status: 'ready', reading: true });
    flow.checkCode();
    await flush();
    expect(shown()).toEqual([]);
    release();
    await read;
    expect(seen(flow)).toBe(after);
    // One read, and never another code.
    expect(reads(api)).toBe(before + 1);
    expect(requests).toHaveLength(1);
    if (after === 'expired') {
      expect(shown()).toEqual([]);
      expect(JSON.stringify(flow.getState())).not.toContain('ABCDE2');
    }
  });

  it('awake in the background until after its end: gone at once', async () => {
    const { flow, phone } = await withCode();
    const shown = watch(flow);
    flow.setForeground(false);
    phone.pass(10 * MINUTE);
    const read = resume(flow);
    expect(seen(flow)).toBe('expired');
    await read;
    expect(seen(flow)).toBe('expired');
    expect(shown()).toEqual([]);
  });

  const failures: [string, unknown][] = [
    ['no connection', NETWORK],
    ['a server fault', { fail: { code: 'internal', status: 500 } }],
    ['unavailable', { fail: { status: 503 } }],
    ['too many requests', { fail: { code: 'rate_limited', status: 429 } }],
    ['an empty answer', {}],
    ['an answer without the server’s time', { ...rewardPage(earned('coffee', { id: A })), serverTime: null }],
    ['a time that is none', { ...rewardPage(earned('coffee', { id: A })), serverTime: 'soon' }],
    ['the page of another reward', rewardPage({ ...earned('coffee', { id: B }) })],
    ['the reward under another program', rewardPage({ ...earned('books', { id: A }) })],
  ];
  it.each(failures)('%s: hidden, not called expired, and Try again shows it', async (_name, failure) => {
    const { api, flow, phone, answer, requests, state } = await withCode();
    const shown = watch(flow);
    awayAsleep(flow, phone, 8 * MINUTE);
    api.answers[PAGE] = failure;
    await resume(flow);
    expect(seen(flow)).toBe('unchecked');
    expect(state().reward).toMatchObject({ status: 'ready', reading: false, stale: {} });
    await flow.refresh();
    phone.pass(30_000);
    flow.checkCode();
    expect(seen(flow)).toBe('unchecked');
    expect(shown()).toEqual([]);
    api.answers[PAGE] = () => answer();
    await flow.refresh();
    expect(seen(flow)).toBe('ABCDE2 90');
    expect(requests).toHaveLength(1);
  });

  it('no answer within the time a request may take: hidden, and a later one shows it', async () => {
    const { api, flow, phone } = await withCode();
    vi.useFakeTimers();
    try {
      awayAsleep(flow, phone, 8 * MINUTE);
      const release = api.hold(PAGE);
      const read = resume(flow);
      await vi.advanceTimersByTimeAsync(REQUEST_MS);
      await read;
      expect(flow.getState().reward).toMatchObject({ reading: false, stale: { code: 'network' } });
      expect(seen(flow)).toBe('unchecked');
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(seen(flow)).toBe('unchecked');
      await flow.refresh();
      expect(seen(flow)).toBe('ABCDE2 120');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a server time before what has certainly passed is no use', async () => {
    const { api, flow, phone, answer } = await withCode();
    phone.pass(5 * MINUTE);
    flow.setForeground(false);
    api.answers[PAGE] = { ...answer(), serverTime: NOW };
    await resume(flow);
    expect(seen(flow)).toBe('unchecked');
    api.answers[PAGE] = () => answer();
    await flow.refresh();
    expect(seen(flow)).toBe('ABCDE2 300');
  });

  it('two honest answers that travelled differently: the shorter time counts', async () => {
    const { api, flow, phone } = setup();
    await flow.start();
    await flow.openReward(A);
    // The code's request took nine seconds to come back; the phone counted all of them.
    const release = api.hold(CODE);
    const shown = flow.showCode();
    api.answers[PAGE] = {
      ...rewardPage(earned('coffee', { id: A })),
      serverTime: phone.serverIso(MINUTE - 5_000),
    };
    phone.pass(9_000);
    release();
    await shown;
    flow.setForeground(false);
    phone.pass(51_000);
    await resume(flow);
    expect(seen(flow)).toBe('ABCDE2 540');
    phone.pass(MINUTE);
    expect(seen(flow)).toBe('ABCDE2 480');
  });

  it('a slow answer: its way counts, and one that comes after the end shows nothing', async () => {
    const { api, flow, phone } = await withCode();
    const shown = watch(flow);
    awayAsleep(flow, phone, 8 * MINUTE);
    let release = api.hold(PAGE);
    let read = resume(flow);
    phone.pass(9_000);
    release();
    await read;
    expect(seen(flow)).toBe('ABCDE2 111');
    const before = shown().length;
    flow.setForeground(false);
    release = api.hold(PAGE);
    read = resume(flow);
    phone.pass(2 * MINUTE);
    release();
    await read;
    expect(seen(flow)).toBe('expired');
    expect(shown()).toHaveLength(before);
  });

  it('the reward’s deadline before the code’s end counts here too', async () => {
    const deadline = new Date(Date.parse(NOW) + 9 * MINUTE).toISOString();
    const { flow, phone } = await withCode(undefined, { deadline });
    awayAsleep(flow, phone, 8 * MINUTE);
    await resume(flow);
    expect(seen(flow)).toBe('ABCDE2 60');
    awayAsleep(flow, phone, MINUTE);
    await resume(flow);
    expect(seen(flow)).toBe('expired');
  });

  it('the clock moved while the server is asked: that answer cannot be placed, the next one can', async () => {
    const { api, flow, phone } = await withCode();
    awayAsleep(flow, phone, 3 * MINUTE);
    const release = api.hold(PAGE);
    const read = resume(flow);
    phone.setClock(-7 * MINUTE);
    release();
    await read;
    expect(seen(flow)).toBe('unchecked');
    await flow.refresh();
    expect(seen(flow)).toBe('ABCDE2 420');
  });

  it('another time zone while away changes nothing', async () => {
    const before = process.env.TZ;
    try {
      process.env.TZ = 'Asia/Beirut';
      const { flow, phone } = await withCode();
      flow.setForeground(false);
      phone.pass(3 * MINUTE);
      process.env.TZ = 'America/New_York';
      await resume(flow);
      expect(seen(flow)).toBe('ABCDE2 420');
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it.each([
    ['paused', { state: 'paused' }],
    ['collected', { state: 'collected', collectedAt: NOW, collectedShop: 'Shop 1' }],
    ['expired', { state: 'expired', deadline: '2026-12-10T09:00:00.000Z' }],
    [
      'being handed over',
      { handoverPending: true, handover: { reviewId: B, reportedAt: NOW, shop: 'Shop 1' } },
    ],
  ])('the reward is %s by then: the code goes, unseen', async (_name, more) => {
    const { api, flow, phone, answer, state } = await withCode();
    const shown = watch(flow);
    awayAsleep(flow, phone, MINUTE);
    api.answers[PAGE] = () => answer(more);
    await resume(flow);
    expect(state().code).toBeNull();
    expect(shown()).toEqual([]);
  });

  it.each([
    ['its session is over', { code: 'unauthenticated', status: 401 }],
    ['the reward is gone', { code: 'reward_not_found', status: 404 }],
  ])('%s: the code goes, as before', async (_name, fail) => {
    const { api, flow, phone, state } = await withCode();
    awayAsleep(flow, phone, MINUTE);
    api.answers[PAGE] = { fail };
    await resume(flow);
    expect(state()).toMatchObject({ code: null, reward: { status: 'error' } });
  });
});

describe('C2-03: answers to an earlier stay in front', () => {
  /** Back in front with check A held, away, and back again with check B held. */
  async function twice() {
    const all = await withCode();
    const { api, flow, phone } = all;
    const shown = watch(flow);
    awayAsleep(flow, phone, 2 * MINUTE);
    const releaseA = api.hold(PAGE);
    const a = resume(flow);
    awayAsleep(flow, phone, 6 * MINUTE);
    return { ...all, shown, a, releaseA };
  }

  it('a check still out when the app leaves again shows nothing, away or back', async () => {
    const { api, flow, a, releaseA, shown } = await twice();
    releaseA();
    await a;
    expect(seen(flow)).toBe('unchecked');
    const releaseB = api.hold(PAGE);
    const b = resume(flow);
    expect(seen(flow)).toBe('unchecked');
    expect(shown()).toEqual([]);
    releaseB();
    await b;
    expect(seen(flow)).toBe('ABCDE2 120');
  });

  it('check A answers after check B started: it does not stand in for B', async () => {
    const { api, flow, a, releaseA, shown } = await twice();
    const releaseB = api.hold(PAGE);
    const b = resume(flow);
    releaseA();
    await a;
    expect(seen(flow)).toBe('unchecked');
    expect(flow.getState().reward).toMatchObject({ reading: true });
    expect(shown()).toEqual([]);
    releaseB();
    await b;
    expect(seen(flow)).toBe('ABCDE2 120');
  });

  it('check A answers after check B failed: still hidden', async () => {
    const { api, flow, a, releaseA, shown } = await twice();
    api.answers[PAGE] = NETWORK;
    const releaseB = api.hold(PAGE);
    const b = resume(flow);
    releaseB();
    await b;
    releaseA();
    await a;
    expect(seen(flow)).toBe('unchecked');
    expect(shown()).toEqual([]);
  });

  it('check A answers after check B succeeded: nothing is added', async () => {
    const { api, flow, a, releaseA } = await twice();
    const releaseB = api.hold(PAGE);
    const b = resume(flow);
    releaseB();
    await b;
    expect(seen(flow)).toBe('ABCDE2 120');
    releaseA();
    await a;
    expect(seen(flow)).toBe('ABCDE2 120');
  });

  it('a refresh from before the app left does not check the code after the return', async () => {
    const { api, flow, phone } = await withCode();
    const releaseOld = api.hold(PAGE);
    const old = flow.refresh();
    awayAsleep(flow, phone, 8 * MINUTE);
    const shown = watch(flow);
    const releaseNew = api.hold(PAGE);
    const check = resume(flow);
    releaseOld();
    await old;
    expect(seen(flow)).toBe('unchecked');
    expect(shown()).toEqual([]);
    releaseNew();
    await check;
    expect(seen(flow)).toBe('ABCDE2 120');
  });

  it.each([
    ['a first code', false],
    ['a replacement', true],
  ])('%s asked for before the app left, answered after the return', async (_name, replaces) => {
    const { api, flow, phone, requests, state } = replaces ? await withCode() : setup();
    if (!replaces) {
      await flow.start();
      await flow.openReward(A);
    }
    const text = replaces ? 'FGHJK3' : 'ABCDE2';
    const shown = watch(flow);
    const releaseCode = api.hold(CODE);
    const asked = flow.showCode();
    awayAsleep(flow, phone, 8 * MINUTE);
    const before = shown().length;
    api.answers[PAGE] = NETWORK;
    await resume(flow);
    expect(state()).toMatchObject({ busy: 'code', held: [{ name: 'code', sending: true }] });
    releaseCode();
    const releasePage = api.hold(PAGE);
    api.answers[PAGE] = () => ({ ...rewardPage(earned('coffee', { id: A })), serverTime: phone.serverIso() });
    await asked;
    await flush();
    // It is kept, because the server never repeats it, and its time is asked for.
    expect(JSON.stringify(state())).toContain(text);
    expect(state()).toMatchObject({ held: [], reward: { reading: true } });
    expect(seen(flow)).toBe('unchecked');
    expect(shown()).toHaveLength(before);
    releasePage();
    await flush();
    expect(seen(flow)).toBe(`${text} 120`);
    expect(requests).toHaveLength(replaces ? 2 : 1);
  });

  it('a code that arrives while the app is away waits for the return and its check', async () => {
    const { api, flow, phone } = setup();
    await flow.start();
    await flow.openReward(A);
    const shown = watch(flow);
    const release = api.hold(CODE);
    const asked = flow.showCode();
    flow.setForeground(false);
    release();
    await asked;
    awayAsleep(flow, phone, 11 * MINUTE);
    const releasePage = api.hold(PAGE);
    const read = resume(flow);
    expect(seen(flow)).toBe('unchecked');
    releasePage();
    await read;
    expect(seen(flow)).toBe('expired');
    expect(shown()).toEqual([]);
  });

  it('a code asked for since the return is shown at once, also when the check failed', async () => {
    const { api, flow, phone } = await withCode();
    awayAsleep(flow, phone, 8 * MINUTE);
    api.answers[PAGE] = NETWORK;
    await resume(flow);
    await flow.showCode();
    expect(seen(flow)).toBe('FGHJK3 600');
    await flow.refresh();
    expect(seen(flow)).toBe('FGHJK3 600');
  });

  it('the replacement got no answer: its request is kept, the old code is checked and still in doubt', async () => {
    const { api, flow, phone, requests, state } = await withCode();
    api.answers[CODE] = NETWORK;
    await flow.showCode();
    awayAsleep(flow, phone, 8 * MINUTE);
    const release = api.hold(PAGE);
    const read = resume(flow);
    expect(state()).toMatchObject({ uncertain: 'code', held: [{ name: 'code', sending: false }] });
    expect(seen(flow)).toBe('unchecked');
    release();
    await read;
    expect(seen(flow)).toBe('ABCDE2 120');
    expect(state()).toMatchObject({ uncertain: 'code' });
    phone.pass(2 * MINUTE);
    flow.checkCode();
    await flow.retry();
    expect(requests.map(({ key }) => key)).toEqual(['key-1', 'key-2', 'key-2']);
    expect(state()).toMatchObject({ uncertain: 'code', code: { expired: true } });
  });

  it('the same news twice changes nothing: neither a second leaving nor a second return', async () => {
    const { flow, phone } = await withCode();
    expect(flow.setForeground(true)).toBe(false);
    expect(seen(flow)).toBe('ABCDE2 600');
    expect(flow.setForeground(false)).toBe(false);
    expect(flow.setForeground(false)).toBe(false);
    phone.pass(MINUTE);
    expect(flow.setForeground(true)).toBe(true);
    await flow.refresh();
    expect(flow.setForeground(true)).toBe(false);
    expect(seen(flow)).toBe('ABCDE2 540');
  });

  it.each([
    ['the shops', (flow: CustomerFlow) => flow.openPickup()],
    ['the terms', (flow: CustomerFlow) => flow.openTerms()],
    ['a report', (flow: CustomerFlow) => flow.openComplaintForm()],
  ])('away while on %s: Back does not show it before the reward was read', async (_name, open) => {
    const { api, flow, phone } = await withCode();
    await open(flow);
    awayAsleep(flow, phone, 8 * MINUTE);
    const shown = watch(flow);
    await resume(flow);
    const release = api.hold(PAGE);
    flow.back();
    expect(flow.getState().screen.kind).toBe('reward');
    expect(seen(flow)).toBe('unchecked');
    expect(shown()).toEqual([]);
    release();
    await flush();
    expect(seen(flow)).toBe('ABCDE2 120');
  });

  it('signed out while the server is asked: its answer shows and keeps nothing', async () => {
    const { api, flow, phone, state } = await withCode();
    awayAsleep(flow, phone, MINUTE);
    const release = api.hold(PAGE);
    const read = resume(flow);
    flow.dispose();
    release();
    await read;
    expect(state().code).toBeNull();
    expect(flow.codeNow()).toBeNull();
    expect(setup(phone).state().code).toBeNull();
  });

  it('a late check of one reward shows nothing on another', async () => {
    const { api, flow, phone, state } = await withCode();
    awayAsleep(flow, phone, MINUTE);
    const release = api.hold(PAGE);
    const read = resume(flow);
    await flow.openReward(B);
    await flow.showCode();
    release();
    await read;
    expect(state().reward).toMatchObject({ value: { id: B } });
    expect(JSON.stringify(state().code)).not.toContain('ABCDE2');
  });
});

afterEach(() => void vi.restoreAllMocks());
