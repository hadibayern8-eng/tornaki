import { useEffect, useState, useSyncExternalStore } from 'react';
import { t } from '@tornaki/i18n';
import { describeError } from './error-info';
import { LanguageScreen } from './LanguageScreen';
import { createSessionRefresher } from './refresh';
import { secureStorage } from './session';
import { CodeStep } from './sign-in/CodeStep';
import { LaunchStep } from './sign-in/LaunchStep';
import { PersonaStep } from './sign-in/PersonaStep';
import { PhoneStep } from './sign-in/PhoneStep';
import { ProviderStep } from './sign-in/ProviderStep';
import { RetryStep } from './sign-in/RetryStep';
import { SignInFrame } from './sign-in/SignInFrame';
import { WelcomeStep } from './sign-in/WelcomeStep';
import { SignedInFrame } from './SignedInFrame';
import { createSignInFlow } from './sign-in-flow';
import { createTransport } from './transport';
import { Banner, LoadingRows, LoadingState } from './ui';
import { useLanguage, useWelcome } from './use-device-settings';

/**
 * Customer and cashier sign-in: Apple, Google, Facebook or a mobile number verified by a
 * WhatsApp code (business flow, Customer signup and checkout, step 1). English and Arabic
 * with a right-to-left layout. The server decides every outcome; this screen only shows it.
 *
 * Authentication state lives in the sign-in flow (sign-in-flow.ts); the language and the welcome mark in
 * stores of their own that belong to the phone (language.ts, welcome.ts). So switching language never
 * restarts anything. Whether the number or the language is being entered is this screen's presentation
 * state. The steps draw what they are given (./sign-in).
 */
const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://127.0.0.1:3000';

const { http, call } = createTransport(API_BASE);

/**
 * The app's one owner of the stored tokens (refresh.ts): every screen shares its single flight,
 * and secure storage is read, written and deleted only through it.
 */
const refresher = createSessionRefresher({ http, storage: secureStorage });

export function SignInScreen() {
  const [enteringPhone, setEnteringPhone] = useState(false);
  const [choosingLanguage, setChoosingLanguage] = useState(false);
  const [flow] = useState(() => createSignInFlow({ call, refresher }));
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  const { config, configLoading, configError, step, error, notice, busy } = state;
  const { language, locale, ready } = useLanguage();
  const { welcome, state: welcomed } = useWelcome(flow);

  useEffect(() => {
    void flow.start();
  }, [flow]);

  // The number is entered between the start and code steps only: after a session ends, sign-in begins
  // at its first screen again.
  if (enteringPhone && step.kind !== 'start' && step.kind !== 'code') setEnteringPhone(false);

  const other = locale === 'en' ? 'ar' : 'en';
  // Before anything is entered the link opens the language page. Later it switches at once, so that nobody
  // leaves a step that has begun (owner decision 70, D6).
  const atFirst = step.kind === 'start' && !enteringPhone;
  if (choosingLanguage && !atFirst) setChoosingLanguage(false);

  // Nothing with words before the language is known, and nothing about signing in before the session is.
  if (!ready || step.kind === 'loading' || (atFirst && welcomed === 'loading')) return <LaunchStep />;

  if (choosingLanguage && atFirst) {
    return (
      <LanguageScreen
        suggested={other}
        onSave={(chosen) => {
          language.select(chosen);
          setChoosingLanguage(false);
        }}
        onBack={() => setChoosingLanguage(false)}
      />
    );
  }

  const onSwitchLanguage = () => (atFirst ? setChoosingLanguage(true) : language.select(other));
  const frame = { locale, onSwitchLanguage, error, notice };
  const title = t(locale, 'signIn.title');

  switch (step.kind) {
    case 'done':
      return (
        <SignedInFrame
          locale={locale}
          languageToReport={language.toReport}
          session={step.session}
          call={flow.authed}
          busy={busy}
          onSwitchLanguage={onSwitchLanguage}
          onSignOut={() => void flow.signOut()}
        />
      );

    // Signing out: the signed-in screens are already closed; the server is being asked.
    case 'signingOut':
      return (
        <SignInFrame {...frame} title={t(locale, 'signIn.signOut')}>
          <LoadingState label={t(locale, 'signIn.loading')} />
        </SignInFrame>
      );

    // Secure storage kept the tokens: nothing signed-in is offered until they are gone.
    case 'signOutFailed':
      return (
        <RetryStep
          {...frame}
          title={t(locale, 'signIn.signOut')}
          message={t(locale, 'signIn.signOut.failed')}
          busy={busy}
          onRetry={() => void flow.retrySignOut()}
        />
      );

    // Secure storage could not be read at start: nothing is restored or offered but a retry.
    case 'storageUnreadable':
      return (
        <RetryStep
          {...frame}
          title={title}
          message={t(locale, 'signIn.storage.unreadable')}
          busy={busy}
          onRetry={() => {
            // The same storage holds the language: it may answer now as well.
            void language.load();
            void flow.retryRestore();
          }}
        />
      );

    case 'personas':
      return (
        <PersonaStep
          {...frame}
          personas={step.personas}
          busy={busy}
          onPersona={(persona) => void flow.signInAs(persona)}
          onBack={flow.back}
        />
      );

    case 'code':
      return (
        <CodeStep
          {...frame}
          challenge={step.challenge}
          standing={state.standing}
          wait={state.wait}
          code={state.code}
          busy={busy}
          resending={state.resending}
          onCode={flow.setCode}
          onVerify={() => void flow.verify()}
          onResend={() => void flow.resendCode(locale)}
          onChangeNumber={flow.back}
        />
      );

    case 'start':
      break;
  }

  if (welcomed === 'due' && !notice) {
    return <WelcomeStep locale={locale} onSwitchLanguage={onSwitchLanguage} onSignIn={welcome.pass} />;
  }
  if (!config && configLoading) {
    return (
      <SignInFrame {...frame} title={title} lead={t(locale, 'signIn.subtitle')}>
        <LoadingRows label={t(locale, 'signIn.loading')} rows={3} />
      </SignInFrame>
    );
  }
  // No sign-in configuration (the API was unreachable): say why and offer a retry.
  if (!config) {
    return (
      <RetryStep
        {...frame}
        title={title}
        message={describeError(locale, configError ?? { code: 'network' })}
        onRetry={flow.retryConfig}
      />
    );
  }
  if (config.authMode === 'disabled') {
    return (
      <SignInFrame {...frame} title={title}>
        <Banner alert tone="warning" message={t(locale, 'signIn.unavailable')} />
      </SignInFrame>
    );
  }
  if (enteringPhone && config.apiPhoneSignIn) {
    return (
      <PhoneStep
        {...frame}
        phone={state.phone}
        country={state.country}
        busy={busy}
        onPhone={flow.setPhone}
        onCountry={flow.setCountry}
        onSend={() => void flow.sendCode(locale)}
        onBack={() => {
          flow.back();
          setEnteringPhone(false);
        }}
      />
    );
  }
  return (
    <ProviderStep
      {...frame}
      config={config}
      busy={busy}
      onProvider={(method) => void flow.choose(method)}
      onPhone={() => setEnteringPhone(true)}
    />
  );
}
