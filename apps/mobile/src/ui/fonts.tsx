import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { loadAsync } from 'expo-font';
import type { Locale } from '@tornaki/i18n';
import LIBRE_BASKERVILLE from '../../assets/fonts/LibreBaskerville-Bold.ttf';
import NOTO_NASKH_ARABIC from '../../assets/fonts/NotoNaskhArabic-Bold.ttf';

/**
 * The two editorial faces (owner decisions 20 and 64), bundled with the app: nothing is fetched from
 * a font service. Source, licence and checksums: docs/decisions/0012, Mobile font binaries.
 */
const FAMILY = { en: 'LibreBaskerville-Bold', ar: 'NotoNaskhArabic-Bold' } as const;
const FILES = { [FAMILY.en]: LIBRE_BASKERVILLE, [FAMILY.ar]: NOTO_NASKH_ARABIC };

/** After this long the system's bold face is used instead, so a heading is never missing. */
export const FONT_DEADLINE_MS = 1500;

/**
 * `loading`: editorial headings keep their place but are not drawn yet. The first outcome is final
 * for this run of the app, so a heading that has been drawn never changes its face.
 */
export type FontState = 'loading' | 'ready' | 'fallback';

const FontContext = createContext<FontState>('fallback');

export function FontProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FontState>('loading');
  useEffect(() => {
    const settle = (outcome: FontState) => setState((now) => (now === 'loading' ? outcome : now));
    const deadline = setTimeout(() => settle('fallback'), FONT_DEADLINE_MS);
    loadAsync(FILES)
      .then(
        () => settle('ready'),
        () => settle('fallback'),
      )
      .finally(() => clearTimeout(deadline));
    return () => clearTimeout(deadline);
  }, []);
  return <FontContext.Provider value={state}>{children}</FontContext.Provider>;
}

/** The editorial family for a language, or null where the system face stands in. */
export function useEditorialFont(locale: Locale): { family: string | null; pending: boolean } {
  const state = useContext(FontContext);
  return { family: state === 'ready' ? FAMILY[locale] : null, pending: state === 'loading' };
}
