import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LOCALE_NAMES, LOCALES, t, type Locale } from '@tornaki/i18n';
import { SignInFrame } from './sign-in/SignInFrame';
import { Button, ListRow } from './ui';
import { space } from './ui/theme';

interface LanguageScreenProps {
  /** Chosen when the page opens. */
  suggested: Locale;
  onSave: (locale: Locale) => void;
  onBack: () => void;
}

/**
 * CUS-01-003: the language of the app. The page itself is drawn in the language marked, so whoever looks for
 * theirs can read the button. Nothing outside it changes before Save. It knows nothing of who opened it: the pages
 * before sign-in suggest the other language, Profile the one in use (owner decision 73).
 */
export function LanguageScreen({ suggested, onSave, onBack }: LanguageScreenProps) {
  const [marked, setMarked] = useState(suggested);
  // The suggested one first, as drawn; the order stays while the page is open.
  const [offered] = useState(() => [suggested, ...LOCALES.filter((locale) => locale !== suggested)]);
  return (
    <SignInFrame
      locale={marked}
      title={t(marked, 'language.title')}
      lead={t(marked, 'language.body')}
      back={{ onPress: onBack, disabled: false }}
      actions={<Button round label={t(marked, 'language.save')} onPress={() => onSave(marked)} />}
    >
      <View style={styles.rows}>
        {offered.map((locale) => (
          <ListRow
            key={locale}
            title={LOCALE_NAMES[locale]}
            selected={locale === marked}
            onPress={() => setMarked(locale)}
          />
        ))}
      </View>
    </SignInFrame>
  );
}

const styles = StyleSheet.create({ rows: { gap: space[2] } });
