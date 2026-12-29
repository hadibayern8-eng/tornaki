import type { DeletionStatus, EligibleMethod } from '@tornaki/domain/rewards';
import { isolateLtr } from '@tornaki/i18n';
import { Page } from '../customer-page';
import { AppText, Banner, Button, DeliberateButton, ListRow, ScreenMessage } from '../ui';
import type { DeletionViewProps } from './DeletionPages';
import { failureText } from './deletion-text';
import { OutdatedStatus } from './DeletionMessages';
import type { Provider } from './providers';
import { VerifyCodePage } from './VerifyCodePage';

const NAMES: Record<Provider, string> = { google: 'Google', apple: 'Apple', facebook: 'Facebook' };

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
  if (progress.view === 'code' && progress.code) return <VerifyCodePage {...pages} code={progress.code} />;
  const back = () => {
    if (!verification.back()) flow.back();
  };
  const choosing = progress.view === 'methods';
  const methods = status.verification?.methods ?? [];
  const label = (entry: EligibleMethod) =>
    entry.method === 'phone'
      ? ui.text('deletion.verify.phone', { number: isolateLtr(entry.maskedPhone) })
      : ui.text('deletion.verify.provider', { provider: ui.name(NAMES[entry.method]) });
  return (
    <Page
      {...view}
      title={ui.text(choosing ? 'deletion.verify.title' : 'signIn.local.title')}
      notice={null}
      onBack={back}
      actions={
        <>
          {choosing &&
            methods.map((entry, index) => (
              // It may stand where *Verify identity* was pressed, and a code costs a message.
              <DeliberateButton
                key={entry.method}
                variant={index === 0 ? 'primary' : 'secondary'}
                label={label(entry)}
                busy={busy === entry.method}
                busyLabel={ui.text('signIn.loading')}
                disabled={busy !== null && busy !== entry.method}
                onPress={() => void verification.choose(entry.method, ui.locale)}
              />
            ))}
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
        <>
          <Banner tone="info" message={ui.text('signIn.local.note')} />
          {progress.people.map((person) => (
            <ListRow
              key={person.id}
              icon="profile"
              title={person.displayName}
              disabled={busy !== null}
              onPress={() => void verification.confirmAs(person)}
            />
          ))}
        </>
      )}
    </Page>
  );
}
