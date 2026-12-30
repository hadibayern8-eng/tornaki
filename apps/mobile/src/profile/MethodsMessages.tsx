import { StyleSheet, View } from 'react-native';
import { PROVIDER_NAMES } from '../confirmation/ConfirmChoices';
import type { Provider } from '../confirmation/providers';
import type { Ui } from '../customer-page';
import { describeError } from '../error-info';
import { failureText } from '../failure-text';
import { AppText, Banner, Button, ErrorState, LoadingRows, ScreenMessage } from '../ui';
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

/**
 * What stands in the way of the change: that nobody knows whether it was made (`unconfirmed`, in its own words, when it
 * can be sent again), its failure, or a confirmation that ended. While an earlier request for the same change is in
 * doubt, that is said with each of them, and nothing is called unchanged (decision 78B).
 */
export function ChangeProblem({
  ui,
  flow,
  state,
  access,
  unconfirmed,
}: MethodsPageProps & { unconfirmed: string }) {
  const { error, expired, operation } = state;
  const doubted = flow.doubted();
  const again = doubted && operation === 'retry';
  if (again && !error)
    return (
      // Said again after each check, also when the methods are the same.
      <ScreenMessage about={access}>
        <Banner alert tone="warning" message={unconfirmed} />
      </ScreenMessage>
    );
  if (error)
    return (
      <ScreenMessage about={error}>
        <View style={styles.stack}>
          <Banner tone="error" message={failureText(ui.locale, error)} />
          {doubted && <AppText>{again ? unconfirmed : ui.text('methods.control.doubt')}</AppText>}
        </View>
      </ScreenMessage>
    );
  if (!expired && !doubted) return null;
  const ended = doubted ? 'methods.control.expiredInDoubt' : 'methods.control.expired';
  return (
    <ScreenMessage>
      <Banner alert tone="warning" message={ui.text(expired ? ended : 'methods.control.doubt')} />
    </ScreenMessage>
  );
}

/** Read the methods again while a change is in doubt. It only reads, however often it is pressed. */
export function CheckAgain({ ui, flow, state, access }: MethodsPageProps) {
  if (state.operation !== 'retry' || !flow.doubted()) return null;
  return (
    <Button
      variant="secondary"
      label={ui.text('methods.unknown.check')}
      busy={access.status === 'ready' && access.reading === true}
      busyLabel={ui.text('access.loading')}
      onPress={() => void flow.refresh()}
    />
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
