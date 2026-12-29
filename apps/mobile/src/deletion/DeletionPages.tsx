import { useEffect, useState, useSyncExternalStore } from 'react';
import { isProved } from '@tornaki/domain/rewards';
import type { CheckoutCall } from '../checkout-flow';
import type { ViewProps } from '../customer-page';
import { DeleteAccountPage } from './DeleteAccountPage';
import { RequestReceivedPage } from './RequestReceivedPage';
import { SubmitRequestPage } from './SubmitRequestPage';
import { createVerificationFlow, type VerificationFlow, type VerificationState } from './verification-flow';
import { VerifyPage } from './VerifyPage';

export interface DeletionViewProps extends ViewProps {
  verification: VerificationFlow;
  progress: VerificationState;
}

/**
 * The deletion request, CUS-05-076 to 079 (owner decision 75, Stage C4.2). What the server knows decides first: a
 * recorded request always shows its receipt, and one whose outcome is unknown its own page, whatever was open. Only
 * *Submit request* sends anything.
 */
export function DeletionPages({ call, ...view }: ViewProps & { call: CheckoutCall }) {
  const { flow, state } = view;
  const { deletion } = state;
  const [verification] = useState(() =>
    createVerificationFlow({
      call,
      status: { shown: () => flow.getState().deletion, read: flow.checkDeletion },
    }),
  );
  const progress = useSyncExternalStore(verification.subscribe, verification.getState);
  // An answer still on its way changes nothing once these pages are gone.
  useEffect(() => () => verification.cancel(), [verification]);

  const pages = { ...view, verification, progress };
  const known = deletion.status === 'ready' ? deletion.value : null;
  if (known?.request) return <RequestReceivedPage {...view} request={known.request} />;
  if (state.busy === 'deletion' || state.uncertain === 'deletion') return <SubmitRequestPage {...pages} />;
  if (!known || progress.page === 'start') return <DeleteAccountPage {...pages} />;
  if (progress.page === 'verify') return <VerifyPage {...pages} status={known} />;
  // While the server is asked, or cannot be, nobody is told that the confirmation has expired.
  const expired = !isProved(known) && !deletion.reading && !deletion.stale;
  return expired ? <VerifyPage {...pages} status={known} expired /> : <SubmitRequestPage {...pages} />;
}
