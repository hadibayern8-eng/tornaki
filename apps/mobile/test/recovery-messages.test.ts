import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CATALOGS, type Locale } from '@tornaki/i18n';
import { SESSION_KEY } from '../src/credential-format';
import { describeError } from '../src/error-info';
import { createSessionRefresher } from '../src/refresh';
import { secureStorage } from '../src/session';
import { CLEANUP_TEXT, NOTICE_TEXT } from '../src/sign-in/ending-text';
import { createSignInFlow, type CleanupCause, type Persona } from '../src/sign-in-flow';
import { AndroidPhone } from './support/android-phone';
import { ManualDeadline } from './support/controls';
import { FakeApi } from './support/fake-api';

/**
 * Owner decision 71B, C3-04: what the customer reads when tokens nobody may use are still on the device names what
 * left them there, to the end of the cleanup, and its button asks the server nothing. The app's real storage
 * adapter, credential owner and flow run over the model of an Android phone (credential-durability.test.ts).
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
const SEND = 'POST /v1/auth/phone/challenges';
const DELETE = 'DELETE /v1/session';
const ASSIGNMENTS = 'GET /v1/me/assignments';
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

async function launch() {
  const refresher = createSessionRefresher({
    http: api.http,
    storage: secureStorage,
    signOutDeadline: new ManualDeadline().start,
  });
  const flow = createSignInFlow({ call: api.call, refresher });
  await flow.start();
  return { flow, refresher };
}
type App = Awaited<ReturnType<typeof launch>>;
/** A new process: only what reached the disk is left. */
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

/** Title, message and button of the cleanup page, or the notice and error of any other. */
function read(app: App, locale: Locale = 'en'): string[] {
  const { step, notice, error } = app.flow.getState();
  const say = CATALOGS[locale];
  if (step.kind === 'cleanup') {
    const { title, message, action } = CLEANUP_TEXT[step.cause];
    return [say[title], say[message], say[action]];
  }
  return [...(notice ? [say[NOTICE_TEXT[notice]]] : []), ...(error ? [describeError(locale, error)] : [])];
}
const TITLES: Record<CleanupCause, [string, string]> = {
  signIn: ['Couldn’t save your sign-in', 'تعذّر حفظ تسجيل دخولك'],
  refresh: ['Your session couldn’t be saved', 'تعذّر حفظ جلستك'],
  signOut: ['Sign-out is not complete', 'لم يكتمل تسجيل الخروج'],
  other: ['Cleanup is not complete', 'لم تكتمل الإزالة'],
};
function expectCleanup(app: App, cause: CleanupCause) {
  expect(app.flow.getState().step).toMatchObject({ kind: 'cleanup', cause });
  expect([read(app)[0], read(app, 'ar')[0]]).toEqual(TITLES[cause]);
}

/** Refused twice more, then done. Nothing leaves the phone meanwhile, however often the button is pressed. */
async function cleanUp(app: App, cause: CleanupCause) {
  phone.refuses = true;
  const sent = api.requests.length;
  for (let again = 0; again < 2; again += 1) {
    await app.flow.retryCleanup();
    expectCleanup(app, cause);
  }
  phone.refuses = false;
  await Promise.all([app.flow.retryCleanup(), app.flow.retryCleanup()]);
  expect(app.flow.getState()).toMatchObject({ step: { kind: 'start' }, busy: false, phone: '', code: '' });
  expect([...phone.disk.keys()]).toEqual([]);
  expect(api.requests.slice(sent)).toEqual([]);
}

describe('a new sign-in the device could not save', () => {
  it('and nothing left behind: the sign-in page says so', async () => {
    const app = await launch();
    phone.refuseNext = 2; // the write and its confirmation
    await app.flow.signInAs(PERSONA);
    expect(app.flow.getState()).toMatchObject({ step: { kind: 'start' }, notice: null });
    expect(read(app)).toEqual([
      'You are not signed in: this device could not save the sign-in. Free up some storage and try again.',
    ]);
  });

  it('and could not be removed: it never speaks of a sign-out, and the button sends no code and signs nobody in', async () => {
    const app = await launch();
    app.flow.setPhone('+961 71 123 401');
    await app.flow.sendCode('en');
    app.flow.setCode('123456');
    phone.refuses = true;
    await app.flow.verify();
    expectCleanup(app, 'signIn');
    expect(read(app).join(' ')).not.toMatch(/sign(ed)?[- ]out/i);
    expect(read(app, 'ar').join(' ')).not.toContain('الخروج');
    await cleanUp(app, 'signIn');
    expect(read(app)).toEqual([]);
    expect(api.count(SEND)).toBe(1);
    expect(api.sessions).toHaveLength(1);
    expect(api.latest.revoked).toBe('sign_out');
  });
});

describe('a renewed session the device could not save', () => {
  const work = (app: App) => app.flow.authed('GET', '/v1/me/assignments').catch(() => undefined);

  it('and nothing left behind: the sign-in page says so, in both languages', async () => {
    const app = await signedIn();
    api.latest.accessExpired = true;
    phone.refuseNext = 2;
    await work(app);
    expect(app.flow.getState().step.kind).toBe('start');
    expect(read(app)).toEqual([
      'Your session couldn’t be saved on this device, so you are signed out here. Sign in again.',
    ]);
    expect(read(app, 'ar')).toEqual([CATALOGS.ar['signIn.sessionNotSaved']]);
  });

  it('and could not be removed: named as that until it is, then the customer is asked to sign in', async () => {
    const app = await signedIn();
    api.latest.accessExpired = true;
    phone.refuses = true;
    await work(app);
    expectCleanup(app, 'refresh');
    expect(read(app).join(' ')).not.toMatch(/sign(ed)?[- ]out/i);
    const renewed = api.count(REFRESH);
    await cleanUp(app, 'refresh');
    expect(api.count(REFRESH)).toBe(renewed);
    expect(app.flow.getState().notice).toBe('sessionNotSaved');
  });

  it('at the start of the app is named as well: this process saw it happen', async () => {
    await signedIn();
    api.latest.accessExpired = true;
    phone.kill();
    phone.refuses = true;
    expectCleanup(await launch(), 'refresh');
  });

  it('two calls waiting for one refresh: the later answer changes nothing', async () => {
    const app = await signedIn();
    api.latest.accessExpired = true;
    const late = api.hold(ASSIGNMENTS, 'after');
    const waiting = work(app);
    await late.reached;
    phone.refuses = true;
    await work(app);
    const shown = app.flow.getState();
    late.release();
    await waiting;
    expect(app.flow.getState()).toBe(shown);
    expectCleanup(app, 'refresh');
  });
});

describe('a session that ended for another reason, and could not be removed', () => {
  it.each([
    ['refused by the server', (): void => void (api.latest.atRefreshLimit = true), 'signInAgain'],
    ['its renewal lost on the way', (): void => void api.loseResponse(REFRESH), 'signedOutUnconfirmed'],
  ] as const)('%s: no failure to save is claimed', async (_name, stage, notice) => {
    const app = await signedIn();
    api.latest.accessExpired = true;
    stage();
    phone.refuses = true;
    await app.flow.authed('GET', '/v1/me/assignments').catch(() => undefined);
    expectCleanup(app, 'other');
    expect(read(app).join(' ')).not.toMatch(/save|sign(ed)?[- ]out/i);
    await cleanUp(app, 'other');
    expect(app.flow.getState().notice).toBe(notice);
  });
});

describe('the customer’s own sign-out', () => {
  it.each([
    ['confirmed by the server', true, null],
    ['with the server out of reach', false, 'signedOutUnconfirmed'],
  ] as const)('%s, refused by the device: sign-out, and nothing else', async (_name, online, notice) => {
    const app = await signedIn();
    api.online = online;
    phone.refuses = true;
    await app.flow.signOut();
    expectCleanup(app, 'signOut');
    expect(read(app)[2]).toBe('Try again');
    await cleanUp(app, 'signOut');
    expect(app.flow.getState().notice).toBe(notice);
    expect(api.count(DELETE)).toBe(1);
  });

  it('during a refresh whose tokens the device refuses is still the customer’s sign-out', async () => {
    const app = await signedIn();
    api.latest.accessExpired = true;
    const held = api.hold(REFRESH, 'after');
    const working = app.flow.authed('GET', '/v1/me/assignments').catch(() => undefined);
    await held.reached;
    phone.refuses = true;
    const leaving = app.flow.signOut();
    held.release();
    await Promise.all([working, leaving]);
    expectCleanup(app, 'signOut');
  });
});

describe('found at the start of the app', () => {
  it.each([
    [
      'a refused refresh',
      () => void (api.latest.atRefreshLimit = true),
      (app: App) => app.refresher.refresh(),
    ],
    ['a sign-out', () => undefined, (app: App) => app.flow.signOut()],
  ])('%s of an earlier process: its cause is not known, and none is named', async (_name, stage, end) => {
    const app = await signedIn();
    stage();
    // The marker reaches the disk, and the delete of the tokens does not.
    const remove = phone.deleteItemAsync;
    phone.deleteItemAsync = async (key) => {
      if (key === SESSION_KEY) throw new Error('synthetic: could not delete');
      return remove(key);
    };
    await end(app);
    const again = await relaunch();
    expectCleanup(again, 'other');
    expect(read(again).join(' ')).not.toMatch(/save|sign(ed)?[- ]out/i);
    phone.deleteItemAsync = remove;
    await cleanUp(again, 'other');
    expect(again.flow.getState().notice).toBeNull();
  });
});

it('every cause has its own words in both languages, and only the sign-out says "Try again"', () => {
  for (const say of Object.values(CATALOGS)) {
    const texts = Object.values(CLEANUP_TEXT);
    expect(new Set(texts.map(({ title }) => say[title])).size).toBe(4);
    expect(new Set(texts.map(({ message }) => say[message])).size).toBe(4);
    expect(texts.filter(({ action }) => say[action] === say['signIn.retry'])).toEqual([CLEANUP_TEXT.signOut]);
  }
});
