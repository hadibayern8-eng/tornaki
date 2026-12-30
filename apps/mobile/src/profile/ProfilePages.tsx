import type { CheckoutCall } from '../checkout-flow';
import type { Tab } from '../customer-flow';
import type { ViewProps } from '../customer-page';
import { DeletionPages } from '../deletion/DeletionPages';
import type { NotificationAdapter } from '../notifications';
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
  notifications: NotificationAdapter;
}

/** Profile and the pages that belong to it. Which one is shown, and where Back leads, the flow decides. */
export function ProfilePages({ page, call, methods, notifications, ...view }: ProfilePagesProps) {
  const { flow, ui } = view;
  switch (page) {
    case 'profile':
      return <ProfileScreen {...view} />;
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
      return <SignOutQuestion locale={ui.locale} onCancel={flow.back} />;
  }
}
