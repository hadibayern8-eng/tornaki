import { isLocale, LOCALES, type Locale } from '@tornaki/i18n';
import { SETTING_DEADLINE_MS, type Reading, type Setting } from './device-settings';
import { inTime } from './request-deadline';
import { createStore } from './store';

/**
 * The app's language (owner decision 70, D3, D4 and D11), free of React Native. It belongs to the phone, not to
 * a session or an account: the language chosen here before, else the phone's own, else English.
 */
export interface LanguageState {
  locale: Locale;
  /** False until the first page may be drawn: until then `locale` means nothing. */
  ready: boolean;
  /**
   * What may be reported as this customer's language, which the server keeps for messages. Only a choice, or
   * the phone's own language where certainly no choice is kept. Undefined while the shown language is a
   * guess (storage gave no answer, or English as the last resort): a guess never replaces what the server has.
   */
  known: Locale | undefined;
}

/** The supported language of a locale name such as `ar-LB`, or null. */
export function supportedLanguage(tag: unknown): Locale | null {
  if (typeof tag !== 'string') return null;
  const language = /^([a-z]{2,3})(?:[-_]|$)/i.exec(tag.trim())?.[1]?.toLowerCase();
  return LOCALES.find((locale) => locale === language) ?? null;
}

/** The phone's first language, if the app speaks it. The engine names only the first. */
export function deviceLanguage(): Locale | null {
  try {
    return supportedLanguage(new Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return null;
  }
}

export type Language = ReturnType<typeof createLanguage>;

export function createLanguage(setting: Setting, onDevice: () => Locale | null = deviceLanguage) {
  const store = createStore<LanguageState>({ locale: 'en', ready: false, known: undefined });
  /** A choice was made, or storage has answered. Nothing read later counts. */
  let settled = false;

  function apply(reading: Reading) {
    if (settled) return;
    const chosen = reading.kind === 'stored' && isLocale(reading.value) ? reading.value : null;
    settled = chosen !== null || reading.kind === 'absent';
    const own = onDevice();
    store.set({
      locale: chosen ?? own ?? 'en',
      ready: true,
      // A kept value that cannot be read says that somebody chose, but not what.
      known: chosen ?? (reading.kind === 'absent' ? (own ?? undefined) : undefined),
    });
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,

    /**
     * Reads the kept choice. A phone that does not answer in time gets the page in its own language; a choice
     * that arrives after that still counts, unless somebody has chosen meanwhile. Can be repeated.
     */
    async load() {
      if (settled) return;
      const read = setting.read();
      const reading = await inTime(read, SETTING_DEADLINE_MS, null);
      if (reading) return apply(reading);
      if (!store.get().ready) apply({ kind: 'failed' });
      void read.then((late) => late.kind !== 'failed' && apply(late));
    },

    /** Somebody chose: shown at once, and kept if the phone lets it. */
    select(locale: Locale) {
      settled = true;
      store.set({ locale, ready: true, known: locale });
      setting.save(locale);
    },
  };
}
