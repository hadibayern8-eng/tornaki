import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCustomerFlow, type CustomerFlow } from '../src/customer-flow';
import { CLOCKS_AGREE_MS, readClocks, timeLeft, type IssuedCode } from '../src/rewards/code-time';
import { CURRENT, NOW, card, cardsApi, detail, earned, rewardPage, wallet } from './support/cards';
import { MINUTE, simulatedPhone, type SimulatedPhone } from './support/phone';

/**
 * Owner decision 68A, C2-01 and C2-02, in the flow: how long a pickup code is shown, whatever happens to
 * the phone's clocks, and what is left of it while the outcome of a replacement is unknown. The phone, its
 * clocks, its sleep and the server are simulated.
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
  it('is not drawn while the app is away, and is there again at once when no time was lost', async () => {
    const { api, flow, phone } = await withCode();
    flow.setForeground(false);
    expect(seen(flow)).toBe('unchecked');
    phone.pass(MINUTE);
    const release = api.hold(PAGE);
    const read = resume(flow);
    // Before the answer: the phone was awake, so its own count is good.
    expect(seen(flow)).toBe('ABCDE2 540');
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

  it('asleep and set back by just as much: the one case the phone misses, put right by the server', async () => {
    const { api, flow, phone } = await withCode();
    flow.setForeground(false);
    phone.sleep(8 * MINUTE);
    phone.setClock(-8 * MINUTE);
    const release = api.hold(PAGE);
    const read = resume(flow);
    expect(seen(flow)).toBe('ABCDE2 600');
    release();
    await read;
    expect(seen(flow)).toBe('ABCDE2 120');
  });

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

afterEach(() => void vi.restoreAllMocks());
