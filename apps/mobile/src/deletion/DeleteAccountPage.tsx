import { isProved } from '@tornaki/domain/rewards';
import { isCurrent } from '../customer-flow';
import { Failed, Loading, Page } from '../customer-page';
import { AppText, Banner, Button, ScreenMessage } from '../ui';
import type { DeletionViewProps } from './DeletionPages';
import { OutdatedStatus } from './DeletionMessages';
import { pendingText } from './deletion-text';

/** CUS-05-076, *Delete account*: what a request means and what the customer still has. It sends nothing. */
export function DeleteAccountPage({ verification, progress, ...view }: DeletionViewProps) {
  const { flow, state, ui } = view;
  const { deletion } = state;
  const status = deletion.status === 'ready' ? deletion.value : null;
  const proved = status !== null && isProved(status);
  // Without a linked method, or with an API that knows no proof yet, only a new sign-in helps.
  const possible = proved || (status?.verification?.methods.length ?? 0) > 0;
  const pending = status && pendingText(ui.locale, status.pending);
  const notRecorded = state.held.some(({ name, notRecorded }) => name === 'deletion' && notRecorded);
  return (
    <Page
      {...view}
      title={ui.text('privacy.delete')}
      notice={null}
      actions={
        status && (
          <>
            {possible && (
              <Button
                label={ui.text(proved ? 'deletion.continue' : 'deletion.verifyIdentity')}
                disabled={!isCurrent(deletion)}
                onPress={verification.begin}
              />
            )}
            <Button variant="secondary" label={ui.text('common.cancel')} onPress={flow.back} />
          </>
        )
      }
    >
      {deletion.status === 'loading' && <Loading ui={ui} label="signIn.loading" />}
      {deletion.status === 'error' && (
        <Failed ui={ui} error={deletion.error} onRetry={() => void flow.checkDeletion()} />
      )}
      {status && (
        <>
          <OutdatedStatus {...view} />
          {progress.cancelled && (
            <ScreenMessage>
              <Banner alert tone="info" message={ui.text('deletion.verify.cancelled')} />
            </ScreenMessage>
          )}
          {notRecorded && !progress.cancelled && (
            <Banner tone="info" message={ui.text('deletion.submit.notRecorded')} />
          )}
          <AppText tone="muted">{ui.text('deletion.intro')}</AppText>
          <AppText tone="muted">{ui.text('deletion.keeps')}</AppText>
          {pending && <Banner tone="info" message={pending} />}
          {!possible && <Banner tone="warning" message={ui.text('deletion.reauth')} />}
        </>
      )}
    </Page>
  );
}
