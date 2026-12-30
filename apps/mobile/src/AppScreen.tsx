import { createContext, useContext, type ReactNode } from 'react';
import { t, type Locale } from '@tornaki/i18n';
import { AppText, Button, LocaleArea, Screen, ScreenHeader, type ScreenRows } from './ui';
import type { SessionEnding } from './sign-in-flow';
import { useKeyboardOpen } from './ui/use-keyboard-open';

/** What every signed-in screen offers, whatever it shows. */
export interface Session {
  /** Null when the way of signing in gave none, as a WhatsApp number does. */
  name: string | null;
  /** Signing out: its button waits. */
  busy: boolean;
  /** The language of the app, chosen on this phone. */
  onLanguage: (chosen: Locale) => void;
  onSignOut: () => void;
  /** For the pages about the sign-in methods, which may end the session. */
  ending?: SessionEnding;
}

const SessionContext = createContext<Session | null>(null);

export const SessionProvider = SessionContext.Provider;
export const useSession = () => useContext(SessionContext);

interface AppScreenProps<Row> {
  locale: Locale;
  title?: string;
  /** The editorial face for the title, on the screens drawn with it. */
  heading?: 'display';
  /** A control at the end of the header, beside the language. */
  trailing?: ReactNode;
  /** Under the header, small: where the person is working. */
  context?: string;
  /** Absent on a first screen. While `held`, the screen may not be left this way. */
  back?: { onPress: () => void; held?: boolean };
  rows?: ScreenRows<Row>;
  actions?: ReactNode;
  bar?: ReactNode;
  /**
   * The link in the header that switches the language. Customers choose it in Profile (owner decision 73), so only
   * a screen from which Profile cannot be reached has it.
   */
  languageLink?: boolean;
  children?: ReactNode;
}

/** The frame of every signed-in screen: header, title, content, bottom actions or bottom bar. */
function Frame<Row>({
  locale,
  title,
  heading,
  trailing,
  back,
  children,
  staff = false,
  languageLink = staff,
  ...screen
}: Omit<AppScreenProps<Row>, 'context'> & { staff?: boolean }) {
  const session = useSession();
  return (
    <LocaleArea locale={locale}>
      <Screen
        {...screen}
        surface={staff ? 'workspace' : 'public'}
        header={
          <ScreenHeader
            logoLabel={t(locale, 'brand.name')}
            back={
              back && {
                label: t(locale, 'signIn.cancel'),
                onPress: back.onPress,
                disabled: back.held,
                hint: t(locale, 'app.back.held'),
              }
            }
            trailing={
              <>
                {languageLink && session && (
                  <Button
                    variant="link"
                    label={t(locale, 'signIn.language')}
                    onPress={() => session.onLanguage(locale === 'en' ? 'ar' : 'en')}
                  />
                )}
                {trailing}
              </>
            }
          />
        }
      >
        {title !== undefined && (
          <AppText
            variant={heading ?? 'title'}
            tone={heading ? 'brand' : 'primary'}
            accessibilityRole="header"
          >
            {title}
          </AppText>
        )}
        {children}
      </Screen>
    </LocaleArea>
  );
}

/** A customer's screen: cream, with the bottom bar on the first screen of each area. */
export function CustomerScreen<Row>(props: Omit<AppScreenProps<Row>, 'context'>) {
  return <Frame {...props} />;
}

/**
 * A cashier's or manager's screen: the grey workspace, never the customer's bar. It always says who is
 * signed in and where, and signing out stays possible even while a sale keeps the cashier on it.
 */
export function StaffScreen<Row>({ context, actions, children, ...props }: AppScreenProps<Row>) {
  const session = useSession();
  const keyboardOpen = useKeyboardOpen();
  const name = session?.name ?? t(props.locale, 'signIn.done.unnamed');
  const signedIn = session && t(props.locale, 'signIn.done.as', { name });
  // The sentence first: a line that began with a Latin shop name would run left to right in Arabic.
  const where = [signedIn, context].filter(Boolean).join(' · ');
  return (
    <Frame
      {...props}
      staff
      actions={
        <>
          {actions}
          {/* While typing, the room goes to the form's own actions. */}
          {!keyboardOpen && <SignOut locale={props.locale} />}
        </>
      }
    >
      {where !== '' && (
        <AppText variant="supporting" tone="muted">
          {where}
        </AppText>
      )}
      {children}
    </Frame>
  );
}

/** Signs out at once: staff, whose till may change hands. A customer is asked first (profile/SignOutQuestion.tsx). */
function SignOut({ locale }: { locale: Locale }) {
  const session = useSession();
  return (
    session && (
      <Button
        variant="link"
        label={t(locale, 'signIn.signOut')}
        disabled={session.busy}
        onPress={session.onSignOut}
      />
    )
  );
}
