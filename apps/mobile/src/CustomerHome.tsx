import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import type { Locale } from '@tornaki/i18n';
import { useSession } from './AppScreen';
import type { CheckoutCall } from './checkout-flow';
import { cardScreens, createCustomerFlow } from './customer-flow';
import { customerUi } from './customer-page';
import { appNotifications } from './device-setup';
import { historyLayers } from './history/HistoryPages';
import { ReceiptPage } from './deletion/ReceiptPage';
import { createPreferencesFlow } from './preferences-flow';
import { PreferencesPages } from './preferences/PreferencesPages';
import { createMethodsFlow } from './profile/methods-flow';
import { ProfilePages } from './profile/ProfilePages';
import { ReportForm } from './reports/ReportForm';
import { ReportScreen } from './reports/ReportScreen';
import { PickupScreen } from './rewards/PickupScreen';
import { RewardScreen } from './rewards/RewardScreen';
import { CardScreens, basesOf, isBase } from './wallet/CardScreens';

/**
 * The customer's area of the app (phase 05; owner decision 51, D14): Home (owner decision 87), wallet, reward record and short
 * code, the answer to a handover report, refusal reports, history, notices, and Profile with its pages (./profile).
 * Collection is confirmed on the collection link the phone's own camera opens (no in-app camera). One
 * flow per signed-in session: the sign-in screen mounts this with the session as its key.
 */
export function CustomerHome({ locale, call }: { locale: Locale; call: CheckoutCall }) {
  const [flow] = useState(() => createCustomerFlow({ call }));
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  const history = useSyncExternalStore(flow.history.subscribe, flow.history.getState);
  // Phase 06 checkpoint 3 (owner decision 61): the session's preferences, kept across tabs.
  const [preferences] = useState(() => createPreferencesFlow({ call }));
  useEffect(() => () => preferences.dispose(), [preferences]);
  // A change of the sign-in methods whose answer is still out outlives its page, and never this session.
  const ending = useSession()?.ending;
  const [methods] = useState(() => createMethodsFlow({ call, session: ending }));
  useEffect(() => () => methods.dispose(), [methods]);
  useEffect(() => {
    void flow.start();
    // Back from the background: read again what is on screen (nothing local is taken as truth).
    const subscription = AppState.addEventListener('change', (status) => {
      if (flow.setForeground(status === 'active')) void flow.refresh();
    });
    return () => {
      subscription.remove();
      flow.dispose();
    };
  }, [flow]);
  const ui = customerUi(locale);
  const view = { flow, state, ui };
  const { screen, tab } = state;
  const cards = cardScreens(screen);

  const over = (
    <>
      {screen.kind === 'reward' && <RewardScreen {...view} />}
      {screen.kind === 'pickup' && <PickupScreen {...view} />}
      {screen.kind === 'complaintForm' && <ReportForm {...view} />}
      {screen.kind === 'complaint' && <ReportScreen {...view} />}
      {screen.kind === 'receipt' && <ReceiptPage {...view} />}
    </>
  );
  const front =
    'rewardId' in screen || screen.kind === 'complaint' || screen.kind === 'receipt' ? over : null;

  // The first screen and those opened from it stay under what is shown over them, so Back finds each as
  // it was left: Home or the wallet with its cards, or the notices or the reports with what one of them opened.
  if (isBase(tab))
    return (
      <CardScreens {...view} bases={basesOf(state)} cards={cards}>
        {front}
      </CardScreens>
    );
  if (tab === 'history') {
    const under =
      state.historyOver ?? ({ tab: 'home', screen: { kind: 'tabs' }, noticesOver: null } as const);
    // What failed on a screen over the history is told there.
    const own = { ...state, screen: { kind: 'tabs' } as const, error: null, uncertain: null };
    return (
      <CardScreens
        {...view}
        bases={basesOf(under)}
        cards={cardScreens(under.screen)}
        history={historyLayers({ ...view, state: own, history })}
        above={cards}
      >
        {front}
      </CardScreens>
    );
  }
  if (front) return front;
  if (tab === 'preferences')
    return (
      <PreferencesPages ui={ui} flow={preferences} notifications={appNotifications} onBack={flow.back} />
    );
  return (
    <ProfilePages
      {...view}
      page={tab}
      call={call}
      methods={methods}
      preferences={preferences}
      notifications={appNotifications}
    />
  );
}
