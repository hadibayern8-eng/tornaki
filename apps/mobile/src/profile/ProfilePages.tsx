import { useSyncExternalStore } from 'react';
import type { CheckoutCall } from '../checkout-flow';
import type { Tab } from '../customer-flow';
import type { ViewProps } from '../customer-page';
import { DeletionPages } from '../deletion/DeletionPages';
import type { NotificationAdapter } from '../notifications';
import { changeText } from '../preferences/PreferenceMessages';
import type { PreferencesFlow } from '../preferences-flow';
import { AccountAccessPages } from './AccountAccessPages';
import type { MethodsFlow } from './methods-flow';
import { PrivacyScreen } from './PrivacyScreen';
import { ProfileLanguageScreen } from './ProfileLanguageScreen';
import { ProfileScreen } from './ProfileScreen';
import { ReportsScreen } from './ReportsScreen';
import { SignOutQuestion } from './SignOutQuestion';

interface ProfilePagesProps extends ViewProps {
  page: Exclude<Tab, 'wallet' | 'history' | 'notices' | 'preferences'>;
  call: CheckoutCall;
  methods: MethodsFlow;
  /** For a change of the messages from shops that nobody confirmed: said here too (decision 80, C5-D08). */
  preferences: PreferencesFlow;
  notifications: NotificationAdapter;
}

/** Profile and the pages that belong to it. Which one is shown, and where Back leads, the flow decides. */
export function ProfilePages({
  page,
  call,
  methods,
  preferences,
  notifications,
  ...view
}: ProfilePagesProps) {
  const { flow, ui } = view;
  const { pending } = useSyncExternalStore(preferences.subscribe, preferences.getState);
  switch (page) {
    case 'profile':
      return <ProfileScreen {...view} unconfirmed={pending !== null} />;
    case 'access':
      return <AccountAccessPages ui={ui} flow={methods} onBack={flow.back} />;
    case 'language':
      return <ProfileLanguageScreen locale={ui.locale} onBack={flow.back} />;
    case 'privacy':
      return <PrivacyScreen {...view} openSettings={() => notifications.openSettings()} />;
    case 'deletion':
      return <DeletionPages {...view} call={call} />;
    case 'reports':
      return <ReportsScreen {...view} />;
    case 'signOut':
      return (
        <SignOutQuestion
          locale={ui.locale}
          unconfirmed={
            pending
              ? { change: changeText(ui, pending.command), onReview: () => flow.selectTab('preferences') }
              : undefined
          }
          onCancel={flow.back}
        />
      );
  }
}
