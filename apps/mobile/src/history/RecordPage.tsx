import type { ReactNode } from 'react';
import type { PurchaseRecord } from '@tornaki/domain/history';
import { Page, type ViewProps } from '../customer-page';
import { StaleWarning } from '../wallet/StaleWarning';
import type { HistoryState } from './history-flow';

/** What the screens of the history are given: the area's own view, and the history's state. */
export type HistoryViewProps = ViewProps & { history: HistoryState };
export type PurchaseViewProps = HistoryViewProps & { purchase: PurchaseRecord };

/** A page about one purchase, with the warning that it could not be read again. */
export function RecordPage({
  history,
  flow,
  state,
  ui,
  title,
  actions,
  children,
}: HistoryViewProps & { title?: string; actions?: ReactNode; children?: ReactNode }) {
  const shown = history.purchase;
  return (
    <Page flow={flow} state={state} ui={ui} title={title} actions={actions}>
      {shown?.stale && (
        <StaleWarning
          ui={ui}
          error={shown.stale}
          busy={shown.reading === true}
          onRetry={() => void flow.history.retry()}
        />
      )}
      {children}
    </Page>
  );
}
