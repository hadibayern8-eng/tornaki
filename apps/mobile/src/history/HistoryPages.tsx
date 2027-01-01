import { Failed, Loading } from '../customer-page';
import { Banner, Button } from '../ui';
import type { Layer } from '../wallet/CardScreens';
import { ChangeScreen } from './ChangeScreen';
import type { HistoryScreen as HistoryPage } from './history-flow';
import { HistoryScreen } from './HistoryScreen';
import { RecordPage, type HistoryViewProps } from './RecordPage';
import { ChangesScreen, PurchaseScreen } from './PurchaseScreen';
import { TermsScreen } from './TermsScreen';

function PageOf({ page, ...props }: HistoryViewProps & { page: HistoryPage }) {
  const { flow, ui, history } = props;
  const shown = history.purchase;
  if (shown?.status === 'ready') {
    const view = { ...props, purchase: shown.value };
    if (page.kind === 'purchase') return <PurchaseScreen {...view} />;
    if (page.kind === 'changes') return <ChangesScreen {...view} />;
    if (page.kind === 'terms') return <TermsScreen {...view} />;
    return <ChangeScreen {...view} changeId={page.changeId} />;
  }
  if (shown?.status !== 'error')
    return (
      <RecordPage {...props}>
        <Loading ui={ui} label="record.loading" />
      </RecordPage>
    );
  // One that is not the customer's, or not there: trying again changes nothing.
  if (shown.error.code === 'purchase_not_found')
    return (
      <RecordPage
        {...props}
        title={ui.text('record.gone.title')}
        actions={<Button label={ui.text('record.list.title')} onPress={flow.history.showList} />}
      >
        <Banner tone="info" message={ui.text('record.gone.body')} />
      </RecordPage>
    );
  return (
    <RecordPage {...props}>
      <Failed ui={ui} error={shown.error} onRetry={() => void flow.history.retry()} />
    </RecordPage>
  );
}

/** The list, unless the pages were opened from elsewhere, and the pages over it, each kept in place under the next. */
export function historyLayers(props: HistoryViewProps): Layer[] {
  return [
    ...(props.history.alone ? [] : [{ key: 'history', view: <HistoryScreen {...props} /> }]),
    ...props.history.pages.map((page) => ({
      key: `history-${page.kind === 'change' ? page.changeId : page.kind}`,
      view: <PageOf {...props} page={page} />,
    })),
  ];
}
