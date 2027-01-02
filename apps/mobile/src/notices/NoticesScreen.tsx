import { useEffect, useSyncExternalStore } from 'react';
import { noticeTarget, type NoticeRecord } from '@tornaki/domain/notices';
import { Failed, ListFooter, Loading, Page, type Ui, type ViewProps } from '../customer-page';
import { Fact } from '../profile/Fact';
import { AppText, EmptyState, ListRow } from '../ui';
import { StaleWarning, listEnd } from '../wallet/StaleWarning';
import { noticeIcon, noticeLines, noticeTitle } from './notice-text';

/** The notices, newest first; each opens the record it names (owner decision 84, Stage C7.1). */
export function NoticesScreen({ flow, state, ui }: ViewProps) {
  const { notices } = flow;
  const list = useSyncExternalStore(notices.subscribe, notices.getState);
  const retry = () => void notices.retry();
  // After every drawing: the flow knows whether this is the page in front, and reports a reading once.
  useEffect(() => flow.noticesShown());
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('notices.title')}
      rows={{
        data: list.items,
        keyOf: (notice) => notice.id,
        render: (notice) => <NoticeRow notice={notice} ui={ui} onOpen={() => void flow.openNotice(notice)} />,
        footer: list.loaded && (
          <ListFooter ui={ui} list={listEnd(list)} onMore={() => void notices.more()} onRetry={retry} />
        ),
      }}
    >
      {list.stale && <StaleWarning ui={ui} error={list.error ?? {}} busy={list.loading} onRetry={retry} />}
      {list.items.length > 0 && <AppText tone="muted">{ui.text('notified.lead')}</AppText>}
      {!list.loaded &&
        (list.error ? (
          <Failed ui={ui} error={list.error} onRetry={retry} />
        ) : (
          <Loading ui={ui} label="list.loading" />
        ))}
      {list.loaded && list.items.length === 0 && (
        <EmptyState title={ui.text('notified.empty.title')} body={ui.text('notified.empty.body')} />
      )}
    </Page>
  );
}

/** One notice; one that names no record has no arrow and does nothing on a tap. */
function NoticeRow({ notice, ui, onOpen }: { notice: NoticeRecord; ui: Ui; onOpen: () => void }) {
  const row = { icon: noticeIcon(notice), title: noticeTitle(notice, ui) };
  const lines = noticeLines(notice, ui);
  if (!noticeTarget(notice)) return <Fact {...row} details={lines} />;
  return <ListRow {...row} supporting={lines.join('\n')} onPress={onOpen} />;
}
