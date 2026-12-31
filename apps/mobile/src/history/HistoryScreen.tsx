import { Failed, ListFooter, Loading, Page } from '../customer-page';
import { AppText } from '../ui';
import { StaleWarning, listEnd } from '../wallet/StaleWarning';
import type { HistoryViewProps } from './RecordPage';
import { HistoryRow } from './HistoryRow';

/** Everything the customer did and collected, newest first (CUS-05-057). */
export function HistoryScreen({ history, ...view }: HistoryViewProps) {
  const { flow, ui } = view;
  const { list } = history;
  return (
    <Page
      {...view}
      title={ui.text('record.list.title')}
      rows={{
        data: list.items,
        keyOf: (record) => record.identity,
        render: (record) => (
          <HistoryRow record={record} ui={ui} onOpen={() => void flow.openRecord(record)} />
        ),
        footer: list.loaded && (
          <ListFooter
            ui={ui}
            list={listEnd(list)}
            onMore={() => void flow.history.more()}
            onRetry={() => void flow.history.retry()}
          />
        ),
      }}
    >
      {list.stale && (
        <StaleWarning
          ui={ui}
          error={list.error ?? {}}
          busy={list.loading}
          onRetry={() => void flow.history.retry()}
        />
      )}
      <AppText tone="muted">{ui.text('record.list.body')}</AppText>
      {!list.loaded &&
        (list.error ? (
          <Failed ui={ui} error={list.error} onRetry={() => void flow.history.retry()} />
        ) : (
          <Loading ui={ui} label="list.loading" />
        ))}
      {list.loaded && list.items.length === 0 && <AppText>{ui.text('record.list.empty')}</AppText>}
    </Page>
  );
}
