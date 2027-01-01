import { Failed, Loading, Page, type ViewProps } from '../customer-page';
import { Banner, Button } from '../ui';
import { RequestReceivedPage } from './RequestReceivedPage';

/** The receipt of the deletion request, from its notice (owner decision 84). It only reads; nothing is sent from it. */
export function ReceiptPage(view: ViewProps) {
  const { flow, state, ui } = view;
  const { deletion } = state;
  if (deletion.status === 'loading')
    return (
      <Page {...view}>
        <Loading ui={ui} label="list.loading" />
      </Page>
    );
  if (deletion.status === 'error')
    return (
      <Page {...view}>
        <Failed ui={ui} error={deletion.error} onRetry={() => void flow.checkDeletion()} />
      </Page>
    );
  const { request } = deletion.value;
  if (request) return <RequestReceivedPage {...view} request={request} fromNotice />;
  // What was read earlier may have shown none yet.
  if (deletion.reading)
    return (
      <Page {...view}>
        <Loading ui={ui} label="list.loading" />
      </Page>
    );
  return (
    <Page
      {...view}
      title={ui.text('notified.gone.request.title')}
      actions={<Button label={ui.text('reward.back')} onPress={flow.back} />}
    >
      <Banner tone="info" message={ui.text('notified.gone.request.body')} />
    </Page>
  );
}
