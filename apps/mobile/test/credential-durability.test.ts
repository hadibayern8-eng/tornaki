import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeSession, SESSION_KEY, TERMINATION_KEY } from '../src/credential-format';
import { LANGUAGE_KEY } from '../src/device-settings';
import { createSessionRefresher } from '../src/refresh';
import { secureStorage } from '../src/session';
import { createSignInFlow, type Persona } from '../src/sign-in-flow';
import { AndroidPhone } from './support/android-phone';
import { flush, ManualDeadline } from './support/controls';
import { FakeApi } from './support/fake-api';

/**
 * Owner decision 71A, C3-02: the stored session on an Android phone whose disk refuses to write. The app's real
 * storage adapter, credential owner and sign-in flow run over a model of the native module (android-phone.ts).
 * `relaunch` is a new process: only what reached the disk is left. Synthetic tokens only.
 */
const device = vi.hoisted(() => ({ phone: undefined as unknown as AndroidPhone }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: (key: string) => device.phone.getItemAsync(key),
  setItemAsync: (key: string, value: string) => device.phone.setItemAsync(key, value),
  deleteItemAsync: (key: string) => device.phone.deleteItemAsync(key),
}));

const REFRESH = 'POST /v1/auth/sessions/refresh';
const DELETE = 'DELETE /v1/session';
const PERSONA: Persona = {
  id: 'cashier-a',
  displayName: 'Synthetic Cashier A',
  method: 'google',
  hasAccount: true,
};

let phone: AndroidPhone;
let api: FakeApi;
beforeEach(() => {
  phone = device.phone = new AndroidPhone();
  api = new FakeApi();
});

const onDisk = () => decodeSession(phone.disk.get(SESSION_KEY) ?? null);
const diskHolds = (id: string | null) => {
  const stored = onDisk();
  expect(stored && stored !== 'malformed' ? stored.sessionId : stored).toBe(id);
};

/** The app's modules built anew. In the same process Android's memory is still there. */
function modules() {
  const deadline = new ManualDeadline();
  const refresher = createSessionRefresher({
    http: api.http,
    storage: secureStorage,
    signOutDeadline: deadline.start,
  });
  return { refresher, flow: createSignInFlow({ call: api.call, refresher }), deadline };
}
async function launch() {
  const app = modules();
  await app.flow.start();
  return app;
}
const relaunch = () => {
  phone.kill();
  return launch();
};
async function signedIn() {
  const app = await launch();
  await app.flow.signInAs(PERSONA);
  expect(app.flow.getState().step.kind).toBe('done');
  return app;
}
const step = (app: { flow: ReturnType<typeof createSignInFlow> }) => app.flow.getState().step.kind;

describe('a new sign-in', () => {
  it('that the disk took is there after a restart', async () => {
    await signedIn();
    diskHolds('s-1');
    expect(step(await relaunch())).toBe('done');
  });

  it('that the disk silently refused is not shown as signed in, and leaves no session open', async () => {
    const app = await launch();
    phone.refuses = true;
    await app.flow.signInAs(PERSONA);
    expect(step(app)).not.toBe('done');
    await flush();
    expect(api.latest.revoked).toBe('sign_out');
    diskHolds(null);
    expect(step(await relaunch())).toBe('start');
  });

  it('that failed does not come back when a later write brings the memory to the disk', async () => {
    const app = await launch();
    phone.refuseNext = 2; // the write itself and its confirmation
    await app.flow.signInAs(PERSONA);
    expect(step(app)).not.toBe('done');
    await secureStorage.set(LANGUAGE_KEY, 'ar');
    diskHolds(null);
    expect(step(await relaunch())).toBe('start');
  });

  it('after a refused one works again once the disk does', async () => {
    const app = await launch();
    phone.refuses = true;
    await app.flow.signInAs(PERSONA);
    expect(step(app)).toBe('signOutFailed');
    phone.refuses = false;
    await app.flow.retrySignOut();
    expect(step(app)).toBe('start');
    await app.flow.signInAs(PERSONA);
    expect(step(app)).toBe('done');
    diskHolds(api.latest.id);
    expect(step(await relaunch())).toBe('done');
  });

  it('is not begun over by an error of the Keystore, which changes nothing', async () => {
    const app = await launch();
    phone.throwOnSet = true;
    await app.flow.signInAs(PERSONA);
    expect(app.flow.getState()).toMatchObject({
      step: { kind: 'start' },
      error: { code: 'sign_in_not_kept' },
    });
    diskHolds(null);
  });
});

describe('a refresh', () => {
  it('whose new tokens the disk took goes on after a restart, without a replay', async () => {
    const app = await signedIn();
    expect(await app.refresher.refresh()).toMatchObject({ kind: 'ok' });
    const again = await relaunch();
    expect(step(again)).toBe('done');
    expect(await again.refresher.refresh()).toMatchObject({ kind: 'ok' });
    expect(api.latest.revoked).toBeNull();
  });

  it('whose new tokens the disk silently refused never counts as done', async () => {
    const app = await signedIn();
    phone.refuses = true;
    const outcome = await app.refresher.refresh();
    // The earlier tokens are still whole on the disk, and the server has retired them.
    expect(onDisk()).toMatchObject({ sessionId: 's-1', refreshToken: 'tkr_1_0' });
    expect(outcome).toEqual({ kind: 'signed_out', reason: 'orphaned' });
    expect(api.latest.revoked).toBe('refresh_reuse');
    // Still refusing after a restart: the tokens cannot be deleted, and nothing uses them.
    expect(step(await relaunch())).toBe('signOutFailed');
    phone.refuses = false;
    expect(step(await relaunch())).toBe('start');
    diskHolds(null);
  });

  it('survives one refused write: the confirmation writes it again', async () => {
    const app = await signedIn();
    phone.refuseNext = 1;
    expect(await app.refresher.refresh()).toMatchObject({ kind: 'ok' });
    expect(onDisk()).toMatchObject({ refreshToken: 'tkr_1_1' });
    expect(step(await relaunch())).toBe('done');
    expect(api.latest.revoked).toBeNull();
  });

  it('interrupted by the end of the app after the server rotated: the earlier session never works again', async () => {
    const app = await signedIn();
    const held = api.hold(REFRESH, 'after');
    void app.refresher.refresh();
    await held.reached;
    const again = await relaunch();
    expect(step(again)).toBe('start');
    expect(again.flow.getState().notice).toBe('signInAgain');
    expect(api.latest.revoked).toBe('refresh_reuse');
    diskHolds(null);
  });
});

describe('signing out', () => {
  it.each([true, false])('is complete after a restart (server reached: %s)', async (online) => {
    const app = await signedIn();
    api.online = online;
    await app.flow.signOut();
    expect(step(app)).toBe('start');
    expect([...phone.disk.keys()]).toEqual([]);
    expect(step(await relaunch())).toBe('start');
  });

  it('closed while the server is asked: the marker on the disk ends the session at the next start', async () => {
    const app = await signedIn();
    api.hold(DELETE);
    void app.flow.signOut();
    await flush();
    expect(phone.disk.has(TERMINATION_KEY)).toBe(true);
    expect(step(await relaunch())).toBe('start');
    expect([...phone.disk.keys()]).toEqual([]);
  });

  it('is not called durable when the disk refused the marker and the delete', async () => {
    const app = await signedIn();
    api.online = false;
    phone.refuses = true;
    const result = await app.refresher.signOut();
    expect(phone.disk.has(TERMINATION_KEY)).toBe(false);
    expect(result).toEqual({ server: 'unconfirmed', localCleared: false, durable: false });
  });

  it('writes the marker once the disk takes it, though the delete was refused', async () => {
    const app = await signedIn();
    api.online = false;
    // Refused: the marker, its confirmation, both again before the delete, and the delete.
    phone.refuseNext = 5;
    const result = await app.refresher.signOut();
    expect(result).toMatchObject({ localCleared: false, durable: true });
    // The marker's write brought the delete that waited in memory to the disk with it.
    diskHolds(null);
    expect(step(await relaunch())).toBe('start');
  });

  it('is offered again until the disk works, and then holds', async () => {
    const app = await signedIn();
    api.online = false;
    phone.refuses = true;
    await app.flow.signOut();
    expect(step(app)).toBe('signOutFailed');
    await app.flow.retrySignOut();
    expect(step(app)).toBe('signOutFailed');
    phone.refuses = false;
    await app.flow.retrySignOut();
    expect(step(app)).toBe('start');
    expect([...phone.disk.keys()]).toEqual([]);
    expect(step(await relaunch())).toBe('start');
  });

  it('known only to memory is not taken for complete when the app starts anew in the same process', async () => {
    const app = await signedIn();
    api.online = false;
    phone.refuses = true;
    await app.flow.signOut();
    // Memory: a marker and no tokens. Disk: the tokens and no marker.
    const again = await launch();
    expect(step(again)).toBe('signOutFailed');
    phone.refuses = false;
    await again.flow.retrySignOut();
    expect(step(await relaunch())).toBe('start');
  });

  /** Not a guarantee: the limit no client can remove (docs/decisions/0005, section 5). */
  it('LIMIT: refused by the disk to the end and unknown to the server, the session returns after a restart', async () => {
    const app = await signedIn();
    api.online = false;
    phone.refuses = true;
    await app.flow.signOut();
    expect(step(app)).toBe('signOutFailed');
    api.online = true;
    expect(step(await relaunch())).toBe('done');
  });

  it('refused by the disk but known to the server: the session does not return', async () => {
    const app = await signedIn();
    phone.refuses = true;
    await app.flow.signOut();
    expect(step(app)).toBe('signOutFailed');
    expect(api.latest.revoked).toBe('sign_out');
    phone.refuses = false;
    expect(step(await relaunch())).toBe('start');
    diskHolds(null);
  });

  it('during a refresh whose tokens the disk refuses leaves neither', async () => {
    const app = await signedIn();
    const held = api.hold(REFRESH, 'after');
    const refreshing = app.refresher.refresh();
    await held.reached;
    const leaving = app.refresher.signOut();
    await flush(); // the marker is on the disk
    phone.refuseNext = 2; // the rotated tokens and their confirmation
    held.release();
    expect((await refreshing).kind).toBe('signed_out');
    expect(await leaving).toMatchObject({ localCleared: true, durable: true });
    expect(api.latest.revoked).not.toBeNull();
    expect(step(await relaunch())).toBe('start');
  });
});

describe('two accounts on one phone', () => {
  it('the second sign-in is the one a restart finds', async () => {
    const app = await signedIn();
    await app.flow.signOut();
    await app.flow.signInAs(PERSONA);
    diskHolds('s-2');
    const again = await relaunch();
    expect(again.flow.getState().step).toMatchObject({ kind: 'done', session: { sessionId: 's-2' } });
  });

  it('a second sign-in the disk refuses brings back neither account', async () => {
    const app = await signedIn();
    await app.flow.signOut();
    phone.refuses = true;
    await app.flow.signInAs(PERSONA);
    expect(step(app)).not.toBe('done');
    const again = await relaunch();
    expect(step(again)).toBe('start');
    diskHolds(null);
  });

  it('a late refresh of the first never replaces the second', async () => {
    const app = await signedIn();
    const held = api.hold(REFRESH, 'after');
    const late = app.refresher.refresh();
    await held.reached;
    await app.refresher.adopt(FakeApi.stored(api.issue()));
    held.release();
    expect(await late).toEqual({ kind: 'signed_out', reason: 'superseded' });
    diskHolds('s-2');
  });
});
