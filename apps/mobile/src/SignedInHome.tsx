import { useEffect, useState, useSyncExternalStore } from 'react';
import { t, type Locale } from '@tornaki/i18n';
import { CustomerScreen } from './AppScreen';
import { CashierTiles } from './CashierTiles';
import type { CheckoutCall } from './checkout-flow';
import { CustomerHome } from './CustomerHome';
import { DeviceReporter } from './DeviceReporter';
import { describeError } from './error-info';
import { createHomeFlow } from './home-flow';
import type { Language } from './language';
import { SignOutQuestion } from './profile/SignOutQuestion';
import { Button, ErrorState, LoadingState } from './ui';

/**
 * The signed-in area: the cashier panel for staff, the customer area for everyone else (home-flow.ts).
 * Mounted once per session by the sign-in screen, so another account never sees this one's screens.
 */
export function SignedInHome({
  locale,
  languageToReport,
  call,
}: {
  locale: Locale;
  /** What may be reported as the customer's language (language.ts). */
  languageToReport: Language['toReport'];
  call: CheckoutCall;
}) {
  const [flow] = useState(() => createHomeFlow(call));
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  useEffect(() => {
    void flow.start();
    return flow.close;
  }, [flow]);
  const [leaving, setLeaving] = useState(false);
  // Who this is, is not known yet, so it may be a customer: signing out is offered, and asked about, in case it
  // cannot be read. Profile is out of reach here, so the language stays in the header.
  if (state.kind === 'loading' || state.kind === 'error') {
    if (state.kind === 'error' && leaving)
      return <SignOutQuestion locale={locale} onCancel={() => setLeaving(false)} />;
    return (
      <CustomerScreen
        languageLink
        locale={locale}
        actions={
          state.kind === 'error' && (
            <Button
              variant="secondary"
              label={t(locale, 'signIn.signOut')}
              onPress={() => setLeaving(true)}
            />
          )
        }
      >
        {state.kind === 'loading' ? (
          <LoadingState label={t(locale, 'signIn.loading')} />
        ) : (
          <ErrorState
            message={describeError(locale, state.error)}
            retryLabel={t(locale, 'signIn.retry')}
            onRetry={() => void flow.start()}
          />
        )}
      </CustomerScreen>
    );
  }
  return state.kind === 'staff' ? (
    <CashierTiles locale={locale} call={call} />
  ) : (
    <>
      <DeviceReporter languageToReport={languageToReport} call={call} />
      <CustomerHome locale={locale} call={call} />
    </>
  );
}
