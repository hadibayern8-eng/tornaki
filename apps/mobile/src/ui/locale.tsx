import { createContext, useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { direction, type Locale } from '@tornaki/i18n';

const LocaleContext = createContext<Locale>('en');

/** The language the shared components draw in: type sizes, line heights and mirrored icons. */
export const useLocale = () => useContext(LocaleContext);

/** Sets the language and the reading direction for everything inside, without an app restart. */
export function LocaleArea({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <LocaleContext.Provider value={locale}>
      <View style={[styles.fill, { direction: direction(locale) }]}>{children}</View>
    </LocaleContext.Provider>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
