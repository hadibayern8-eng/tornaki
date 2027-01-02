import { StyleSheet, View } from 'react-native';
import type { CheckoutFlow, SaleCommand } from '../checkout-flow';
import type { Ui } from '../customer-ui';
import { AppText, Button, LoadingState, ScreenMessage } from '../ui';
import { color, radius, space } from '../ui/theme';

/** Why the sale is voided, asked before it is. */
export function VoidQuestion({
  flow,
  busy,
  ui,
  onKeep,
}: {
  flow: CheckoutFlow;
  busy: SaleCommand | null;
  ui: Ui;
  onKeep: () => void;
}) {
  const disabled = busy !== null;
  return (
    <ScreenMessage>
      <View style={styles.box}>
        <AppText variant="card" accessibilityRole="header">
          {ui.text('checkout.void.title')}
        </AppText>
        <AppText variant="supporting">{ui.text('checkout.void.body')}</AppText>
        <Button
          variant="danger"
          label={ui.text('checkout.void.paymentFailed')}
          disabled={disabled}
          onPress={() => void flow.voidSale('payment_failed')}
        />
        <Button
          variant="danger"
          label={ui.text('checkout.void.billCancelled')}
          disabled={disabled}
          onPress={() => void flow.voidSale('bill_cancelled')}
        />
        <Button
          variant="secondary"
          label={ui.text('checkout.void.keep')}
          disabled={disabled}
          onPress={onKeep}
        />
        {busy === 'void' && <LoadingState label={ui.text('signIn.loading')} />}
      </View>
    </ScreenMessage>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: space[2],
    padding: space[3],
    borderRadius: radius.medium,
    backgroundColor: color['status.error.background'],
  },
});
