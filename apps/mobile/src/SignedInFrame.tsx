import type { Locale } from '@tornaki/i18n';
import { SessionProvider, type Session } from './AppScreen';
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
  onLanguage: Session['onLanguage'];
  onSignOut: () => void;
}

/**
 * The signed-in area. It draws nothing itself: every screen has its own frame (AppScreen.tsx) and takes
 * the choice of language and signing out from here.
 */
export function SignedInFrame({
  locale,
  languageToReport,
  session,
  call,
  busy,
  onLanguage,
  onSignOut,
}: SignedInFrameProps) {
  return (
    <SessionProvider value={{ name: session.displayName, busy, onLanguage, onSignOut }}>
      {/* One area per signed-in session (staff or customer); a token refresh keeps it. */}
      <SignedInHome key={session.sessionId} locale={locale} languageToReport={languageToReport} call={call} />
    </SessionProvider>
  );
}
