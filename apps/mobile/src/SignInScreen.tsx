import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  CATALOGS,
  direction,
  errorMessage,
  t,
  toAsciiDigits,
  type Locale,
  type MessageKey,
} from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { CashierTiles } from './CashierTiles';
import { createSessionRefresher, type Http } from './refresh';
import { clearSession, loadSession, saveSession, type StoredSession } from './session';

/**
 * Customer and cashier sign-in: Google, Apple, Facebook or a mobile number verified by a
 * WhatsApp code (business flow, Customer signup and checkout, step 1). English and Arabic
 * with a right-to-left layout. The server decides every outcome; this screen only shows it.
 */
const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://127.0.0.1:3000';
const SOCIAL = ['google', 'apple', 'facebook'] as const;
type Method = (typeof SOCIAL)[number];
type Persona = { id: string; displayName: string; method: string; hasAccount: boolean };
type Challenge = {
  challengeId: string;
  maskedPhone: string;
  resendAvailableAt: string;
  delivery: 'sent' | 'uncertain';
};
type AuthConfig = { authMode: 'fake' | 'cognito' | 'disabled'; apiPhoneSignIn: boolean };
type Issued = {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  user: { displayName: string | null };
};

const http: Http = async (method, path, { body, token }) => {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    body: response.status === 204 ? {} : await response.json().catch(() => ({})),
  };
};

/** The app's one refresher: every screen shares its single flight. */
const refresher = createSessionRefresher({
  http,
  load: () => loadSession().catch(() => null),
  save: saveSession,
  clear: clearSession,
});
type ApiError = { code?: string; retryAfterSeconds?: number; attemptsRemaining?: number };

type Step =
  | { kind: 'loading' }
  | { kind: 'start' }
  | { kind: 'personas'; personas: Persona[] }
  | { kind: 'code'; challenge: Challenge }
  | { kind: 'done'; session: StoredSession };

async function call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw { code: 'network' } satisfies ApiError;
  }
  const payload = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) throw payload as ApiError;
  return payload as T;
}

export function SignInScreen() {
  const [locale, setLocale] = useState<Locale>('en');
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'loading' });
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rtl = direction(locale) === 'rtl';
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);
  const align = {
    textAlign: rtl ? ('right' as const) : ('left' as const),
    writingDirection: direction(locale),
  };

  // Authenticated calls for the signed-in screens: one refresh on an expired access token.
  const sessionToken = step.kind === 'done' ? step.session.accessToken : null;
  const authed = useCallback(
    async <T,>(method: string, path: string): Promise<T> => {
      if (!sessionToken) throw { code: 'unauthenticated' } satisfies ApiError;
      try {
        return await call<T>(method, path, undefined, sessionToken);
      } catch (failure) {
        if ((failure as ApiError).code !== 'session_expired') throw failure;
        const outcome = await refresher.refresh();
        if (outcome.kind !== 'ok') throw failure;
        setStep({ kind: 'done', session: outcome.session });
        return call<T>(method, path, undefined, outcome.session.accessToken);
      }
    },
    [sessionToken],
  );

  const showError = useCallback(
    (failure: unknown) => {
      const apiError = (failure ?? {}) as ApiError;
      setError(
        errorMessage(locale, apiError.code, {
          seconds: apiError.retryAfterSeconds ?? 60,
          attempts: apiError.attemptsRemaining ?? 0,
        }),
      );
    },
    [locale],
  );

  useEffect(() => {
    void (async () => {
      try {
        setConfig(await call<AuthConfig>('GET', '/v1/auth/config'));
      } catch (failure) {
        showError(failure);
      }
      setStep((await restore()) ?? { kind: 'start' });
    })();
  }, [showError]);

  /**
   * A stored session counts only if the server still accepts it: after a revocation (sign
   * out elsewhere, removed staff access does not end the session, but sign-out-all does)
   * the stored tokens are deleted.
   */
  async function restore(): Promise<Step | null> {
    const stored = await loadSession().catch(() => null);
    if (!stored) return null;
    try {
      await call('GET', '/v1/session', undefined, stored.accessToken);
      return { kind: 'done', session: stored };
    } catch (failure) {
      if ((failure as ApiError).code === 'network') return { kind: 'done', session: stored };
    }
    // Single flight, with lost-response handling (src/refresh.ts).
    const outcome = await refresher.refresh();
    if (outcome.kind === 'ok') return { kind: 'done', session: outcome.session };
    if (outcome.kind === 'unavailable') return { kind: 'done', session: stored };
    return null;
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      showError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function finish(issued: Issued) {
    const session: StoredSession = {
      sessionId: issued.sessionId,
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      displayName: issued.user.displayName,
    };
    await saveSession(session);
    setCode('');
    setStep({ kind: 'done', session });
  }

  const choose = (method: Method) =>
    run(async () => {
      const { personas } = await call<{ personas: Persona[] }>('GET', '/v1/auth/fake/personas');
      setStep({ kind: 'personas', personas: personas.filter((persona) => persona.method === method) });
    });

  const signInAs = (persona: Persona) =>
    run(async () =>
      finish(
        await call<Issued>('POST', '/v1/auth/sessions', {
          credential: `fake-${persona.id}`,
          client: 'mobile',
        }),
      ),
    );

  const sendCode = () =>
    run(async () => {
      const challenge = await call<Challenge>('POST', '/v1/auth/phone/challenges', {
        phone: toAsciiDigits(phone),
        locale,
      });
      setStep({ kind: 'code', challenge });
    });

  const verify = (challenge: Challenge) =>
    run(async () =>
      finish(
        await call<Issued>('POST', `/v1/auth/phone/challenges/${challenge.challengeId}/verify`, {
          code,
          client: 'mobile',
        }),
      ),
    );

  const signOut = (session: StoredSession) =>
    run(async () => {
      await call('DELETE', '/v1/session', undefined, session.accessToken).catch(() => undefined);
      await clearSession();
      setStep({ kind: 'start' });
    });

  const fake = config?.authMode === 'fake';
  const [labelBefore = '', labelAfter = ''] = CATALOGS[locale]['signIn.code.label'].split('{phone}');

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <View style={[styles.column, { direction: direction(locale) }]}>
        <View style={styles.header}>
          <Text style={styles.wordmark}>Tornaki</Text>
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
            {step.kind === 'done' ? text('signIn.done.title') : text('signIn.title')}
          </Text>
          {error && (
            <Text accessibilityRole="alert" style={[styles.alert, styles.error, align]}>
              {error}
            </Text>
          )}
          {step.kind === 'loading' && <ActivityIndicator color={roles['action.primary.background']} />}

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
                  onPress={() => void choose(method)}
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
                    onChangeText={setPhone}
                    keyboardType="phone-pad"
                    autoComplete="tel"
                    textContentType="telephoneNumber"
                    style={[styles.input, { writingDirection: 'ltr', textAlign: 'left' }]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy || phone.trim().length === 0}
                    onPress={() => void sendCode()}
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
                  onPress={() => void signInAs(persona)}
                  style={styles.secondary}
                >
                  <Text style={styles.secondaryText}>{persona.displayName}</Text>
                </Pressable>
              ))}
              <Pressable
                accessibilityRole="button"
                onPress={() => setStep({ kind: 'start' })}
                style={styles.hit}
              >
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
                onChangeText={(value) => setCode(toAsciiDigits(value).replace(/\D/g, '').slice(0, 6))}
                keyboardType="number-pad"
                autoComplete="sms-otp"
                textContentType="oneTimeCode"
                maxLength={6}
                style={[styles.input, styles.code]}
              />
              <Pressable
                accessibilityRole="button"
                disabled={busy || code.length !== 6}
                onPress={() => void verify(step.challenge)}
                style={[styles.primary, (busy || code.length !== 6) && styles.disabled]}
              >
                <Text style={styles.primaryText}>
                  {busy ? text('signIn.loading') : text('signIn.code.submit')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setStep({ kind: 'start' })}
                style={styles.hit}
              >
                <Text style={[styles.link, align]}>{text('signIn.code.changeNumber')}</Text>
              </Pressable>
            </>
          )}

          {step.kind === 'done' && (
            <>
              <Text accessibilityRole="text" style={[styles.alert, styles.success, align]}>
                {text('signIn.done.as', { name: step.session.displayName ?? text('signIn.done.unnamed') })}
              </Text>
              <CashierTiles locale={locale} call={authed} />
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void signOut(step.session)}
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
  wordmark: { fontSize: 24, fontWeight: '700', color: roles['action.primary.background'] },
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
