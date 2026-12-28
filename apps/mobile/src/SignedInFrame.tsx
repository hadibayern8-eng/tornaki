import { t, type Locale } from '@tornaki/i18n';
import { SessionProvider } from './AppScreen';
import type { StoredSession } from './credential-format';
import type { Language } from './language';
import { SignedInHome } from './SignedInHome';
import type { SignInFlow } from './sign-in-flow';

interface SignedInFrameProps {
  locale: Locale;
  languageToReport: Language['toReport'];
  session: StoredSession;
  call: SignInFlow['authed'];
  busy: boolean;
  onSwitchLanguage: () => void;
  onSignOut: () => void;
}

/**
 * The signed-in area. It draws nothing itself: every screen has its own frame (AppScreen.tsx) and takes
 * the language switch and signing out from here.
 */
export function SignedInFrame({
  locale,
  languageToReport,
  session,
  call,
  busy,
  onSwitchLanguage,
  onSignOut,
}: SignedInFrameProps) {
  const name = session.displayName ?? t(locale, 'signIn.done.unnamed');
  return (
    <SessionProvider value={{ name, busy, onSwitchLanguage, onSignOut }}>
      {/* One area per signed-in session (staff or customer); a token refresh keeps it. */}
      <SignedInHome key={session.sessionId} locale={locale} languageToReport={languageToReport} call={call} />
    </SessionProvider>
  );
}
