import { createContext, useContext, type ReactNode } from 'react';
import { t, type Locale } from '@tornaki/i18n';
import { AppText, Button, LocaleArea, Screen, ScreenHeader, type ScreenRows } from './ui';
import { useKeyboardOpen } from './ui/use-keyboard-open';

/** What every signed-in screen offers, whatever it shows. */
export interface Session {
  name: string;
  /** Signing out: its button waits. */
  busy: boolean;
  onSwitchLanguage: () => void;
  onSignOut: () => void;
}

const SessionContext = createContext<Session | null>(null);

export const SessionProvider = SessionContext.Provider;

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
  ...screen
}: Omit<AppScreenProps<Row>, 'context'> & { staff?: boolean }) {
  const session = useContext(SessionContext);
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
                {session && (
                  <Button
                    variant="link"
                    label={t(locale, 'signIn.language')}
                    onPress={session.onSwitchLanguage}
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
  const session = useContext(SessionContext);
  const keyboardOpen = useKeyboardOpen();
  const signedIn = session && t(props.locale, 'signIn.done.as', { name: session.name });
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
          {!keyboardOpen && <SignOut locale={props.locale} variant="link" />}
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

/** Who is signed in, on the customer's account. */
export function SignedInAs({ locale }: { locale: Locale }) {
  const session = useContext(SessionContext);
  return session && <AppText tone="muted">{t(locale, 'signIn.done.as', { name: session.name })}</AppText>;
}

export function SignOut({
  locale,
  variant = 'secondary',
}: {
  locale: Locale;
  variant?: 'secondary' | 'link';
}) {
  const session = useContext(SessionContext);
  return (
    session && (
      <Button
        variant={variant}
        label={t(locale, 'signIn.signOut')}
        disabled={session.busy}
        onPress={session.onSignOut}
      />
    )
  );
}
