import { t, type Locale } from '@tornaki/i18n';
import { CustomerScreen, useSession } from '../AppScreen';
import { AppText, Banner, Button, DeliberateButton } from '../ui';

/**
 * CUS-01-075, *Sign out?*: asked before a customer signs out (owner decision 73, C4-D06). It only asks: Cancel and
 * Back do nothing else, and the answer runs the one sign-out of the app. A session that ends by itself never comes here.
 * A change of the messages from shops that nobody confirmed is said here, because the app forgets it with the session; it
 * never keeps anybody from signing out (decision 80, C5-D08).
 * The red button appears almost where *Sign out* was pressed, so a double press does not also answer the question.
 */
export function SignOutQuestion({
  locale,
  unconfirmed,
  onCancel,
}: {
  locale: Locale;
  /** The unconfirmed change in words, and the way to the page where it can be settled. */
  unconfirmed?: { change: string; onReview: () => void };
  onCancel: () => void;
}) {
  const session = useSession();

  return (
    <CustomerScreen
      locale={locale}
      title={t(locale, 'signOut.title')}
      back={{ onPress: onCancel }}
      actions={
        <>
          <DeliberateButton
            variant="danger"
            label={t(locale, 'signIn.signOut')}
            disabled={!session || session.busy}
            onPress={() => session?.onSignOut()}
          />
          <Button variant="secondary" label={t(locale, 'common.cancel')} onPress={onCancel} />
        </>
      }
    >
      <AppText tone="muted">{t(locale, 'signOut.lead')}</AppText>
      {unconfirmed && (
        <>
          <Banner
            alert
            tone="warning"
            message={t(locale, 'messages.signOut.warning', { action: unconfirmed.change })}
          />
          <Button
            variant="secondary"
            label={t(locale, 'messages.signOut.review')}
            onPress={unconfirmed.onReview}
          />
        </>
      )}
    </CustomerScreen>
  );
}
