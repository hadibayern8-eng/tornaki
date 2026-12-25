import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { direction, t, type Locale } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import HEADER_LOGO from '../assets/brand/header-primary.png';
import type { StoredSession } from './credential-format';
import { SignedInHome } from './SignedInHome';
import type { SignInFlow } from './sign-in-flow';
import { startAligned } from './text-direction';

interface SignedInFrameProps {
  locale: Locale;
  session: StoredSession;
  call: SignInFlow['authed'];
  busy: boolean;
  onSwitchLanguage: () => void;
  onSignOut: () => void;
}

/**
 * The panel around the signed-in area, moved here unchanged from the sign-in screen: owner decision
 * 64 redesigns sign-in only, and the application frame waits for its own decision (MDA-002).
 */
export function SignedInFrame({
  locale,
  session,
  call,
  busy,
  onSwitchLanguage,
  onSignOut,
}: SignedInFrameProps) {
  const align = startAligned(locale);
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={[styles.column, { direction: direction(locale) }]}>
        <View style={styles.header}>
          {/* Logo A, compact primary on the light screen (owner decision 34). Never mirrored:
              the Arabic layout moves it to the right, the artwork stays as drawn. */}
          <Image
            source={HEADER_LOGO}
            accessible
            accessibilityRole="image"
            accessibilityLabel={t(locale, 'brand.name')}
            resizeMode="contain"
            style={styles.logo}
          />
          <Pressable accessibilityRole="button" onPress={onSwitchLanguage} style={styles.hit}>
            <Text style={styles.link}>{t(locale, 'signIn.language')}</Text>
          </Pressable>
        </View>
        <View style={styles.panel}>
          <Text accessibilityRole="header" style={[styles.title, align]}>
            {t(locale, 'signIn.done.title')}
          </Text>
          <Text accessibilityRole="text" style={[styles.success, align]}>
            {t(locale, 'signIn.done.as', { name: session.displayName ?? t(locale, 'signIn.done.unnamed') })}
          </Text>
          {/* One area per signed-in session (staff or customer); a token refresh keeps it. */}
          <SignedInHome key={session.sessionId} locale={locale} call={call} />
          <Pressable accessibilityRole="button" disabled={busy} onPress={onSignOut} style={styles.secondary}>
            <Text style={styles.secondaryText}>{t(locale, 'signIn.signOut')}</Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, backgroundColor: roles['surface.public'], padding: 16, paddingTop: 48 },
  column: { width: '100%', maxWidth: 480, alignSelf: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  // The artwork's own 564 × 122 ratio at 32 dp tall; the row's 16 dp margin and the language
  // link's gap keep more than one rendered apricot dot (about 5 dp) clear around it.
  logo: { height: 32, width: (32 * 564) / 122, marginEnd: 16 },
  hit: { minHeight: 44, justifyContent: 'center' },
  link: { color: roles['action.primary.background'], textDecorationLine: 'underline', fontSize: 16 },
  panel: {
    backgroundColor: roles['surface.card'],
    borderColor: roles['border.decorative'],
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    gap: 12,
  },
  title: { fontSize: 22, fontWeight: '700', color: roles['text.primary'] },
  success: {
    borderRadius: 8,
    padding: 12,
    fontSize: 15,
    color: roles['status.success.text'],
    backgroundColor: roles['status.success.background'],
  },
  secondary: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: roles['action.secondary.border'],
    backgroundColor: roles['surface.card'],
  },
  secondaryText: { color: roles['action.secondary.border'], fontSize: 16 },
});
