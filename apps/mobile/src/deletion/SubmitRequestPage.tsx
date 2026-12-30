import { isCurrent } from '../customer-flow';
import { Page } from '../customer-page';
import { failureText } from '../failure-text';
import { AppText, Banner, Button, DeliberateButton, ScreenMessage } from '../ui';
import type { DeletionViewProps } from './DeletionPages';
import { OutdatedStatus } from './DeletionMessages';

/**
 * CUS-05-078, *Submit deletion request?*: the only page that sends. It may appear where the button before it was
 * pressed, so a gesture that began before does nothing. While nobody knows whether a request was recorded, the page
 * can only ask the server, and that sends nothing (C4-F11).
 */
export function SubmitRequestPage({ verification, progress: _progress, ...view }: DeletionViewProps) {
  const { flow, state, ui } = view;
  const { deletion } = state;
  const sending = state.busy === 'deletion';
  const doubt = state.uncertain === 'deletion';
  const reading = deletion.status === 'loading' || deletion.reading === true;
  const notRecorded = state.held.some(({ name, notRecorded }) => name === 'deletion' && notRecorded);
  const back = () => {
    if (sending || doubt || !verification.back()) flow.back();
  };
  return (
    <Page
      {...view}
      title={ui.text('deletion.submit.title')}
      notice={null}
      onBack={back}
      actions={
        doubt ? (
          <Button
            label={ui.text('deletion.submit.check')}
            busy={reading}
            busyLabel={ui.text('signIn.loading')}
            onPress={() => void flow.checkDeletion()}
          />
        ) : (
          <>
            <DeliberateButton
              // A failure answered makes it a new question: a press meant for the last one does not answer it.
              key={notRecorded || state.error ? 'again' : 'first'}
              variant="danger"
              label={ui.text('deletion.submit.send')}
              disabled={!sending && !isCurrent(deletion)}
              busy={sending}
              busyLabel={ui.text('signIn.loading')}
              onPress={() => void flow.requestDeletion()}
            />
            <Button
              variant="secondary"
              label={ui.text('common.cancel')}
              disabled={sending}
              onPress={verification.cancel}
            />
          </>
        )
      }
    >
      {doubt ? (
        <ScreenMessage about={deletion}>
          <Banner tone="error" message={ui.text('deletion.submit.uncertain')} />
        </ScreenMessage>
      ) : (
        <>
          <OutdatedStatus {...view} />
          {state.error && !sending && (
            <ScreenMessage about={state.error}>
              <Banner tone="error" message={failureText(ui.locale, state.error)} />
            </ScreenMessage>
          )}
          {notRecorded && !state.error && (
            <ScreenMessage>
              <Banner alert tone="warning" message={ui.text('deletion.submit.notRecorded')} />
            </ScreenMessage>
          )}
        </>
      )}
      {/* What a press would do. In doubt it may have been done already. */}
      {!doubt && <Banner tone="info" message={ui.text('deletion.submit.lead')} />}
      {doubt && deletion.stale && <AppText tone="muted">{failureText(ui.locale, deletion.stale)}</AppText>}
    </Page>
  );
}
