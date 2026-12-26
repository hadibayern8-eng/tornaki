import { StyleSheet, View } from 'react-native';
import type { Paged } from '../customer-flow';
import type { Ui } from '../customer-page';
import type { ErrorInfo } from '../error-info';
import { AppText, Banner, Button, ScreenMessage } from '../ui';
import { space } from '../ui/theme';

/**
 * What is shown was read before a read that failed (CUS-05-021, offline and error; owner decision 66A).
 * It stands over the old information with its way out, and comes into view at each failure, wherever the
 * customer had scrolled to.
 */
export function StaleWarning({
  ui,
  error,
  busy,
  onRetry,
}: {
  ui: Ui;
  error: ErrorInfo;
  busy: boolean;
  onRetry: () => void;
}) {
  const kind = error.code === 'network' ? 'card.stale.offline' : 'card.stale.error';
  return (
    <ScreenMessage about={error}>
      <View style={styles.stack}>
        <AppText variant="title" accessibilityRole="header">
          {ui.text(kind)}
        </AppText>
        <Banner tone="error" message={ui.text(`${kind}.body`)} />
        <Button
          label={ui.text('signIn.retry')}
          busy={busy}
          busyLabel={ui.text('wallet.loading')}
          onPress={onRetry}
        />
      </View>
    </ScreenMessage>
  );
}

/** A list as its end tells it: a failed refresh is told over the list, not under it. */
export const listEnd = <T,>(list: Paged<T>): Paged<T> =>
  list.stale ? { ...list, error: null, nextCursor: null, items: [] } : list;

const styles = StyleSheet.create({ stack: { gap: space[4] } });
