import type { DeletionStatus } from '@tornaki/domain/rewards';
import { CodePage } from '../confirmation/CodePage';
import { ConfirmButtons, LocalPeople } from '../confirmation/ConfirmChoices';
import { Page } from '../customer-page';
import { failureText } from '../failure-text';
import { AppText, Banner, Button, ScreenMessage } from '../ui';
import type { DeletionViewProps } from './DeletionPages';
import { OutdatedStatus } from './DeletionMessages';

interface VerifyPageProps extends DeletionViewProps {
  status: DeletionStatus;
  /** An earlier proof ended before the request was sent. */
  expired?: boolean;
}

/**
 * CUS-05-077, *Verify it's you*: only the sign-in methods the server names, that of this session first. Confirming
 * leads to the question and never sends the request.
 */
export function VerifyPage({ status, expired = false, ...pages }: VerifyPageProps) {
  const { verification, progress, ...view } = pages;
  const { flow, ui } = view;
  const { busy, error, cancelled } = progress;
  if (progress.view === 'code' && progress.code)
    return (
      <CodePage
        ui={ui}
        code={progress.code}
        progress={progress}
        confirmation={verification}
        note={ui.text('deletion.verify.nothingSent')}
        onBack={() => void verification.back()}
        onCancel={verification.cancel}
      />
    );
  const back = () => {
    if (!verification.back()) flow.back();
  };
  const choosing = progress.view === 'methods';
  const methods = status.verification?.methods ?? [];
  return (
    <Page
      {...view}
      title={ui.text(choosing ? 'deletion.verify.title' : 'signIn.local.title')}
      notice={null}
      onBack={back}
      actions={
        <>
          {choosing && (
            <ConfirmButtons ui={ui} methods={methods} busy={busy} onChoose={verification.choose} />
          )}
          <Button
            variant="secondary"
            label={ui.text('common.cancel')}
            onPress={choosing ? verification.cancel : back}
          />
        </>
      }
    >
      {choosing && <AppText tone="muted">{ui.text('deletion.verify.lead')}</AppText>}
      <OutdatedStatus {...view} />
      {expired && !error && !cancelled && (
        <ScreenMessage>
          <Banner alert tone="warning" message={ui.text('deletion.verify.expired')} />
        </ScreenMessage>
      )}
      {cancelled && (
        <ScreenMessage>
          <Banner alert tone="info" message={ui.text('deletion.verify.cancelled')} />
        </ScreenMessage>
      )}
      {error && (
        <ScreenMessage about={error}>
          <Banner tone="error" message={failureText(ui.locale, error)} />
        </ScreenMessage>
      )}
      {choosing && methods.length === 0 && <Banner tone="warning" message={ui.text('deletion.reauth')} />}
      {!choosing && (
        <LocalPeople
          ui={ui}
          people={progress.people}
          busy={busy !== null}
          onPick={(person) => void verification.confirmAs(person)}
        />
      )}
    </Page>
  );
}
