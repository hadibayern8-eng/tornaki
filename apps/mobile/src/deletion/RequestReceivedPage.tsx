import { StyleSheet, View } from 'react-native';
import type { DeletionStatus } from '@tornaki/domain/rewards';
import { Page, type ViewProps } from '../customer-page';
import { AppText, Card, DeliberateButton, Emblem, Icon } from '../ui';
import { space } from '../ui/theme';
import { OutdatedStatus } from './DeletionMessages';

/**
 * CUS-05-079, *Request received*: the reference and the time as the server holds them, whichever device sent the
 * request. The customer stays signed in, and everything goes on as before.
 */
export function RequestReceivedPage({
  request,
  fromNotice = false,
  ...view
}: ViewProps & {
  request: NonNullable<DeletionStatus['request']>;
  /** Opened from its notice: Back leads there, and there is no other way out. */
  fromNotice?: boolean;
}) {
  const { flow, ui } = view;
  const reference = ui.ltr(request.reference);
  const received = ui.date(request.receivedAt);
  return (
    <Page
      {...view}
      title={ui.text('deletion.done.title')}
      notice={null}
      actions={
        // It stands where *Submit request* was pressed: a press too many must not take the receipt away.
        !fromNotice && (
          <DeliberateButton label={ui.text('deletion.done.back')} onPress={() => flow.selectTab('profile')} />
        )
      }
    >
      <OutdatedStatus {...view} />
      <AppText tone="muted" accessibilityLiveRegion="polite">
        {ui.text('deletion.done.lead')}
      </AppText>
      <Card>
        <View accessible accessibilityLabel={`${reference}, ${received}`} style={styles.receipt}>
          <Icon name="receipt" />
          <View style={styles.words}>
            <AppText variant="row">{reference}</AppText>
            <AppText variant="supporting" tone="muted">
              {received}
            </AppText>
          </View>
        </View>
      </Card>
      <View style={styles.emblem}>
        <Emblem />
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  receipt: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  words: { flex: 1 },
  emblem: { alignItems: 'center', paddingTop: space[2] },
});
