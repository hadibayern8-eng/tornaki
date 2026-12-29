import { Failed, Loading, Page, type ViewProps } from '../customer-page';
import { AppText, Banner, Button } from '../ui';
import { useDeliberate } from '../ui/deliberate';

/**
 * The deletion request as it was on the earlier Account screen, on a page of its own (owner decision 73). It stays
 * as it is until Stage C4.2 replaces it: the same words, one button that sends, and nothing sent by opening it.
 */
export function DeletionScreen({ flow, state, ui }: ViewProps) {
  const { deletion } = state;
  return (
    <Page flow={flow} state={state} ui={ui} title={ui.text('deletion.title')}>
      {deletion.status === 'loading' && <Loading ui={ui} label="signIn.loading" />}
      {deletion.status === 'error' && (
        <Failed ui={ui} error={deletion.error} onRetry={() => void flow.refresh()} />
      )}
      {deletion.status === 'ready' && (
        <>
          <AppText>{ui.text('deletion.intro')}</AppText>
          <AppText>{ui.text('deletion.keeps')}</AppText>
          <Banner
            tone="info"
            message={ui.text('deletion.pending', {
              rewards: deletion.value.pending.pendingRewards,
              complaints: deletion.value.pending.openComplaints,
              claims: deletion.value.pending.pendingOutageClaims,
            })}
          />
          {deletion.value.request ? (
            <Banner
              alert
              tone="success"
              message={ui.text('deletion.received', {
                reference: ui.ltr(deletion.value.request.reference),
                date: ui.date(deletion.value.request.receivedAt),
              })}
            />
          ) : deletion.value.recentlyAuthenticated ? (
            <Send flow={flow} state={state} ui={ui} />
          ) : (
            <Banner tone="warning" message={ui.text('deletion.reauth')} />
          )}
        </>
      )}
    </Page>
  );
}

/** On a small screen it can appear where *Delete account* was pressed, so a double press must not send. */
function Send({ flow, state, ui }: ViewProps) {
  const deliberate = useDeliberate();
  return (
    <Button
      label={ui.text('deletion.confirm')}
      disabled={state.busy !== null}
      onPress={() => deliberate(() => void flow.requestDeletion())}
    />
  );
}
