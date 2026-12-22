import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CATALOGS, direction, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
// The approved in-app header artwork, byte for byte (docs/brand/README.md#mobile-runtime-files).
import HEADER_LOGO from '../assets/brand/header-primary.png';
import { SignedInHome } from './SignedInHome';
import { describeError } from './error-info';
import { createSessionRefresher } from './refresh';
import { secureStorage } from './session';
import { createSignInFlow, type Method } from './sign-in-flow';
import { LTR_FIELD, startAligned } from './text-direction';
import { createTransport } from './transport';

/**
 * Customer and cashier sign-in: Google, Apple, Facebook or a mobile number verified by a
 * WhatsApp code (business flow, Customer signup and checkout, step 1). English and Arabic
 * with a right-to-left layout. The server decides every outcome; this screen only shows it.
 *
 * The language is this screen's own presentation state. Authentication state lives in the
 * sign-in flow (sign-in-flow.ts), so switching language never restarts it.
 */
const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://127.0.0.1:3000';
const SOCIAL = ['google', 'apple', 'facebook'] as const satisfies readonly Method[];

const { http, call } = createTransport(API_BASE);

/**
 * The app's one owner of the stored tokens (refresh.ts): every screen shares its single flight,
 * and secure storage is read, written and deleted only through it.
 */
const refresher = createSessionRefresher({ http, storage: secureStorage });

export function SignInScreen() {
  const [locale, setLocale] = useState<Locale>('en');
  const [flow] = useState(() => createSignInFlow({ call, refresher }));
  const { config, configLoading, configError, step, phone, code, error, notice, busy } = useSyncExternalStore(
    flow.subscribe,
    flow.getState,
  );
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);
  const align = startAligned(locale);

  useEffect(() => {
    void flow.start();
  }, [flow]);

  const fake = config?.authMode === 'fake';
  const [labelBefore = '', labelAfter = ''] = CATALOGS[locale]['signIn.code.label'].split('{phone}');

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
            accessibilityLabel={text('brand.name')}
            resizeMode="contain"
            style={styles.logo}
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => setLocale(locale === 'en' ? 'ar' : 'en')}
            style={styles.hit}
          >
            <Text style={styles.link}>{text('signIn.language')}</Text>
          </Pressable>
        </View>

        <View style={styles.panel}>
          <Text accessibilityRole="header" style={[styles.title, align]}>
            {step.kind === 'done'
              ? text('signIn.done.title')
              : step.kind === 'signingOut' || step.kind === 'signOutFailed'
                ? text('signIn.signOut')
                : text('signIn.title')}
          </Text>
          {notice && (
            <Text accessibilityRole="alert" style={[styles.alert, styles.info, align]}>
              {text(notice === 'signInAgain' ? 'signIn.signInAgain' : 'signIn.signedOut.unconfirmed')}
            </Text>
          )}
          {error && (
            <Text accessibilityRole="alert" style={[styles.alert, styles.error, align]}>
              {describeError(locale, error)}
            </Text>
          )}
          {(step.kind === 'loading' || (step.kind === 'start' && !config && configLoading)) && (
            <ActivityIndicator color={roles['action.primary.background']} />
          )}

          {/* Signing out: the signed-in screens are already closed; the server is being asked. */}
          {step.kind === 'signingOut' && (
            <View accessibilityLiveRegion="polite">
              <ActivityIndicator color={roles['action.primary.background']} />
              <Text style={[styles.muted, styles.center]}>{text('signIn.loading')}</Text>
            </View>
          )}

          {/* Secure storage kept the tokens: nothing signed-in is offered until they are gone. */}
          {step.kind === 'signOutFailed' && (
            <>
              <Text accessibilityRole="alert" style={[styles.alert, styles.error, align]}>
                {text('signIn.signOut.failed')}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void flow.retrySignOut()}
                style={[styles.secondary, busy && styles.disabled]}
              >
                <Text style={styles.secondaryText}>{text('signIn.retry')}</Text>
              </Pressable>
            </>
          )}

          {/* Secure storage could not be read at start: nothing is restored or offered but a retry. */}
          {step.kind === 'storageUnreadable' && (
            <>
              <Text accessibilityRole="alert" style={[styles.alert, styles.error, align]}>
                {text('signIn.storage.unreadable')}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void flow.retryRestore()}
                style={[styles.secondary, busy && styles.disabled]}
              >
                <Text style={styles.secondaryText}>{text('signIn.retry')}</Text>
              </Pressable>
            </>
          )}

          {/* No sign-in configuration (the API was unreachable): say why and offer a retry. */}
          {step.kind === 'start' && !config && !configLoading && (
            <>
              <Text accessibilityRole="alert" style={[styles.alert, styles.error, align]}>
                {describeError(locale, configError ?? { code: 'network' })}
              </Text>
              <Pressable accessibilityRole="button" onPress={flow.retryConfig} style={styles.secondary}>
                <Text style={styles.secondaryText}>{text('signIn.retry')}</Text>
              </Pressable>
            </>
          )}

          {step.kind === 'start' && config?.authMode === 'disabled' && (
            <Text style={[styles.alert, styles.warning, align]}>{text('signIn.unavailable')}</Text>
          )}

          {step.kind === 'start' && config && config.authMode !== 'disabled' && (
            <>
              {SOCIAL.map((method) => (
                <Pressable
                  key={method}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy || !fake }}
                  disabled={busy || !fake}
                  onPress={() => void flow.choose(method)}
                  style={[styles.secondary, (busy || !fake) && styles.disabled]}
                >
                  <Text style={styles.secondaryText}>{text(`signIn.continue.${method}`)}</Text>
                </Pressable>
              ))}
              {!fake && <Text style={[styles.muted, align]}>{text('signIn.providerPending')}</Text>}
              <Text style={[styles.muted, styles.center]}>{text('signIn.or')}</Text>
              {config.apiPhoneSignIn ? (
                <>
                  <Text style={[styles.label, align]}>{text('signIn.phone.label')}</Text>
                  <TextInput
                    accessibilityLabel={text('signIn.phone.label')}
                    value={phone}
                    onChangeText={flow.setPhone}
                    keyboardType="phone-pad"
                    autoComplete="tel"
                    textContentType="telephoneNumber"
                    style={[styles.input, LTR_FIELD]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy || phone.trim().length === 0}
                    onPress={() => void flow.sendCode(locale)}
                    style={[styles.primary, (busy || phone.trim().length === 0) && styles.disabled]}
                  >
                    <Text style={styles.primaryText}>
                      {busy ? text('signIn.loading') : text('signIn.phone.submit')}
                    </Text>
                  </Pressable>
                </>
              ) : (
                <Text style={[styles.muted, align]}>{text('signIn.providerPending')}</Text>
              )}
            </>
          )}

          {step.kind === 'personas' && (
            <>
              <Text style={[styles.label, align]}>{text('signIn.local.title')}</Text>
              <Text style={[styles.alert, styles.info, align]}>{text('signIn.local.note')}</Text>
              {step.personas.map((persona) => (
                <Pressable
                  key={persona.id}
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void flow.signInAs(persona)}
                  style={styles.secondary}
                >
                  <Text style={styles.secondaryText}>{persona.displayName}</Text>
                </Pressable>
              ))}
              <Pressable accessibilityRole="button" disabled={busy} onPress={flow.back} style={styles.hit}>
                <Text style={[styles.link, align]}>{text('signIn.cancel')}</Text>
              </Pressable>
            </>
          )}

          {step.kind === 'code' && (
            <>
              <Text style={[styles.label, align]}>
                {labelBefore}
                <Text style={{ writingDirection: 'ltr' }}>{`⁦${step.challenge.maskedPhone}⁩`}</Text>
                {labelAfter}
              </Text>
              {step.challenge.delivery === 'uncertain' && (
                <Text style={[styles.alert, styles.info, align]}>{text('signIn.code.uncertain')}</Text>
              )}
              <TextInput
                accessibilityLabel={text('signIn.code.submit')}
                value={code}
                onChangeText={flow.setCode}
                keyboardType="number-pad"
                autoComplete="sms-otp"
                textContentType="oneTimeCode"
                maxLength={6}
                style={[styles.input, styles.code]}
              />
              <Pressable
                accessibilityRole="button"
                disabled={busy || code.length !== 6}
                onPress={() => void flow.verify()}
                style={[styles.primary, (busy || code.length !== 6) && styles.disabled]}
              >
                <Text style={styles.primaryText}>
                  {busy ? text('signIn.loading') : text('signIn.code.submit')}
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={busy} onPress={flow.back} style={styles.hit}>
                <Text style={[styles.link, align]}>{text('signIn.code.changeNumber')}</Text>
              </Pressable>
            </>
          )}

          {step.kind === 'done' && (
            <>
              <Text accessibilityRole="text" style={[styles.alert, styles.success, align]}>
                {text('signIn.done.as', { name: step.session.displayName ?? text('signIn.done.unnamed') })}
              </Text>
              {/* One area per signed-in session (staff or customer); a token refresh keeps it. */}
              <SignedInHome key={step.session.sessionId} locale={locale} call={flow.authed} />
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void flow.signOut()}
                style={styles.secondary}
              >
                <Text style={styles.secondaryText}>{text('signIn.signOut')}</Text>
              </Pressable>
            </>
          )}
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
  label: { fontSize: 16, fontWeight: '600', color: roles['text.primary'] },
  muted: { fontSize: 14, color: roles['text.muted'] },
  center: { textAlign: 'center' },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: roles['border.control'],
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 18,
    color: roles['text.primary'],
    backgroundColor: roles['surface.card'],
  },
  code: { letterSpacing: 12, textAlign: 'center', writingDirection: 'ltr', fontSize: 24 },
  primary: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: roles['action.primary.background'],
  },
  primaryText: { color: roles['action.primary.text'], fontSize: 16, fontWeight: '600' },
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
  disabled: { backgroundColor: roles['control.disabled'], borderColor: roles['control.disabled'] },
  alert: { borderRadius: 8, padding: 12, fontSize: 15 },
  error: { color: roles['status.error.text'], backgroundColor: roles['status.error.background'] },
  info: { color: roles['status.info.text'], backgroundColor: roles['status.info.background'] },
  warning: { color: roles['status.warning.text'], backgroundColor: roles['status.warning.background'] },
  success: { color: roles['status.success.text'], backgroundColor: roles['status.success.background'] },
});
