import { describe, expect, it } from 'vitest';
import { CATALOGS, type Locale } from '@tornaki/i18n';
import { SESSION_KEY, TERMINATION_KEY } from '../src/credential-format';
import { describeError } from '../src/error-info';
import { createSessionRefresher, type StoredSession } from '../src/refresh';
import { CLEANUP_TEXT, NOTICE_TEXT } from '../src/sign-in/ending-text';
import { createSignInFlow, type Persona, type SignInState } from '../src/sign-in-flow';
import { ControlledStorage, flush, ManualDeadline } from './support/controls';
import { FakeApi } from './support/fake-api';

/**
 * Owner decision 36. ST-05: a refused refresh is never reported as a confirmed server-side end.
 * ST-06: a local termination survives an app restart. A restart is staged by building a new
 * refresher and sign-in flow over the same ControlledStorage, with nothing kept in memory; an
 * operation held and never released is one the app was closed during. No timing is used.
 */
const REFRESH = 'POST /v1/auth/sessions/refresh';
const DELETE = 'DELETE /v1/session';
const PROBE = 'GET /v1/session';
const ASSIGNMENTS = 'GET /v1/me/assignments';
const CASHIER_A: Persona = {
  id: 'cashier-a',
  displayName: 'Synthetic Cashier A',
  method: 'google',
  hasAccount: true,
};

/** One app process on the device: its own modules, the device's storage and the shared server. */
function launch(api: FakeApi, storage: ControlledStorage) {
  const deadline = new ManualDeadline();
  const refresher = createSessionRefresher({ http: api.http, storage, signOutDeadline: deadline.start });
  const flow = createSignInFlow({ call: api.call, refresher });
  return { refresher, flow, deadline };
}

/** A device signed in to a fresh server session, and its first app process started. */
async function signedIn(options: { online?: boolean } = {}) {
  const api = new FakeApi();
  const storage = new ControlledStorage();
  storage.value = FakeApi.stored(api.issue());
  api.online = options.online ?? true;
  const app = launch(api, storage);
  await app.flow.start();
  expect(app.flow.getState().step.kind).toBe('done');
  return { api, storage, app };
}

/** Requests sent with one of the given access tokens (what a restored session would send). */
function sentWith(api: FakeApi, from: number) {
  return api.requests.slice(from);
}

function shown(state: SignInState, locale: Locale): string[] {
  const catalog = CATALOGS[locale];
  const lines: string[] = [];
  if (state.notice) {
    lines.push(catalog[NOTICE_TEXT[state.notice]]);
  }
  if (state.error) lines.push(describeError(locale, state.error));
  if (state.step.kind === 'cleanup') {
    const { title, message, action } = CLEANUP_TEXT[state.step.cause];
    lines.push(catalog[title], catalog[message], catalog[action]);
  }
  if (state.step.kind === 'storageUnreadable') {
    lines.push(catalog['signIn.storage.unreadable'], catalog['signIn.retry']);
  }
  return lines;
}

const CONFIRMED_CLAIMS = [/session has ended/i, /ended on (its|the) servers? /i, /انتهت جلستك/];

/** No line on screen claims, in either language, that the server ended the session. */
function claimsNoServerEnd(state: SignInState) {
  for (const locale of ['en', 'ar'] as const) {
    for (const line of shown(state, locale)) {
      for (const claim of CONFIRMED_CLAIMS) expect(line).not.toMatch(claim);
    }
  }
}

describe('ST-05: what each server answer establishes, and what the screen says', () => {
  type Case = {
    name: string;
    stage: (api: FakeApi) => void;
    server: 'revoked' | 'refused' | 'unconfirmed';
    requests: string[];
    revokedOnServer: null | 'sign_out' | 'refresh_reuse';
  };
  const cases: Case[] = [
    {
      name: 'a valid access token: DELETE 204, the one confirmed revocation',
      stage: () => undefined,
      server: 'revoked',
      requests: [DELETE],
      revokedOnServer: 'sign_out',
    },
    {
      name: 'an expired access token: one refresh, then DELETE 204',
      stage: (api) => (api.latest.accessExpired = true),
      server: 'revoked',
      requests: [DELETE, REFRESH, DELETE],
      revokedOnServer: 'sign_out',
    },
    {
      name: 'a refresh refused because the session was revoked elsewhere',
      stage: (api) => {
        api.latest.accessExpired = true;
        api.latest.revoked = 'sign_out';
      },
      server: 'refused',
      requests: [DELETE, REFRESH],
      revokedOnServer: 'sign_out',
    },
    {
      name: 'a refresh refused at the refresh limit: the server session stays open',
      stage: (api) => {
        api.latest.accessExpired = true;
        api.latest.atRefreshLimit = true;
      },
      server: 'refused',
      requests: [DELETE, REFRESH],
      revokedOnServer: null,
    },
    {
      name: 'a refresh answered 401 without revoking anything',
      stage: (api) => {
        api.latest.accessExpired = true;
        api.answer(REFRESH, 401, { code: 'unauthenticated' });
      },
      server: 'refused',
      requests: [DELETE, REFRESH],
      revokedOnServer: null,
    },
    {
      name: 'a refresh answered 403',
      stage: (api) => {
        api.latest.accessExpired = true;
        api.answer(REFRESH, 403, { code: 'forbidden' });
      },
      server: 'refused',
      requests: [DELETE, REFRESH],
      revokedOnServer: null,
    },
    {
      name: 'an access token the server no longer recognizes (rotated unseen)',
      stage: (api) => api.rotateUnseen(api.latest),
      server: 'refused',
      requests: [DELETE, REFRESH],
      revokedOnServer: 'refresh_reuse',
    },
    {
      name: 'a lost refresh response: the deliberate replay revokes, but the device cannot see it',
      stage: (api) => {
        api.latest.accessExpired = true;
        api.loseResponse(REFRESH);
      },
      server: 'unconfirmed',
      requests: [DELETE, REFRESH, PROBE, REFRESH],
      revokedOnServer: 'refresh_reuse',
    },
    {
      name: 'a network failure',
      stage: (api) => (api.online = false),
      server: 'unconfirmed',
      requests: [DELETE],
      revokedOnServer: null,
    },
    {
      name: 'a server failure on DELETE (503)',
      stage: (api) => api.answer(DELETE, 503),
      server: 'unconfirmed',
      requests: [DELETE],
      revokedOnServer: null,
    },
    {
      name: 'a lost DELETE response: revoked on the server, unconfirmed on the device',
      stage: (api) => api.loseResponse(DELETE),
      server: 'unconfirmed',
      requests: [DELETE],
      revokedOnServer: 'sign_out',
    },
  ];

  it.each(cases)('sign-out: $name', async ({ stage, server, requests, revokedOnServer }) => {
    const { api, storage, app } = await signedIn();
    const before = api.requests.length;
    stage(api);
    await app.flow.signOut();
    expect(sentWith(api, before)).toEqual(requests);
    expect(api.latest.revoked).toBe(revokedOnServer);
    expect(storage.value).toBeNull();
    expect(storage.marker).toBeNull();
    const state = app.flow.getState();
    expect(state.step).toEqual({ kind: 'start' });
    // Only a 204 goes without a notice; everything else says the server did not confirm.
    expect(state.notice).toBe(server === 'revoked' ? null : 'signedOutUnconfirmed');
    claimsNoServerEnd(state);
  });

  it.each(cases)('refresher outcome: $name', async ({ stage, server }) => {
    const api = new FakeApi();
    const storage = new ControlledStorage();
    storage.value = FakeApi.stored(api.issue());
    const { refresher } = launch(api, storage);
    stage(api);
    expect(await refresher.signOut()).toEqual({ server, localCleared: true, durable: true });
  });

  it('the sign-out deadline: unconfirmed, and nothing claims the server ended it', async () => {
    const { api, app } = await signedIn();
    const held = api.hold(DELETE);
    const signingOut = app.flow.signOut();
    await held.reached;
    app.deadline.expire();
    await signingOut;
    expect(app.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signedOutUnconfirmed' });
    expect(api.latest.revoked).toBeNull();
  });

  type Ending = {
    name: string;
    stage: (api: FakeApi) => void;
    reason: 'refused' | 'orphaned';
    notice: 'signInAgain' | 'signedOutUnconfirmed';
    revokedOnServer: null | 'sign_out' | 'refresh_reuse';
  };
  const endings: Ending[] = [
    {
      name: 'refused at the refresh limit (server session still open)',
      stage: (api) => (api.latest.atRefreshLimit = true),
      reason: 'refused',
      notice: 'signInAgain',
      revokedOnServer: null,
    },
    {
      name: 'refused 401 for a refresh token the server no longer accepts',
      stage: (api) => (api.latest.refresh = 'tkr_elsewhere'),
      reason: 'refused',
      notice: 'signInAgain',
      revokedOnServer: null,
    },
    {
      name: 'refused 403',
      stage: (api) => api.answer(REFRESH, 403, { code: 'forbidden' }),
      reason: 'refused',
      notice: 'signInAgain',
      revokedOnServer: null,
    },
    {
      name: 'a lost refresh response, then the deliberate replay',
      stage: (api) => api.loseResponse(REFRESH),
      reason: 'orphaned',
      notice: 'signedOutUnconfirmed',
      revokedOnServer: 'refresh_reuse',
    },
  ];

  it.each(endings)('a refresh that ends the session while signed in: $name', async (ending) => {
    const { api, storage, app } = await signedIn();
    api.latest.accessExpired = true;
    ending.stage(api);
    await expect(app.flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({ code: 'session_expired' });
    expect(api.latest.revoked).toBe(ending.revokedOnServer);
    expect(storage.value).toBeNull();
    expect(app.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: ending.notice });
    claimsNoServerEnd(app.flow.getState());
    expect(shown(app.flow.getState(), 'en')).toEqual([
      ending.notice === 'signInAgain'
        ? 'Your sign-in can no longer be used on this device. Sign in again.'
        : 'You are signed out on this device, but Tornaki could not confirm that the session ended on its servers.',
    ]);
    expect(shown(app.flow.getState(), 'ar')).toEqual([
      CATALOGS.ar[ending.notice === 'signInAgain' ? 'signIn.signInAgain' : 'signIn.signedOut.unconfirmed'],
    ]);
  });

  it.each(endings)('the refresher outcome itself: $name', async (ending) => {
    const api = new FakeApi();
    const storage = new ControlledStorage();
    storage.value = FakeApi.stored(api.issue());
    const { refresher } = launch(api, storage);
    ending.stage(api);
    expect(await refresher.refresh()).toEqual({ kind: 'signed_out', reason: ending.reason });
  });

  it('a network failure or a server failure keeps the session: unavailable, not ended', async () => {
    for (const stage of [
      (api: FakeApi) => (api.online = false),
      (api: FakeApi) => {
        api.answer(REFRESH, 503);
        api.answer(PROBE, 503);
      },
    ]) {
      const api = new FakeApi();
      const storage = new ControlledStorage();
      storage.value = FakeApi.stored(api.issue());
      const { refresher } = launch(api, storage);
      stage(api);
      expect(await refresher.refresh()).toEqual({ kind: 'unavailable' });
      expect(storage.value?.sessionId).toBe('s-1');
      expect(storage.marker).toBeNull();
      expect(api.latest.revoked).toBeNull();
    }
  });

  it('a superseded refresh: the server is not asked, and nothing is claimed', async () => {
    const api = new FakeApi();
    const storage = new ControlledStorage();
    const { refresher } = launch(api, storage); // nothing stored
    expect(await refresher.refresh()).toEqual({ kind: 'signed_out', reason: 'superseded' });
    expect(api.requests).toEqual([]);
  });

  it('at start, a refresh refused at the limit asks to sign in again without a server claim', async () => {
    const api = new FakeApi();
    const storage = new ControlledStorage();
    storage.value = FakeApi.stored(api.issue());
    api.latest.accessExpired = true;
    api.latest.atRefreshLimit = true;
    const { flow } = launch(api, storage);
    await flow.start();
    expect(flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'signInAgain' });
    expect(api.latest.revoked).toBeNull();
    expect(storage.value).toBeNull();
  });
});

describe('ST-06: a local sign-out survives an app restart', () => {
  it('1. after a completed sign-out, a restart restores nothing', async () => {
    const { api, storage, app } = await signedIn();
    await app.flow.signOut();
    expect(storage.entries.size).toBe(0);
    const restarted = launch(api, storage);
    const before = api.requests.length;
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(sentWith(api, before)).toEqual(['GET /v1/auth/config']);
  });

  it('2. a failed token delete is finished after a restart, never restored', async () => {
    const { api, storage, app } = await signedIn();
    storage.failClears = 1;
    await app.flow.signOut();
    expect(app.flow.getState().step).toEqual({ kind: 'cleanup', cause: 'signOut', notice: null });
    expect(storage.value?.sessionId).toBe('s-1');
    expect(storage.marker).toBe('{"v":1,"sessionId":"s-1"}');

    const restarted = launch(api, storage);
    const before = api.requests.length;
    await restarted.flow.start();
    expect(restarted.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null });
    expect(storage.entries.size).toBe(0);
    expect(sentWith(api, before)).toEqual(['GET /v1/auth/config']); // no request with the old token
  });

  it('3 and 4. the delete keeps failing after the restart: recovery with Try again, which finishes it', async () => {
    const { api, storage, app } = await signedIn();
    // Every read retries the delete too: the sign-out, the start, the refresh below, one Try again.
    storage.failClears = 4;
    await app.flow.signOut();

    const restarted = launch(api, storage);
    await restarted.flow.start(); // second failure
    expect(restarted.flow.getState()).toMatchObject({
      step: { kind: 'cleanup', cause: 'other', notice: null },
      busy: false,
    });
    expect(shown(restarted.flow.getState(), 'en')).toEqual([
      'Cleanup is not complete',
      'A sign-in that can no longer be used must be removed from this device before you continue. Keep the app open and finish the cleanup.',
      'Finish cleanup',
    ]);
    await expect(restarted.flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({
      code: 'unauthenticated',
    });
    expect(await restarted.refresher.refresh()).toEqual({ kind: 'signed_out', reason: 'superseded' });

    await restarted.flow.retryCleanup(); // third failure
    expect(restarted.flow.getState().step.kind).toBe('cleanup');
    await restarted.flow.retryCleanup();
    expect(restarted.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null, busy: false });
    expect(storage.entries.size).toBe(0);
    expect(api.count(ASSIGNMENTS)).toBe(0);
    expect(api.count(REFRESH)).toBe(0);
  });

  it('5. an offline sign-out stays signed out after a restart with the connection back', async () => {
    const { api, storage, app } = await signedIn({ online: false });
    await app.flow.signOut();
    expect(app.flow.getState().notice).toBe('signedOutUnconfirmed');
    api.online = true;
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(api.latest.revoked).toBeNull(); // the server session is still open, as the notice said
  });

  it('6. the server session still valid, the delete failed offline: the restart does not restore it', async () => {
    const { api, storage, app } = await signedIn({ online: false });
    storage.failClears = 1;
    await app.flow.signOut();
    expect(app.flow.getState().step).toEqual({
      kind: 'cleanup',
      cause: 'signOut',
      notice: 'signedOutUnconfirmed',
    });
    api.online = true;

    const restarted = launch(api, storage);
    const before = api.requests.length;
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(sentWith(api, before)).toEqual(['GET /v1/auth/config']);
    expect(api.latest.revoked).toBeNull();
    expect(storage.entries.size).toBe(0);
  });

  it('7. the sign-out is recorded before any request; closed while revoking, the restart does not restore', async () => {
    const { api, storage, app } = await signedIn();
    const revoking = api.hold(DELETE); // never released: the app is closed during the request
    void app.flow.signOut();
    await revoking.reached;
    expect(storage.log).toEqual(['mark s-1']);
    expect(storage.value?.sessionId).toBe('s-1');

    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(storage.entries.size).toBe(0);
    expect(api.latest.revoked).toBeNull(); // the DELETE never reached the server
  });

  it('8a. closed after the marker, before the delete: the restart deletes', async () => {
    const { api, storage, app } = await signedIn();
    storage.hold('clear'); // never released
    void app.flow.signOut();
    await flush();
    await flush();
    expect(storage.log).toEqual(['mark s-1']);
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(storage.entries.size).toBe(0);
  });

  it('8b. closed after the delete, before the marker was removed: nothing to restore, marker dropped', async () => {
    const { api, storage, app } = await signedIn();
    const unmark = storage.hold('unmark'); // never released
    void app.flow.signOut();
    await unmark.reached;
    expect(storage.value).toBeNull();
    expect(storage.marker).not.toBeNull();
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(storage.entries.size).toBe(0);
  });

  it('8c. closed during a new sign-in, after its write and before the old marker was removed: the new session is kept', async () => {
    const { api, storage, app } = await signedIn();
    storage.failClears = 1;
    await app.flow.signOut(); // recovery state; the old marker names s-1
    const unmark = storage.hold('unmark');
    void app.refresher.adopt(FakeApi.stored(api.issue(), 'Synthetic Cashier B'));
    await unmark.reached; // s-2 is written; the app is closed now
    expect(storage.value?.sessionId).toBe('s-2');
    expect(storage.marker).toBe('{"v":1,"sessionId":"s-1"}');
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toMatchObject({ kind: 'done', session: { sessionId: 's-2' } });
    expect(storage.marker).toBeNull();
  });

  it('8d. closed before the marker landed: the sign-out had not been recorded yet, so the session is restored (documented window)', async () => {
    const { api, storage, app } = await signedIn();
    storage.hold('mark'); // never released: the write did not land
    void app.flow.signOut();
    await flush();
    const restarted = launch(api, storage);
    await restarted.flow.start();
    // No request had been sent and nothing was deleted: the device is as before the tap.
    expect(api.count(DELETE)).toBe(0);
    expect(restarted.flow.getState().step).toMatchObject({ kind: 'done', session: { sessionId: 's-1' } });
  });

  it('9a. a marker write refused: the delete still completes the sign-out', async () => {
    const { api, storage, app } = await signedIn();
    storage.failures.mark = 1;
    await app.flow.signOut();
    expect(app.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null });
    expect(storage.entries.size).toBe(0);
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
  });

  it('9b. the marker refused before the request, then written when the delete fails: durable', async () => {
    const { api, storage, app } = await signedIn();
    storage.failures.mark = 1;
    storage.failClears = 1;
    expect(await app.refresher.signOut()).toEqual({ server: 'revoked', localCleared: false, durable: true });
    // Retried before the delete; written, it makes the failed delete durable.
    expect(storage.log).toEqual(['mark failed', 'mark s-1', 'clear failed']);
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(storage.entries.size).toBe(0);
  });

  it('9c. every write and delete refused: incomplete and not durable; only this process keeps the tokens unused (unavoidable limit)', async () => {
    const { api, storage, app } = await signedIn({ online: false });
    storage.failures.mark = 3; // before the request, before the delete, after the failed delete
    storage.failClears = 1;
    expect(await app.refresher.signOut()).toEqual({
      server: 'unconfirmed',
      localCleared: false,
      durable: false,
    });
    // In this process: fail closed.
    expect(app.refresher.clearPending()).toBe(true);
    expect(await app.refresher.refresh()).toEqual({ kind: 'signed_out', reason: 'superseded' });
    // The flow never presents this as done: its own sign-out shows the recovery state.
    const flowCase = await signedIn({ online: false });
    flowCase.storage.failures.mark = 3;
    flowCase.storage.failClears = 1;
    await flowCase.app.flow.signOut();
    expect(flowCase.app.flow.getState().step).toEqual({
      kind: 'cleanup',
      cause: 'signOut',
      notice: 'signedOutUnconfirmed',
    });
    // After a restart nothing records the sign-out, so a session the server still accepts comes
    // back. No client-side design can prevent this when secure storage refuses every write.
    api.online = true;
    storage.value = FakeApi.stored(api.latest);
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step.kind).toBe('done');
  });

  it('10. the marker cannot be read at start: nothing restored, no request, recovery with Try again', async () => {
    const { api, storage, app } = await signedIn();
    storage.failClears = 1;
    await app.flow.signOut();
    storage.failures.readMark = 2;
    const restarted = launch(api, storage);
    const before = api.requests.length;
    await restarted.flow.start();
    expect(restarted.flow.getState()).toMatchObject({ step: { kind: 'storageUnreadable' }, busy: false });
    expect(shown(restarted.flow.getState(), 'en')).toEqual([
      'Tornaki could not read the sign-in saved on this device. Try again.',
      'Try again',
    ]);
    expect(shown(restarted.flow.getState(), 'ar')).toEqual([
      CATALOGS.ar['signIn.storage.unreadable'],
      CATALOGS.ar['signIn.retry'],
    ]);
    await expect(restarted.flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({
      code: 'unauthenticated',
    });
    await restarted.flow.retryRestore(); // fails again
    expect(restarted.flow.getState().step).toEqual({ kind: 'storageUnreadable' });
    await restarted.flow.retryRestore();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(storage.entries.size).toBe(0);
    expect(sentWith(api, before)).toEqual(['GET /v1/auth/config']);
  });

  it('10b. a marker read failure with an ordinary saved session: restored only once the read succeeds', async () => {
    const api = new FakeApi();
    const storage = new ControlledStorage();
    storage.value = FakeApi.stored(api.issue());
    storage.failures.readMark = 1;
    const { flow } = launch(api, storage);
    await flow.start();
    expect(flow.getState().step).toEqual({ kind: 'storageUnreadable' });
    expect(api.count(PROBE)).toBe(0);
    await flow.retryRestore();
    expect(flow.getState().step).toMatchObject({ kind: 'done', session: { sessionId: 's-1' } });
  });

  it('11. the marker cannot be removed: the sign-out is still complete, and a later sign-in is never ended by it', async () => {
    const { api, storage, app } = await signedIn();
    storage.failures.unmark = 2; // after the sign-out's delete, and again after the new sign-in
    await app.flow.signOut();
    expect(app.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null });
    expect(storage.value).toBeNull();
    expect(storage.marker).toBe('{"v":1,"sessionId":"s-1"}');
    await app.flow.choose('google');
    await app.flow.signInAs(CASHIER_A);
    expect(storage.value?.sessionId).toBe('s-2');
    expect(storage.marker).toBe('{"v":1,"sessionId":"s-1"}');
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toMatchObject({ kind: 'done', session: { sessionId: 's-2' } });
    expect(storage.marker).toBeNull();
  });

  it('12a. the tokens cannot be read while a marker exists: deleted unread, never restored', async () => {
    const { api, storage, app } = await signedIn();
    storage.failClears = 1;
    await app.flow.signOut();
    storage.failures.load = 1;
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(storage.entries.size).toBe(0);
  });

  it('12b. the tokens cannot be read and there is no marker: nothing restored, sign-in offered', async () => {
    const api = new FakeApi();
    const storage = new ControlledStorage();
    storage.value = FakeApi.stored(api.issue());
    storage.failures.load = 1;
    const { flow } = launch(api, storage);
    await flow.start();
    expect(flow.getState().step).toEqual({ kind: 'start' });
    expect(api.count(PROBE)).toBe(0);
    await flow.choose('google');
    await flow.signInAs(CASHIER_A);
    expect(storage.value?.sessionId).toBe('s-2');
  });

  it('12c. a sign-in whose write is refused stays signed out and explains', async () => {
    const api = new FakeApi();
    const storage = new ControlledStorage();
    const { flow } = launch(api, storage);
    await flow.start();
    await flow.choose('google');
    storage.failures.save = 1;
    await flow.signInAs(CASHIER_A);
    expect(flow.getState()).toMatchObject({ step: { kind: 'personas' }, error: {} });
    expect(storage.value).toBeNull();
  });

  it('12d. a refresh whose new tokens cannot be saved fails closed: replayed, signed out', async () => {
    const { api, storage, app } = await signedIn();
    api.latest.accessExpired = true;
    storage.failures.save = 1;
    await expect(app.flow.authed('GET', '/v1/me/assignments')).rejects.toEqual({ code: 'session_expired' });
    expect(api.requests.slice(-2)).toEqual([REFRESH, REFRESH]); // the rotation, then the replay
    expect(api.latest.revoked).toBe('refresh_reuse');
    expect(storage.value).toBeNull();
    expect(app.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: 'sessionNotSaved' });
  });

  it.each([
    ['not JSON', 'garbage'],
    ['cut short', '{"v":1,"sessionId":"s-'],
    ['an unknown version', '{"v":2,"sessionId":"s-1"}'],
    ['an empty session ID', '{"v":1,"sessionId":""}'],
  ])('13a. a malformed marker (%s) ends whatever tokens are stored', async (_label, raw) => {
    const api = new FakeApi();
    const storage = new ControlledStorage();
    storage.value = FakeApi.stored(api.issue());
    storage.entries.set(TERMINATION_KEY, raw);
    const { flow } = launch(api, storage);
    await flow.start();
    expect(flow.getState().step).toEqual({ kind: 'start' });
    expect(storage.entries.size).toBe(0);
    expect(api.count(PROBE)).toBe(0);
  });

  it.each([
    ['cut short', '{"sessionId":"s-1","accessToken":"tka_1_0","refreshTo'],
    ['without a refresh token', '{"sessionId":"s-1","accessToken":"tka_1_0","displayName":null}'],
    [
      'an empty access token',
      '{"sessionId":"s-1","accessToken":"","refreshToken":"tkr_1_0","displayName":null}',
    ],
    ['a number for a name', '{"sessionId":"s-1","accessToken":"a","refreshToken":"r","displayName":7}'],
    ['not an object', '"tka_1_0"'],
    ['null', 'null'],
  ])('13b. malformed tokens (%s) never authenticate, and are deleted', async (_label, raw) => {
    const api = new FakeApi();
    api.issue();
    const storage = new ControlledStorage();
    storage.entries.set(SESSION_KEY, raw);
    const { flow } = launch(api, storage);
    await flow.start();
    expect(flow.getState().step).toEqual({ kind: 'start' });
    expect(api.requests).toEqual(['GET /v1/auth/config']);
    expect(storage.entries.size).toBe(0);
  });

  it('14. a session saved by the earlier app version is restored unchanged', async () => {
    const api = new FakeApi();
    const session = api.issue();
    const storage = new ControlledStorage();
    // Exactly what the decision 31 saveSession wrote: JSON.stringify of the stored session.
    const legacy: StoredSession = {
      sessionId: session.id,
      accessToken: session.access,
      refreshToken: session.refresh,
      displayName: 'Synthetic Cashier A',
    };
    storage.entries.set(SESSION_KEY, JSON.stringify(legacy));
    const { flow } = launch(api, storage);
    await flow.start();
    expect(flow.getState().step).toEqual({ kind: 'done', session: legacy });
    expect(storage.log).toEqual([]); // nothing rewritten
    // And it keeps working: a refresh rotates it in the same format.
    api.latest.accessExpired = true;
    await flow.authed('GET', '/v1/me/assignments');
    expect(JSON.parse(storage.entries.get(SESSION_KEY) ?? '')).toEqual({
      ...legacy,
      accessToken: 'tka_1_1',
      refreshToken: 'tkr_1_1',
    });
  });

  it('14b. an earlier session with no name, or with extra fields, is restored too', async () => {
    for (const raw of [
      '{"sessionId":"s-1","accessToken":"tka_1_0","refreshToken":"tkr_1_0","displayName":null}',
      '{"refreshToken":"tkr_1_0","sessionId":"s-1","accessToken":"tka_1_0"}',
      '{"sessionId":"s-1","accessToken":"tka_1_0","refreshToken":"tkr_1_0","displayName":"A","extra":true}',
    ]) {
      const api = new FakeApi();
      api.issue();
      const storage = new ControlledStorage();
      storage.entries.set(SESSION_KEY, raw);
      const { flow } = launch(api, storage);
      await flow.start();
      expect(flow.getState().step).toMatchObject({
        kind: 'done',
        session: { sessionId: 's-1', accessToken: 'tka_1_0' },
      });
    }
  });
});

describe('ST-06: concurrency with durable termination', () => {
  it('sign-out during a refresh in flight, closed before the delete: the restart restores neither old nor rotated tokens', async () => {
    const { api, storage, app } = await signedIn();
    api.latest.accessExpired = true;
    const write = storage.hold('save');
    const call = app.flow.authed('GET', '/v1/me/assignments').catch((failure: unknown) => failure);
    await write.reached; // the rotated tokens are being written
    storage.hold('clear'); // the app will be closed at the delete
    void app.flow.signOut();
    write.release();
    await flush();
    await flush();
    await flush();
    expect(storage.log.slice(0, 2)).toEqual(['save s-1 tkr_1_1', 'mark s-1']);
    void call;
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(storage.entries.size).toBe(0);
  });

  it('a refresh that ended the session, closed before its delete: the restart does not restore', async () => {
    const { api, storage, app } = await signedIn();
    api.latest.accessExpired = true;
    api.latest.atRefreshLimit = true; // the server keeps the session open
    storage.hold('clear'); // never released
    void app.flow.authed('GET', '/v1/me/assignments').catch(() => undefined);
    await flush();
    await flush();
    await flush();
    expect(storage.log).toEqual(['mark s-1']);
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
    expect(api.latest.revoked).toBeNull();
    expect(storage.entries.size).toBe(0);
  });

  it('a late refresh answer after termination writes nothing and is not restored after a restart', async () => {
    const { api, storage, app } = await signedIn();
    api.latest.accessExpired = true;
    const held = api.hold(REFRESH, 'after');
    const call = app.flow.authed('GET', '/v1/me/assignments').catch((failure: unknown) => failure);
    await held.reached;
    const signingOut = app.flow.signOut();
    app.deadline.expire();
    await signingOut;
    held.release();
    await call;
    await flush();
    expect(storage.entries.size).toBe(0);
    const restarted = launch(api, storage);
    await restarted.flow.start();
    expect(restarted.flow.getState().step).toEqual({ kind: 'start' });
  });

  it('a cleanup retry while another is pending: one delete, both report done', async () => {
    const { storage, app } = await signedIn();
    storage.failClears = 1;
    await app.refresher.signOut();
    const erase = storage.hold('clear');
    const first = app.refresher.retryClear();
    const second = app.refresher.retryClear();
    await erase.reached;
    erase.release();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(storage.log.filter((entry) => entry === 'clear')).toHaveLength(1);
  });

  it('repeated Try again presses send one delete at a time', async () => {
    const { storage, app } = await signedIn();
    storage.failClears = 1;
    await app.flow.signOut();
    const erase = storage.hold('clear');
    const first = app.flow.retryCleanup();
    const second = app.flow.retryCleanup(); // ignored while busy
    await erase.reached;
    erase.release();
    await Promise.all([first, second]);
    expect(storage.log.filter((entry) => entry.startsWith('clear'))).toEqual(['clear failed', 'clear']);
    expect(app.flow.getState().step).toEqual({ kind: 'start' });
  });

  it('repeated sign-out presses record one marker and send one revocation', async () => {
    const { api, storage, app } = await signedIn();
    await Promise.all([app.flow.signOut(), app.flow.signOut(), app.refresher.signOut()]);
    expect(api.count(DELETE)).toBe(1);
    expect(storage.log).toEqual(['mark s-1', 'clear', 'unmark']);
  });

  it('a new sign-in after cleanup finished on restart works, and its session survives the next restart', async () => {
    const { api, storage, app } = await signedIn();
    storage.failClears = 1;
    await app.flow.signOut();
    const restarted = launch(api, storage);
    await restarted.flow.start();
    await restarted.flow.choose('google');
    await restarted.flow.signInAs(CASHIER_A);
    expect(restarted.flow.getState().step).toMatchObject({ kind: 'done', session: { sessionId: 's-2' } });
    const again = launch(api, storage);
    await again.flow.start();
    expect(again.flow.getState().step).toMatchObject({ kind: 'done', session: { sessionId: 's-2' } });
    expect(api.sessions[1]?.revoked).toBeNull();
  });

  it('a stale cleanup retry after a newer session was adopted never deletes it', async () => {
    const { api, storage, app } = await signedIn();
    storage.failClears = 1;
    await app.refresher.signOut();
    const fresh = FakeApi.stored(api.issue(), 'Synthetic Cashier B');
    await app.refresher.adopt(fresh);
    expect(await app.refresher.retryClear()).toBe(true);
    expect(storage.value).toEqual(fresh);
    expect(storage.marker).toBeNull();
    const restarted = launch(api, storage);
    expect(await restarted.refresher.current()).toEqual({ kind: 'session', session: fresh });
  });

  it('a stale sign-out finishing after a newer sign-in neither marks nor deletes it', async () => {
    const { api, storage, app } = await signedIn();
    const revoking = api.hold(DELETE);
    const signOut = app.refresher.signOut();
    await revoking.reached;
    app.deadline.expire();
    await signOut;
    const fresh = FakeApi.stored(api.issue(), 'Synthetic Cashier B');
    await app.refresher.adopt(fresh);
    revoking.release();
    await flush();
    expect(storage.value).toEqual(fresh);
    expect(storage.marker).toBeNull();
    expect(storage.log.slice(-2)).toEqual(['save s-2 tkr_2_0', 'unmark']);
  });

  it('switching language during the recovery state retries nothing, restores nothing and sends nothing', async () => {
    const { api, storage, app } = await signedIn();
    storage.failClears = 2;
    await app.flow.signOut();
    const restarted = launch(api, storage);
    await restarted.flow.start();
    const recovery = restarted.flow.getState();
    expect(recovery.step.kind).toBe('cleanup');
    const requests = api.requests.length;
    const operations = storage.log.length;
    for (const locale of ['ar', 'en', 'ar'] as const) shown(restarted.flow.getState(), locale);
    expect(restarted.flow.getState()).toBe(recovery);
    expect(api.requests.length).toBe(requests);
    expect(storage.log.length).toBe(operations);
    expect(shown(recovery, 'ar')).toEqual([
      CATALOGS.ar['signIn.cleanup.other.title'],
      CATALOGS.ar['signIn.cleanup.other.message'],
      CATALOGS.ar['signIn.cleanup.finish'],
    ]);
  });
});
