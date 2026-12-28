import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHomeFlow } from '../src/home-flow';
import { createSessionRefresher } from '../src/refresh';
import { REQUEST_MS } from '../src/request-deadline';
import { createSignInFlow } from '../src/sign-in-flow';
import { ControlledStorage, flush, ManualDeadline } from './support/controls';
import { FakeApi } from './support/fake-api';

/**
 * The start of the app (owner decision 70, D9): the configuration and the stored session are asked for
 * together, neither holds the other up, and no wait is without end. Nothing slow or lost ever counts as
 * signed out.
 */
const CONFIG = 'GET /v1/auth/config';
const SESSION = 'GET /v1/session';
const REFRESH = 'POST /v1/auth/sessions/refresh';

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => void vi.useRealTimers());
const deadlinePasses = () => vi.advanceTimersByTimeAsync(REQUEST_MS);

function phone({ stored = true } = {}) {
  const api = new FakeApi();
  const storage = new ControlledStorage();
  if (stored) storage.value = FakeApi.stored(api.issue());
  const refresher = createSessionRefresher({
    http: api.http,
    storage,
    signOutDeadline: new ManualDeadline().start,
  });
  const flow = createSignInFlow({ call: api.call, refresher });
  const steps: string[] = [];
  flow.subscribe(() => {
    const { kind } = flow.getState().step;
    if (steps.at(-1) !== kind) steps.push(kind);
  });
  return { api, storage, flow, steps };
}

describe('the start', () => {
  it('opens a stored session while the configuration is still on its way', async () => {
    const { api, flow, steps } = phone();
    const held = api.hold(CONFIG);
    const starting = flow.start();
    await flush();
    expect(flow.getState()).toMatchObject({ step: { kind: 'done' }, configLoading: true });
    held.release();
    await starting;
    // No sign-in step was ever announced to the returning customer.
    expect(steps).toEqual(['loading', 'done']);
    expect(flow.getState().config).not.toBeNull();
  });

  it('stays at the logo while the session is being checked, although the configuration is there', async () => {
    const { api, flow, steps } = phone();
    const held = api.hold(SESSION);
    const starting = flow.start();
    await flush();
    expect(flow.getState()).toMatchObject({ step: { kind: 'loading' }, configLoading: false });
    held.release();
    await starting;
    expect(steps).toEqual(['loading', 'done']);
  });

  it('leads to sign-in where no session is stored, also while the configuration is on its way', async () => {
    const { api, flow } = phone({ stored: false });
    api.hold(CONFIG);
    void flow.start();
    await flush();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, configLoading: true });
    await deadlinePasses();
    expect(flow.getState()).toMatchObject({ configLoading: false, configError: { code: 'network' } });
  });

  it('keeps the stored session when the phone is offline', async () => {
    const { api, storage, flow, steps } = phone();
    api.online = false;
    await flow.start();
    expect(steps).toEqual(['loading', 'done']);
    expect(storage.log).toEqual([]);
  });

  it('keeps the stored session when the check is never answered', async () => {
    const { api, storage, flow } = phone();
    api.hold(SESSION);
    void flow.start();
    await deadlinePasses();
    expect(flow.getState().step.kind).toBe('done');
    expect(api.count(REFRESH)).toBe(0);
    expect(storage.log).toEqual([]);
  });

  it('offers to try again when storage never answers, and restores the session then', async () => {
    const { storage, flow } = phone();
    const held = storage.hold('readMark');
    void flow.start();
    await deadlinePasses();
    expect(flow.getState().step.kind).toBe('storageUnreadable');
    expect(storage.log).toEqual([]);
    const again = flow.retryRestore();
    held.release();
    await again;
    expect(flow.getState().step.kind).toBe('done');
    expect(storage.value).not.toBeNull();
  });
});

describe('the first page of a restored session', () => {
  const ASSIGNMENTS = 'GET /v1/me/assignments';

  it('offers to try again when nothing answers, and ignores the answer that comes too late', async () => {
    const { api, flow } = phone();
    await flow.start();
    const home = createHomeFlow(flow.authed);
    const held = api.hold(ASSIGNMENTS);
    void home.start();
    await deadlinePasses();
    expect(home.getState()).toMatchObject({ kind: 'error', error: { code: 'network' } });
    held.release();
    await flush();
    expect(home.getState().kind).toBe('error');
    await home.start();
    expect(home.getState().kind).toBe('customer');
    expect(flow.getState().step.kind).toBe('done');
  });
});

describe('a refresh at the start that takes too long', () => {
  async function late(point: 'before' | 'after') {
    const on = phone();
    on.api.latest.accessExpired = true;
    const held = on.api.hold(REFRESH, point);
    void on.flow.start();
    await deadlinePasses();
    expect(on.flow.getState().step.kind).toBe('done');
    return { ...on, held };
  }

  it('is still taken over when it ends well', async () => {
    const { api, flow, held } = await late('after');
    held.release();
    await flush();
    const { step } = flow.getState();
    expect(step.kind === 'done' && step.session.accessToken).toBe(api.latest.access);
  });

  it('ends the session when the server refuses it, with one notice', async () => {
    const { api, flow, held, steps } = await late('before');
    api.latest.revoked = 'sign_out';
    held.release();
    await flush();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain' });
    expect(steps).toEqual(['loading', 'done', 'start']);
  });

  it('changes nothing once the customer has signed out', async () => {
    const { flow, held } = await late('before');
    const leaving = flow.signOut();
    held.release();
    await leaving;
    await flush();
    expect(flow.getState().step.kind).toBe('start');
    expect(flow.getState().notice).not.toBe('signInAgain');
  });
});
