import { StyleSheet, View } from 'react-native';
import type { ViewProps } from '../customer-page';
import { describeError } from '../error-info';
import { Banner, Button, ScreenMessage } from '../ui';
import { space } from '../ui/theme';

/** The status could not be read again: what is shown may be out of date, and nothing can be sent on it. */
export function OutdatedStatus({ flow, state, ui }: ViewProps) {
  const { deletion } = state;
  if (!deletion.stale) return null;
  const reason = describeError(ui.locale, deletion.stale);
  return (
    <ScreenMessage about={deletion.stale}>
      <View style={styles.stack}>
        <Banner alert tone="warning" message={ui.text('access.stale', { reason })} />
        <Button
          variant="secondary"
          label={ui.text('signIn.retry')}
          busy={deletion.reading === true}
          busyLabel={ui.text('signIn.loading')}
          onPress={() => void flow.checkDeletion()}
        />
      </View>
    </ScreenMessage>
  );
}

const styles = StyleSheet.create({ stack: { gap: space[2] } });
