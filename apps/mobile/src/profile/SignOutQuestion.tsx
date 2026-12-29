import { useState } from 'react';
import { t, type Locale } from '@tornaki/i18n';
import { CustomerScreen, useSession } from '../AppScreen';
import { AppText, Button } from '../ui';
import { BACK_REPEAT_MS } from '../ui/back';

/**
 * CUS-01-075, *Sign out?*: asked before a customer signs out (owner decision 73, C4-D06). It only asks: Cancel and
 * Back do nothing else, and the answer runs the one sign-out of the app. A session that ends by itself never comes here.
 * The red button appears almost where *Sign out* was pressed, so a double press does not also answer the question.
 */
export function SignOutQuestion({ locale, onCancel }: { locale: Locale; onCancel: () => void }) {
  const session = useSession();
  const [askedAt] = useState(() => performance.now());

  function confirm() {
    if (performance.now() - askedAt >= BACK_REPEAT_MS) session?.onSignOut();
  }

  return (
    <CustomerScreen
      locale={locale}
      title={t(locale, 'signOut.title')}
      back={{ onPress: onCancel }}
      actions={
        <>
          <Button
            variant="danger"
            label={t(locale, 'signIn.signOut')}
            disabled={!session || session.busy}
            onPress={confirm}
          />
          <Button variant="secondary" label={t(locale, 'common.cancel')} onPress={onCancel} />
        </>
      }
    >
      <AppText tone="muted">{t(locale, 'signOut.lead')}</AppText>
    </CustomerScreen>
  );
}
