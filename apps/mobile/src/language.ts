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
   * What may be reported as this customer's language, which the server keeps for messages. Only a choice the
   * phone has kept, or its own language where storage holds no choice. Undefined while the shown language is a
   * guess (storage gave no answer, or English as the last resort), and while a choice is not kept: a report of
   * it would be contradicted by the next start, which cannot know of it (owner decision 71, C3-R01).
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
  /** Chosen in this run of the app, and not known to be kept. */
  let unkept: Locale | null = null;

  function confirm(locale: Locale, kept: boolean) {
    if (!kept || unkept !== locale) return;
    unkept = null;
    store.set({ ...store.get(), known: locale });
  }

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

    /** Somebody chose: shown at once, kept if the phone lets it, and reported once it is kept. */
    select(locale: Locale) {
      settled = true;
      unkept = locale;
      store.set({ locale, ready: true, known: undefined });
      void setting.save(locale).then((kept) => confirm(locale, kept));
    },

    /**
     * `known` for a report about to be sent, if a restart will find the same. A choice the phone refused is
     * offered to it once more before.
     */
    async toReport(): Promise<Locale | undefined> {
      const waiting = unkept;
      const kept = await inTime(setting.keep(), SETTING_DEADLINE_MS, false);
      if (waiting) confirm(waiting, kept);
      return kept ? store.get().known : undefined;
    },
  };
}
