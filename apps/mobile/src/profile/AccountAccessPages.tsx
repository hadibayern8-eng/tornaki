import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import type { Ui } from '../customer-page';
import type { AccountAccessState } from './account-access';
import { AccountAccessScreen } from './AccountAccessScreen';
import { ChangeUnknownPage } from './ChangeUnknownPage';
import { ControlCheckPage } from './ControlCheckPage';
import { LinkMethodPage } from './LinkMethodPage';
import type { MethodsFlow, MethodsState } from './methods-flow';
import { RemoveMethodPage } from './RemoveMethodPage';

export interface MethodsPageProps {
  ui: Ui;
  flow: MethodsFlow;
  state: MethodsState;
  access: AccountAccessState;
  /** One step back, or to Profile from the first page. */
  onBack: () => void;
}

/**
 * *Account access* and the pages a change of the sign-in methods goes through (owner decision 78). A change without an
 * answer comes first, whatever was open: until the server's list has settled it, nothing else can be begun. Read
 * each time it is opened and after a return from the background, where a method may have been changed.
 */
export function AccountAccessPages({ ui, flow, onBack }: { ui: Ui; flow: MethodsFlow; onBack: () => void }) {
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  const access = useSyncExternalStore(flow.access.subscribe, flow.access.getState);
  useEffect(() => {
    void flow.open();
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void flow.refresh();
    });
    return () => {
      subscription.remove();
      flow.leave();
    };
  }, [flow]);

  const back = () => {
    if (!flow.back()) onBack();
  };
  const pages = { ui, flow, state, access, onBack: back };
  const { page, change, operation } = state;
  if (change && operation === 'unknown') return <ChangeUnknownPage {...pages} change={change} />;
  // Without the methods of the account no page about them can be judged: why they are missing is said there.
  if (page === 'list' || (access.status !== 'ready' && operation !== 'sending'))
    return <AccountAccessScreen {...pages} />;
  if (page === 'add') return <LinkMethodPage {...pages} />;
  if (change && page === 'control') return <ControlCheckPage {...pages} change={change} />;
  if (change?.operation === 'remove') return <RemoveMethodPage {...pages} change={change} />;
  return <AccountAccessScreen {...pages} />;
}
