import { StyleSheet, View } from 'react-native';
import { PROVIDER_NAMES } from '../confirmation/ConfirmChoices';
import type { Provider } from '../confirmation/providers';
import type { Ui } from '../customer-page';
import { describeError } from '../error-info';
import { failureText } from '../failure-text';
import { Banner, Button, ErrorState, LoadingRows, ScreenMessage } from '../ui';
import { space } from '../ui/theme';
import type { MethodsPageProps } from './AccountAccessPages';

export const providerName = (ui: Ui, method: Provider) => ui.name(PROVIDER_NAMES[method]);

/** The methods could not be read again: what is shown may be out of date, and nothing can be changed on it. */
export function OutdatedMethods({ ui, flow, access }: MethodsPageProps) {
  if (access.status !== 'ready' || !access.stale) return null;
  const reason = describeError(ui.locale, access.stale);
  return (
    <ScreenMessage about={access.stale}>
      <View style={styles.stack}>
        <Banner alert tone="warning" message={ui.text('access.stale', { reason })} />
        <Button
          variant="secondary"
          label={ui.text('signIn.retry')}
          busy={access.reading === true}
          busyLabel={ui.text('signIn.loading')}
          onPress={() => void flow.refresh()}
        />
      </View>
    </ScreenMessage>
  );
}

/** What stands in the way of the change: its failure, or a confirmation that ended. `notMade` in its own words. */
export function ChangeProblem({ ui, state, notMade }: MethodsPageProps & { notMade: string }) {
  const { error, expired, operation } = state;
  if (operation === 'notMade' && !error)
    return (
      <ScreenMessage>
        <Banner alert tone="warning" message={notMade} />
      </ScreenMessage>
    );
  if (error)
    return (
      <ScreenMessage about={error}>
        <Banner tone="error" message={failureText(ui.locale, error)} />
      </ScreenMessage>
    );
  if (!expired) return null;
  return (
    <ScreenMessage>
      <Banner alert tone="warning" message={ui.text('methods.control.expired')} />
    </ScreenMessage>
  );
}

/** Whether the customer has to confirm first is being asked, or could not be. */
export function ProofProgress({ ui, flow, state: { proof } }: MethodsPageProps) {
  if (proof.status === 'loading') return <LoadingRows label={ui.text('signIn.loading')} rows={1} />;
  if (proof.status === 'ready') return null;
  return (
    <ErrorState
      message={failureText(ui.locale, proof.error)}
      retryLabel={ui.text('signIn.retry')}
      onRetry={() => void flow.readProof()}
    />
  );
}

const styles = StyleSheet.create({ stack: { gap: space[2] } });
