import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUSTOMER_1, CUSTOMER_2 } from '../../api/test/support/checkout-harness.js';
import { createSetting, LANGUAGE_KEY, SETTING_DEADLINE_MS } from '../src/device-settings';
import { createLanguage } from '../src/language';
import { AndroidStorage, ControlledStorage } from './support/controls';
import { createDeviceHarness } from './support/device-harness';

/**
 * Owner decision 70, D11: the language the server keeps for a customer's messages, as the app's own language
 * store, registration and the real registration service on PostgreSQL leave it. The shown language may be a
 * guess; what the server has is only replaced by a choice, or by the phone's own language where certainly no
 * choice is kept. Synthetic customers only.
 */
const { t, db, reset, phone, app, signIn } = createDeviceHarness();
type Lang = 'en' | 'ar';

beforeEach(reset);
afterEach(() => void vi.useRealTimers());
afterAll(async () => {
  await t.pool.end();
});

const messagesOf = async (customer: string) =>
  (
    await db
      .selectFrom('customer_messaging_profiles')
      .select(['language', 'time_zone'])
      .where('customer_id', '=', customer)
      .executeTakeFirst()
  )?.language;

/** One phone over all its app starts: its installation and its settings outlive the app. */
function device(own: Lang | null = 'en') {
  const installed = phone();
  const storage = new ControlledStorage();
  return {
    storage,
    /** The app is opened: new modules over the same phone. */
    open: () => createLanguage(createSetting(storage, LANGUAGE_KEY), () => own),
    /** What the signed-in customer's app sends, and what the profile says after it. */
    async report(customer: string, language: ReturnType<typeof createLanguage>) {
      const who = await signIn(customer);
      const { registration } = app(who, installed, { language: language.toReport });
      expect(await registration.report('start')).toBe('sent');
      registration.close();
      return messagesOf(customer);
    },
  };
}

/** A phone on which Arabic was chosen, and whose customer gets messages in Arabic. */
async function inArabic(own: Lang | null = 'en') {
  const on = device(own);
  const language = on.open();
  await language.load();
  language.select('ar');
  expect(await on.report(CUSTOMER_1, language)).toBe('ar');
  expect(on.storage.entries.get(LANGUAGE_KEY)).toBe('ar');
  return on;
}

describe('a customer whose messages are in Arabic', () => {
  it('keeps them in Arabic over restarts on an English phone, without English in between', async () => {
    const on = await inArabic('en');
    for (let start = 0; start < 3; start += 1) {
      const language = on.open();
      await language.load();
      expect(await on.report(CUSTOMER_1, language)).toBe('ar');
    }
  });

  it('keeps them when the stored choice cannot be read, while English is shown', async () => {
    const on = await inArabic('en');
    on.storage.failures.readLanguage = 1;
    const language = on.open();
    await language.load();
    expect(language.getState()).toEqual({ locale: 'en', ready: true, known: undefined });
    expect(await on.report(CUSTOMER_1, language)).toBe('ar');
    expect(on.storage.entries.get(LANGUAGE_KEY)).toBe('ar');
  });

  it('keeps them when the stored choice is damaged, and when the phone speaks neither language', async () => {
    const on = await inArabic(null);
    on.storage.entries.set(LANGUAGE_KEY, 'damaged');
    const damaged = on.open();
    await damaged.load();
    expect(await on.report(CUSTOMER_1, damaged)).toBe('ar');
    on.storage.entries.delete(LANGUAGE_KEY);
    const neither = on.open();
    await neither.load();
    expect(neither.getState()).toMatchObject({ locale: 'en', known: undefined });
    expect(await on.report(CUSTOMER_1, neither)).toBe('ar');
  });

  it('keeps them while storage is silent, and after its late answer', async () => {
    const on = await inArabic('en');
    const held = on.storage.hold('readLanguage');
    const language = on.open();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const loading = language.load();
    await vi.advanceTimersByTimeAsync(SETTING_DEADLINE_MS);
    await loading;
    vi.useRealTimers();
    expect(language.getState()).toEqual({ locale: 'en', ready: true, known: undefined });
    expect(await on.report(CUSTOMER_1, language)).toBe('ar');
    held.release();
    await vi.waitFor(() => expect(language.getState().known).toBe('ar'));
    expect(await on.report(CUSTOMER_1, language)).toBe('ar');
  });

  it('gets them in English once English is chosen, also right after storage failed', async () => {
    const on = await inArabic('ar');
    on.storage.failures.readLanguage = 1;
    const language = on.open();
    await language.load();
    expect(await on.report(CUSTOMER_1, language)).toBe('ar');
    language.select('en');
    expect(await on.report(CUSTOMER_1, language)).toBe('en');
    const again = on.open();
    await again.load();
    expect(await on.report(CUSTOMER_1, again)).toBe('en');
  });
});

describe('two customers on one phone', () => {
  it('the second gets the phone’s language; the first one’s messages stay as they were', async () => {
    const on = await inArabic('en');
    const language = on.open();
    await language.load();
    expect(await on.report(CUSTOMER_2, language)).toBe('ar');
    language.select('en');
    expect(await on.report(CUSTOMER_2, language)).toBe('en');
    expect(await messagesOf(CUSTOMER_1)).toBe('ar');
  });

  it('a guess touches neither', async () => {
    const on = await inArabic('en');
    const chosen = on.open();
    await chosen.load();
    chosen.select('en');
    await on.report(CUSTOMER_2, chosen);
    on.storage.failures.readLanguage = 2;
    for (const customer of [CUSTOMER_1, CUSTOMER_2]) {
      const guess = on.open();
      await guess.load();
      await on.report(customer, guess);
    }
    expect([await messagesOf(CUSTOMER_1), await messagesOf(CUSTOMER_2)]).toEqual(['ar', 'en']);
  });
});

describe('a new phone', () => {
  it.each<[Lang]>([['ar'], ['en']])(
    'set to %s reports it, since certainly nothing was chosen',
    async (own) => {
      const on = device(own);
      const language = on.open();
      await language.load();
      expect(await on.report(CUSTOMER_1, language)).toBe(own);
    },
  );
});

/**
 * Decision 71, C3-R01. The phone speaks English, Arabic is chosen, and the phone refuses to keep the choice. Before
 * the correction the server was told Arabic, and English again after the restart.
 */
describe.each<[string, Lang | null]>([
  ['nothing kept before', null],
  ['English kept before', 'en'],
])('a choice whose write failed, then a restart (%s)', (_, before) => {
  const chooseArabic = async (refusals: number) => {
    const on = device('en');
    if (before) on.storage.entries.set(LANGUAGE_KEY, before);
    on.storage.failures.keepLanguage = refusals;
    const language = on.open();
    await language.load();
    language.select('ar');
    await new Promise((resolve) => setImmediate(resolve));
    expect(on.storage.log).toEqual(['keepLanguage failed']);
    expect(language.getState().locale).toBe('ar');
    return { on, language };
  };

  it('is kept by the report’s own attempt, and stays Arabic on the phone and the server', async () => {
    const { on, language } = await chooseArabic(1);
    expect(await on.report(CUSTOMER_1, language)).toBe('ar');
    for (let start = 0; start < 2; start += 1) {
      const again = on.open();
      await again.load();
      expect(again.getState().locale).toBe('ar');
      expect(await on.report(CUSTOMER_1, again)).toBe('ar');
    }
  });

  it('is not told to the server while the phone refuses it, so no restart contradicts it', async () => {
    const { on, language } = await chooseArabic(99);
    expect(await on.report(CUSTOMER_1, language)).toBeNull();
    const again = on.open();
    await again.load();
    expect(again.getState().locale).toBe('en');
    expect(await on.report(CUSTOMER_1, again)).toBe('en');
  });
});

it('is not told a choice that Android accepted but never wrote; told once the disk took it', async () => {
  const installed = phone();
  let storage = new AndroidStorage();
  const open = async () => {
    const language = createLanguage(createSetting(storage, LANGUAGE_KEY), () => 'en');
    await language.load();
    return language;
  };
  const report = async (language: ReturnType<typeof createLanguage>) => {
    const { registration } = app(await signIn(CUSTOMER_1), installed, { language: language.toReport });
    expect(await registration.report('start')).toBe('sent');
    registration.close();
    return messagesOf(CUSTOMER_1);
  };
  storage.refuses = true;
  const language = await open();
  language.select('ar');
  expect(await report(language)).toBeNull();
  storage.refuses = false;
  expect(await report(language)).toBe('ar');
  storage = storage.restarted();
  const again = await open();
  expect(again.getState().locale).toBe('ar');
  expect(await report(again)).toBe('ar');
});
