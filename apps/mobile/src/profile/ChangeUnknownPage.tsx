import { CustomerScreen } from '../AppScreen';
import { failureText } from '../failure-text';
import { AppText, Banner, Button, ScreenMessage } from '../ui';
import type { MethodsPageProps } from './AccountAccessPages';
import { providerName } from './MethodsMessages';
import type { MethodChange } from './methods-flow';

/**
 * A change was sent and nobody knows whether it was made. Neither is claimed, and it cannot be sent again from here:
 * the page only asks the server for the methods, which changes nothing and settles it.
 */
export function ChangeUnknownPage({
  ui,
  flow,
  access,
  change,
  onBack,
}: MethodsPageProps & { change: MethodChange }) {
  const reading = access.status === 'loading' || (access.status === 'ready' && access.reading === true);
  const failure = access.status === 'failed' ? access.error : access.status === 'ready' && access.stale;
  return (
    <CustomerScreen
      locale={ui.locale}
      title={ui.text('profile.access')}
      back={{ onPress: onBack }}
      actions={
        <Button
          label={ui.text('methods.unknown.check')}
          busy={reading}
          busyLabel={ui.text('access.loading')}
          onPress={() => void flow.refresh()}
        />
      }
    >
      <ScreenMessage about={access}>
        <Banner
          tone="error"
          message={ui.text(`methods.unknown.${change.operation}`, {
            provider: providerName(ui, change.method),
          })}
        />
      </ScreenMessage>
      {failure && <AppText tone="muted">{failureText(ui.locale, failure)}</AppText>}
    </CustomerScreen>
  );
}
