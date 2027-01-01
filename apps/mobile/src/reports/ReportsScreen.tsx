import { useSyncExternalStore } from 'react';
import { Failed, ListFooter, Loading, Page, type ViewProps } from '../customer-page';
import { AppText, EmptyState, ListRow } from '../ui';
import { StaleWarning, listEnd } from '../wallet/StaleWarning';
import { rowLines, standingTitle } from './report-text';

/** The customer's reports, newest first; each opens its page (owner decision 85, Stage C7.2). */
export function ReportsScreen({ flow, state, ui }: ViewProps) {
  const { reports } = flow;
  const list = useSyncExternalStore(reports.subscribe, reports.getState);
  const retry = () => void reports.retry();
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('report.list.title')}
      rows={{
        data: list.items,
        keyOf: (report) => report.id,
        render: (report) => (
          <ListRow
            icon="receipt"
            title={ui.name(report.reward.programName)}
            supporting={rowLines(report, ui)}
            status={standingTitle(report, ui)}
            onPress={() => void flow.openComplaint(report.id)}
          />
        ),
        footer: list.loaded && (
          <ListFooter ui={ui} list={listEnd(list)} onMore={() => void reports.more()} onRetry={retry} />
        ),
      }}
    >
      {list.stale && <StaleWarning ui={ui} error={list.error ?? {}} busy={list.loading} onRetry={retry} />}
      {list.items.length > 0 && <AppText tone="muted">{ui.text('report.list.lead')}</AppText>}
      {!list.loaded &&
        (list.error ? (
          <Failed ui={ui} error={list.error} onRetry={retry} />
        ) : (
          <Loading ui={ui} label="list.loading" />
        ))}
      {list.loaded && list.items.length === 0 && (
        <EmptyState title={ui.text('report.list.empty.title')} body={ui.text('report.list.empty.body')} />
      )}
    </Page>
  );
}
