import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSetting, LANGUAGE_KEY, SETTING_DEADLINE_MS, WELCOME_KEY } from '../src/device-settings';
import { createLanguage, deviceLanguage, supportedLanguage } from '../src/language';
import { createWelcome, hasMetSession } from '../src/welcome';
import type { SignInState } from '../src/sign-in-flow';
import { ControlledStorage, flush } from './support/controls';

/**
 * What the phone remembers apart from a session (owner decision 70, D3 to D5 and D11): the language in its
 * order of preference, what of it may be reported, and the welcome page. Storage answers when the test says so.
 */
type Lang = 'en' | 'ar' | null;
const onPhone = (storage: ControlledStorage, device: Lang = 'en') =>
  createLanguage(createSetting(storage, LANGUAGE_KEY), () => device);
const welcomeOn = (storage: ControlledStorage) => createWelcome(createSetting(storage, WELCOME_KEY));
const kept = (value: string) => {
  const storage = new ControlledStorage();
  storage.entries.set(LANGUAGE_KEY, value);
  return storage;
};

describe('the language of the phone itself', () => {
  it.each([
    ['ar', 'ar'],
    ['ar-LB', 'ar'],
    ['ar-AE-u-nu-arab', 'ar'],
    ['AR_EG', 'ar'],
    ['en-GB', 'en'],
    ['en', 'en'],
    ['fr-LB', null],
    ['arz', null],
    ['arabic', null],
    ['', null],
    [undefined, null],
    [7, null],
  ])('%s is %s', (tag, language) => {
    expect(supportedLanguage(tag)).toBe(language);
  });

  afterEach(() => void vi.restoreAllMocks());

  it.each([
    ['ar-LB', 'ar'],
    ['fr-FR', null],
  ])('is read from the first language the phone names (%s)', (locale, language) => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ locale } as never);
    expect(deviceLanguage()).toBe(language);
  });

  it('counts as unknown where the engine cannot say', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(() => {
      throw new RangeError('no locale data');
    });
    expect(deviceLanguage()).toBeNull();
  });
});

describe('the language at the start: the choice, then the phone, then English', () => {
  it.each<[string, string | null, Lang, 'en' | 'ar', 'en' | 'ar' | undefined]>([
    ['a new phone in English', null, 'en', 'en', 'en'],
    ['a new phone in Arabic', null, 'ar', 'ar', 'ar'],
    ['a new phone in another language', null, null, 'en', undefined],
    ['Arabic chosen on an English phone', 'ar', 'en', 'ar', 'ar'],
    ['English chosen on an Arabic phone', 'en', 'ar', 'en', 'en'],
    ['English chosen on a phone in another language', 'en', null, 'en', 'en'],
    ['a kept value that is no language', 'fr', 'ar', 'ar', undefined],
    ['an empty kept value', '', 'en', 'en', undefined],
  ])('%s', async (_, value, device, locale, known) => {
    const language = onPhone(value === null ? new ControlledStorage() : kept(value), device);
    expect(language.getState().ready).toBe(false);
    await language.load();
    expect(language.getState()).toEqual({ locale, ready: true, known });
  });

  it('is the chosen one after a restart, whatever the phone is set to by then', async () => {
    const storage = new ControlledStorage();
    const first = onPhone(storage, 'en');
    await first.load();
    first.select('ar');
    await flush();
    for (const device of ['en', 'ar', null] as const) {
      const again = onPhone(storage, device);
      await again.load();
      expect(again.getState()).toEqual({ locale: 'ar', ready: true, known: 'ar' });
    }
  });

  it('follows the phone as long as nobody chose: nothing is kept by itself', async () => {
    const storage = new ControlledStorage();
    await onPhone(storage, 'en').load();
    const later = onPhone(storage, 'ar');
    await later.load();
    expect(later.getState().locale).toBe('ar');
    expect(storage.log).toEqual([]);
  });
});

describe('storage that fails or is slow', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => void vi.useRealTimers());
  const passes = () => vi.advanceTimersByTimeAsync(SETTING_DEADLINE_MS);

  it('a failed read shows the language of the phone and reports none; nothing is written over the choice', async () => {
    const storage = kept('ar');
    storage.failures.readLanguage = 1;
    const language = onPhone(storage, 'en');
    await language.load();
    expect(language.getState()).toEqual({ locale: 'en', ready: true, known: undefined });
    expect(storage.log).toEqual([]);
    expect(storage.entries.get(LANGUAGE_KEY)).toBe('ar');
    // Read again, as after Try again.
    await language.load();
    expect(language.getState()).toEqual({ locale: 'ar', ready: true, known: 'ar' });
  });

  it('shows nothing until storage answers, and never the wrong language first', async () => {
    const storage = kept('ar');
    const held = storage.hold('readLanguage');
    const language = onPhone(storage, 'en');
    const seen: string[] = [];
    language.subscribe(() => seen.push(language.getState().locale));
    void language.load();
    await vi.advanceTimersByTimeAsync(SETTING_DEADLINE_MS - 1);
    expect(language.getState().ready).toBe(false);
    held.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual(['ar']);
  });

  it('goes on without an answer, reports nothing meanwhile, and still takes the choice that comes late', async () => {
    const storage = kept('ar');
    const held = storage.hold('readLanguage');
    const language = onPhone(storage, 'en');
    void language.load();
    await passes();
    expect(language.getState()).toEqual({ locale: 'en', ready: true, known: undefined });
    held.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(language.getState()).toEqual({ locale: 'ar', ready: true, known: 'ar' });
  });

  it('a late answer that nothing is kept makes the language of the phone certain', async () => {
    const storage = new ControlledStorage();
    const held = storage.hold('readLanguage');
    const language = onPhone(storage, 'en');
    void language.load();
    await passes();
    expect(language.getState().known).toBeUndefined();
    held.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(language.getState()).toEqual({ locale: 'en', ready: true, known: 'en' });
  });

  it('a late answer never undoes a choice made meanwhile', async () => {
    const storage = kept('ar');
    const held = storage.hold('readLanguage');
    const language = onPhone(storage, 'ar');
    void language.load();
    await passes();
    language.select('en');
    held.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(language.getState()).toEqual({ locale: 'en', ready: true, known: 'en' });
    expect(storage.entries.get(LANGUAGE_KEY)).toBe('en');
  });

  it('a late failure changes nothing', async () => {
    const storage = kept('ar');
    storage.failures.readLanguage = 1;
    const held = storage.hold('readLanguage');
    const language = onPhone(storage, 'en');
    void language.load();
    await passes();
    const shown = language.getState();
    held.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(language.getState()).toBe(shown);
  });

  it('a choice the phone cannot keep still counts and is reported while the app runs', async () => {
    const storage = new ControlledStorage();
    storage.failures.keepLanguage = 1;
    const language = onPhone(storage, 'en');
    await language.load();
    language.select('ar');
    await vi.advanceTimersByTimeAsync(0);
    expect(language.getState()).toEqual({ locale: 'ar', ready: true, known: 'ar' });
    expect(storage.entries.has(LANGUAGE_KEY)).toBe(false);
    // The next choice is written again.
    language.select('en');
    await vi.advanceTimersByTimeAsync(0);
    expect(storage.entries.get(LANGUAGE_KEY)).toBe('en');
  });

  it('keeps the last of several quick choices, although the first write is the slowest', async () => {
    const storage = new ControlledStorage();
    const slow = storage.hold('keepLanguage');
    const language = onPhone(storage, 'en');
    await language.load();
    for (const locale of ['ar', 'en', 'ar', 'en'] as const) language.select(locale);
    slow.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(storage.log).toEqual(['keepLanguage ar', 'keepLanguage en']);
    expect(language.getState().locale).toBe('en');
  });
});

describe('the welcome page', () => {
  it('is due once on a phone, and not after a restart', async () => {
    const storage = new ControlledStorage();
    const welcome = welcomeOn(storage);
    expect(welcome.getState()).toBe('loading');
    await welcome.load();
    expect(welcome.getState()).toBe('due');
    welcome.pass();
    expect(welcome.getState()).toBe('passed');
    await flush();
    const again = welcomeOn(storage);
    await again.load();
    expect(again.getState()).toBe('passed');
    again.pass();
    await flush();
    expect(storage.log).toEqual(['keepWelcome passed']); // written once
  });

  it('is left out when storage fails: sign-in is never kept from anybody', async () => {
    const storage = new ControlledStorage();
    storage.failures.readWelcome = 1;
    const welcome = welcomeOn(storage);
    await welcome.load();
    expect(welcome.getState()).toBe('passed');
  });

  it('is left out when storage does not answer in time, and does not appear later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const storage = new ControlledStorage();
    const held = storage.hold('readWelcome');
    const welcome = welcomeOn(storage);
    void welcome.load();
    await vi.advanceTimersByTimeAsync(SETTING_DEADLINE_MS);
    expect(welcome.getState()).toBe('passed');
    held.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(welcome.getState()).toBe('passed');
    vi.useRealTimers();
  });

  it('is passed by a session met before the mark was read, and the mark is then written', async () => {
    const storage = new ControlledStorage();
    const held = storage.hold('readWelcome');
    const welcome = welcomeOn(storage);
    const loading = welcome.load();
    welcome.pass();
    held.release();
    await loading;
    await flush();
    expect(welcome.getState()).toBe('passed');
    expect(storage.entries.get(WELCOME_KEY)).toBe('passed');
  });

  it.each<[Partial<SignInState>, boolean]>([
    [{ step: { kind: 'loading' }, notice: null }, false],
    [{ step: { kind: 'start' }, notice: null }, false],
    [{ step: { kind: 'storageUnreadable' }, notice: null }, false],
    [{ step: { kind: 'start' }, notice: 'signInAgain' }, true],
    [{ step: { kind: 'signingOut' }, notice: null }, true],
    [{ step: { kind: 'signOutFailed', notice: null }, notice: null }, true],
    [{ step: { kind: 'done', session: {} as never }, notice: null }, true],
  ])('is not for a phone that has met a session: %j', (state, met) => {
    expect(hasMetSession(state as SignInState)).toBe(met);
  });
});
