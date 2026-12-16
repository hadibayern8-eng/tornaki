import { describe, expect, it } from 'vitest';
import { createSessionRefresher, type StoredSession } from '../src/refresh';
import { ControlledStorage, flush, ManualDeadline } from './support/controls';
import { FakeApi } from './support/fake-api';

/**
 * The mobile credential owner (refresh.ts) against a scripted server with the API's strict rule:
 * any second use of a rotated refresh token revokes the session. Races are staged with gates on
 * the network and on secure storage (support/controls.ts), never with timing.
 */
const REFRESH = 'POST /v1/auth/sessions/refresh';
const DELETE = 'DELETE /v1/session';
const PROBE = 'GET /v1/session';

function setup(options: { signedIn?: boolean } = {}) {
  const api = new FakeApi();
  const storage = new ControlledStorage();
  const deadline = new ManualDeadline();
  if (options.signedIn ?? true) storage.value = FakeApi.stored(api.issue());
  const refresher = createSessionRefresher({ http: api.http, storage, signOutDeadline: deadline.start });
  return { api, storage, deadline, refresher };
}

/** A second sign-in on the device, as sign-in-flow.ts stores it. */
function newSignIn(api: FakeApi): StoredSession {
  return FakeApi.stored(api.issue(), 'Synthetic Cashier B');
}

describe('mobile session refresh: single flight, replay and lost responses (unchanged)', () => {
  it('shares one refresh among simultaneous callers, so the session survives', async () => {
    const { api, refresher, storage } = setup();
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => refresher.refresh()));
    expect(api.count(REFRESH)).toBe(1);
    expect(api.latest.revoked).toBeNull();
    expect(outcomes.every((outcome) => outcome.kind === 'ok')).toBe(true);
    expect(storage.value?.refreshToken).toBe(api.latest.refresh);
  });

  it('refreshes again later with the token the previous refresh stored', async () => {
    const { api, refresher, storage } = setup();
    await refresher.refresh();
    await refresher.refresh();
    expect(api.refreshTokens).toEqual(['tkr_1_0', 'tkr_1_1']);
    expect(api.latest.revoked).toBeNull();
    expect(storage.value?.refreshToken).toBe('tkr_1_2');
  });

  it('without single flight the same calls would end the session (the server rule it protects against)', async () => {
    const api = new FakeApi();
    const session = api.issue();
    const token = session.refresh;
    await Promise.all([
      api.http('POST', '/v1/auth/sessions/refresh', { body: { refreshToken: token } }),
      api.http('POST', '/v1/auth/sessions/refresh', { body: { refreshToken: token } }),
    ]);
    expect(session.revoked).toBe('refresh_reuse');
  });

  it('retries safely when the request never reached the server', async () => {
    const { api, refresher, storage } = setup();
    api.dropRequest(REFRESH);
    expect((await refresher.refresh()).kind).toBe('ok');
    expect(api.latest.revoked).toBeNull();
    expect(storage.value?.refreshToken).toBe(api.latest.refresh);
  });

  it('after a response lost post-rotation, replays the old token on purpose and signs out as orphaned, not as confirmed', async () => {
    const { api, refresher, storage } = setup();
    api.loseResponse(REFRESH);
    // The replay is refused, but a refusal proves nothing about the server's side (ST-05).
    expect(await refresher.refresh()).toEqual({ kind: 'signed_out', reason: 'orphaned' });
    expect(api.requests).toEqual([REFRESH, PROBE, REFRESH]);
    // What the server actually did: the tokens it issued but the device never received are dead too.
    expect(api.latest.revoked).toBe('refresh_reuse');
    expect(storage.value).toBeNull();
  });

  it('a lost rotation whose deliberate replay gets no answer either signs out without claiming the server ended it', async () => {
    const { api, refresher, storage } = setup();
    api.loseResponse(REFRESH); // rotated, response lost
    const probe = api.hold(PROBE, 'after'); // the probe finds the access token rotated away
    const outcome = refresher.refresh();
    await probe.reached;
    api.online = false; // the deliberate replay never arrives
    probe.release();
    expect(await outcome).toEqual({ kind: 'signed_out', reason: 'orphaned' });
    expect(api.latest.revoked).toBeNull();
    expect(storage.value).toBeNull();
  });

  it('keeps the stored session when the outcome is unknown (offline)', async () => {
    const { api, refresher, storage } = setup();
    api.online = false;
    expect(await refresher.refresh()).toEqual({ kind: 'unavailable' });
    expect(storage.value).not.toBeNull();
  });

  it('signs out when the server rejects the refresh token', async () => {
    const { api, refresher, storage } = setup();
    api.latest.revoked = 'sign_out';
    expect(await refresher.refresh()).toEqual({ kind: 'signed_out', reason: 'refused' });
    expect(storage.value).toBeNull();
  });
});

describe('credential lifecycle: obsolete work never touches a newer session (ST-01)', () => {
  it('a refresh answered after sign-out writes nothing back and sends nothing more', async () => {
    const { api, storage, deadline, refresher } = setup();
    const held = api.hold(REFRESH, 'after'); // the server rotates; the answer is slow
    const refresh = refresher.refresh();
    await held.reached;
    const signOut = refresher.signOut();
    deadline.expire(); // the server is too slow: finish on the device
    expect(await signOut).toEqual({ server: 'unconfirmed', localCleared: true, durable: true });
    held.release();
    expect(await refresh).toEqual({ kind: 'signed_out', reason: 'superseded' });
    await flush();
    expect(storage.value).toBeNull();
    expect(storage.log).toEqual(['mark s-1', 'clear', 'unmark']);
    expect(api.requests).toEqual([REFRESH]);
  });

  it('sign-out during a secure-storage write: the write lands first, then the delete, then the revocation uses the new token', async () => {
    const { api, storage, refresher } = setup();
    const write = storage.hold('save');
    const refresh = refresher.refresh();
    await write.reached; // the server rotated and the new tokens are being written
    const signOut = refresher.signOut();
    await flush();
    expect(api.count(DELETE)).toBe(0); // waits for the newest tokens
    write.release();
    expect((await refresh).kind).toBe('ok');
    expect(await signOut).toEqual({ server: 'revoked', localCleared: true, durable: true });
    expect(api.latest.revoked).toBe('sign_out');
    // The marker is recorded after the write already started, and before the revocation.
    expect(storage.log).toEqual(['save s-1 tkr_1_1', 'mark s-1', 'clear', 'unmark']);
    expect(storage.value).toBeNull();
  });

  it('sign-out that gives up during a write still deletes after the write, in order', async () => {
    const { storage, deadline, refresher } = setup();
    const write = storage.hold('save');
    const refresh = refresher.refresh();
    await write.reached;
    const signOut = refresher.signOut();
    deadline.expire();
    await flush();
    write.release();
    expect(await signOut).toEqual({ server: 'unconfirmed', localCleared: true, durable: true });
    expect(await refresh).toEqual({ kind: 'signed_out', reason: 'superseded' });
    expect(storage.log).toEqual(['save s-1 tkr_1_1', 'mark s-1', 'clear', 'unmark']);
    expect(storage.value).toBeNull();
  });

  it('obsolete refresh success cannot overwrite, and its cleanup cannot delete, a newer sign-in', async () => {
    // The reported sequence: the obsolete refresh starts writing, sign-out completes, a new sign-in
    // saves, then the obsolete write lands and its cleanup runs.
    const { api, storage, deadline, refresher } = setup();
    const write = storage.hold('save');
    const refresh = refresher.refresh();
    await write.reached;
    const signOut = refresher.signOut();
    deadline.expire();
    await flush();
    const fresh = newSignIn(api);
    const adopted = refresher.adopt(fresh);
    write.release();
    await Promise.all([refresh, signOut, adopted]);
    expect(storage.log).toEqual([
      'save s-1 tkr_1_1',
      'mark s-1',
      'clear',
      'unmark',
      'save s-2 tkr_2_0',
      'unmark',
    ]);
    expect(storage.value).toEqual(fresh);
    expect(storage.marker).toBeNull();
    expect(await refresher.current()).toEqual({ kind: 'session', session: fresh });
  });

  it('obsolete refresh answered after a newer sign-in cannot overwrite it', async () => {
    const { api, storage, deadline, refresher } = setup();
    const held = api.hold(REFRESH, 'after');
    const refresh = refresher.refresh();
    await held.reached;
    const signOut = refresher.signOut();
    deadline.expire();
    await signOut;
    const fresh = newSignIn(api);
    await refresher.adopt(fresh);
    held.release();
    expect(await refresh).toEqual({ kind: 'signed_out', reason: 'superseded' });
    await flush();
    expect(storage.value).toEqual(fresh);
  });

  it('obsolete refresh rejection cannot delete a newer sign-in', async () => {
    const { api, storage, deadline, refresher } = setup();
    api.latest.revoked = 'sign_out'; // the old session will be refused
    const held = api.hold(REFRESH);
    const refresh = refresher.refresh();
    await held.reached;
    const signOut = refresher.signOut();
    deadline.expire();
    await signOut;
    const fresh = newSignIn(api);
    await refresher.adopt(fresh);
    held.release();
    expect(await refresh).toEqual({ kind: 'signed_out', reason: 'refused' });
    await flush();
    expect(storage.value).toEqual(fresh);
    expect(storage.log).toEqual(['mark s-1', 'clear', 'unmark', 'save s-2 tkr_2_0', 'unmark']);
  });

  it('an obsolete refresh whose answer was lost sends no probe or replay for the old session', async () => {
    const { api, storage, deadline, refresher } = setup();
    api.loseResponse(REFRESH);
    const held = api.hold(REFRESH);
    const refresh = refresher.refresh();
    await held.reached;
    const signOut = refresher.signOut();
    deadline.expire();
    await signOut;
    const fresh = newSignIn(api);
    await refresher.adopt(fresh);
    held.release();
    expect(await refresh).toEqual({ kind: 'signed_out', reason: 'superseded' });
    expect(api.count(PROBE)).toBe(0);
    expect(api.count(REFRESH)).toBe(1);
    expect(storage.value).toEqual(fresh);
  });

  it('a discarded refresh is never joined by the newer session, which starts its own with its own token', async () => {
    const { api, storage, deadline, refresher } = setup();
    const held = api.hold(REFRESH);
    const old = refresher.refresh();
    await held.reached;
    const signOut = refresher.signOut();
    deadline.expire();
    await signOut;
    const fresh = newSignIn(api);
    await refresher.adopt(fresh);
    const next = refresher.refresh();
    expect(next).not.toBe(old);
    expect((await next).kind).toBe('ok');
    held.release();
    await old;
    await flush();
    expect(api.refreshTokens).toEqual(['tkr_2_0', 'tkr_1_0']);
    expect(storage.value?.refreshToken).toBe('tkr_2_1');
    expect(api.sessions[1]?.revoked).toBeNull();
  });

  it('reads wait for queued writes and deletes: storage is never seen half-way', async () => {
    const { storage, refresher } = setup();
    const write = storage.hold('save');
    const refresh = refresher.refresh();
    await write.reached;
    const read = refresher.current();
    await flush();
    write.release();
    await refresh;
    const state = await read;
    expect(state.kind === 'session' && state.session.refreshToken).toBe('tkr_1_1');
  });

  it('a new sign-in waits for an unfinished delete instead of racing it', async () => {
    const { api, storage, refresher } = setup();
    const erase = storage.hold('clear');
    const signOut = refresher.signOut();
    await erase.reached;
    const fresh = newSignIn(api);
    const adopted = refresher.adopt(fresh);
    await flush();
    expect(storage.log).toEqual(['mark s-1']);
    erase.release();
    await Promise.all([signOut, adopted]);
    expect(storage.log).toEqual(['mark s-1', 'clear', 'unmark', 'save s-2 tkr_2_0', 'unmark']);
    expect(storage.value).toEqual(fresh);
  });

  it('a delete that secure storage refuses is reported, its tokens are never handed out, and it can be retried', async () => {
    const { api, storage, refresher } = setup();
    storage.failClears = 2;
    expect(await refresher.signOut()).toEqual({ server: 'revoked', localCleared: false, durable: true });
    expect(storage.value).not.toBeNull(); // still on the device
    expect(storage.marker).toBe('{"v":1,"sessionId":"s-1"}'); // and recorded as ended
    expect(refresher.clearPending()).toBe(true);
    // Tries the delete again, which fails again.
    expect(await refresher.current()).toEqual({ kind: 'cleanupPending' });
    expect(await refresher.refresh()).toEqual({ kind: 'signed_out', reason: 'superseded' });
    expect(api.count(REFRESH)).toBe(0);
    expect(await refresher.retryClear()).toBe(true);
    expect(storage.value).toBeNull();
    expect(storage.marker).toBeNull();
    expect(refresher.clearPending()).toBe(false);
  });
});

describe('server sign-out: confirmed only by the server (ST-02, ST-03)', () => {
  it('a valid access token: one DELETE, no refresh, confirmed', async () => {
    const { api, storage, refresher } = setup();
    expect(await refresher.signOut()).toEqual({ server: 'revoked', localCleared: true, durable: true });
    expect(api.requests).toEqual([DELETE]);
    expect(api.latest.revoked).toBe('sign_out');
    expect(storage.value).toBeNull();
  });

  it('an expired access token: one coordinated refresh, then DELETE with the new token, confirmed', async () => {
    const { api, storage, refresher } = setup();
    api.latest.accessExpired = true;
    expect(await refresher.signOut()).toEqual({ server: 'revoked', localCleared: true, durable: true });
    expect(api.requests).toEqual([DELETE, REFRESH, DELETE]);
    expect(api.latest.revoked).toBe('sign_out');
    expect(storage.value).toBeNull();
  });

  it('joins a refresh already in flight instead of sending a competing one', async () => {
    const { api, refresher } = setup();
    api.latest.accessExpired = true;
    const held = api.hold(REFRESH);
    const refresh = refresher.refresh();
    await held.reached;
    const signOut = refresher.signOut();
    await flush();
    expect(api.requests).toEqual([REFRESH]);
    held.release();
    expect(await signOut).toEqual({ server: 'revoked', localCleared: true, durable: true });
    expect((await refresh).kind).toBe('ok');
    expect(api.requests).toEqual([REFRESH, DELETE]);
    expect(api.refreshTokens).toEqual(['tkr_1_0']);
    expect(api.latest.revoked).toBe('sign_out');
  });

  it('no new refresh starts for the departing session once sign-out began', async () => {
    const { api, refresher } = setup();
    const held = api.hold(DELETE);
    const signOut = refresher.signOut();
    await held.reached;
    expect(await refresher.refresh()).toEqual({ kind: 'signed_out', reason: 'superseded' });
    held.release();
    await signOut;
    expect(api.count(REFRESH)).toBe(0);
  });

  it('an access token rotated away by a refresh this device never received: refused, never reported as revoked', async () => {
    const { api, storage, refresher } = setup();
    api.rotateUnseen(api.latest);
    expect(await refresher.signOut()).toEqual({ server: 'refused', localCleared: true, durable: true });
    // DELETE says `unauthenticated`, which proves nothing; the refresh with the retired token is
    // a replay, which the server answers by revoking, and the device sees only the refusal.
    expect(api.requests).toEqual([DELETE, REFRESH]);
    expect(api.latest.revoked).toBe('refresh_reuse');
    expect(storage.value).toBeNull();
  });

  it('an unrecognized access token with the server unreachable for the refresh: unconfirmed', async () => {
    const { api, refresher } = setup();
    api.rotateUnseen(api.latest);
    api.dropRequest(REFRESH);
    api.dropRequest(PROBE);
    expect(await refresher.signOut()).toEqual({ server: 'unconfirmed', localCleared: true, durable: true });
    expect(api.latest.revoked).toBeNull();
  });

  it('a refresh the server refuses: refused, not a confirmation, and the tokens are gone', async () => {
    const { api, storage, refresher } = setup();
    api.latest.accessExpired = true;
    api.latest.revoked = 'sign_out'; // ended elsewhere
    expect(await refresher.signOut()).toEqual({ server: 'refused', localCleared: true, durable: true });
    expect(storage.value).toBeNull();
  });

  it('a lost refresh response during sign-out: the deliberate replay is sent, and the outcome stays unconfirmed', async () => {
    const { api, refresher } = setup();
    api.latest.accessExpired = true;
    api.loseResponse(REFRESH);
    expect(await refresher.signOut()).toEqual({ server: 'unconfirmed', localCleared: true, durable: true });
    expect(api.requests).toEqual([DELETE, REFRESH, PROBE, REFRESH]);
    expect(api.latest.revoked).toBe('refresh_reuse'); // what the server did; the device cannot see it
  });

  it('a refresh lost before the server during sign-out: one safe retry, then a confirmed revocation', async () => {
    const { api, refresher } = setup();
    api.latest.accessExpired = true;
    api.dropRequest(REFRESH);
    expect(await refresher.signOut()).toEqual({ server: 'revoked', localCleared: true, durable: true });
    expect(api.requests).toEqual([DELETE, REFRESH, PROBE, REFRESH, DELETE]);
    expect(api.latest.revoked).toBe('sign_out');
  });

  it('a lost revocation response is unconfirmed, with no retry', async () => {
    const { api, refresher } = setup();
    api.loseResponse(DELETE);
    expect(await refresher.signOut()).toEqual({ server: 'unconfirmed', localCleared: true, durable: true });
    expect(api.requests).toEqual([DELETE]);
    expect(api.latest.revoked).toBe('sign_out'); // it did happen; the device cannot know
  });

  it('offline: the tokens are deleted and nothing claims the server ended the session', async () => {
    const { api, storage, refresher } = setup();
    api.online = false;
    expect(await refresher.signOut()).toEqual({ server: 'unconfirmed', localCleared: true, durable: true });
    expect(api.requests).toEqual([DELETE]); // one attempt, no retry loop
    expect(storage.value).toBeNull();
    expect(api.latest.revoked).toBeNull();
  });

  it('a slow server cannot hold sign-out: the deadline finishes it on the device, and nothing follows', async () => {
    const { api, storage, deadline, refresher } = setup();
    api.latest.accessExpired = true;
    const held = api.hold(DELETE, 'after');
    const signOut = refresher.signOut();
    await held.reached;
    deadline.expire();
    expect(await signOut).toEqual({ server: 'unconfirmed', localCleared: true, durable: true });
    expect(storage.value).toBeNull();
    held.release(); // `session_expired` arrives late: no refresh is sent for an ended session
    await flush();
    expect(api.requests).toEqual([DELETE]);
  });

  it('repeated sign-out requests share one sign-out', async () => {
    const { api, refresher, deadline } = setup();
    const first = refresher.signOut();
    const second = refresher.signOut();
    expect(second).toBe(first);
    expect(await first).toEqual({ server: 'revoked', localCleared: true, durable: true });
    expect(api.count(DELETE)).toBe(1);
    expect(deadline.started).toBe(1);
  });

  it('signing out with nothing stored deletes and reports unconfirmed without a request', async () => {
    const { api, refresher } = setup({ signedIn: false });
    expect(await refresher.signOut()).toEqual({ server: 'unconfirmed', localCleared: true, durable: true });
    expect(api.requests).toEqual([]);
  });
});
