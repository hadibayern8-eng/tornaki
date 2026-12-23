import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { t, type Locale } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { CashierTiles } from './CashierTiles';
import type { CheckoutCall } from './checkout-flow';
import { CustomerHome } from './CustomerHome';
import { DeviceReporter } from './DeviceReporter';
import { describeError } from './error-info';
import { createHomeFlow } from './home-flow';
import { startAligned } from './text-direction';

/**
 * The signed-in area: the cashier panel for staff, the customer area for everyone else (home-flow.ts).
 * Mounted once per session by the sign-in screen, so another account never sees this one's screens.
 */
export function SignedInHome({ locale, call }: { locale: Locale; call: CheckoutCall }) {
  const [flow] = useState(() => createHomeFlow(call));
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  useEffect(() => {
    void flow.start();
    return flow.close;
  }, [flow]);
  if (state.kind === 'loading') return <ActivityIndicator color={roles['action.primary.background']} />;
  if (state.kind === 'error') {
    return (
      <View style={styles.stack}>
        <Text accessibilityRole="alert" style={[styles.alert, startAligned(locale)]}>
          {describeError(locale, state.error)}
        </Text>
        <Pressable accessibilityRole="button" onPress={() => void flow.start()} style={styles.secondary}>
          <Text style={styles.secondaryText}>{t(locale, 'signIn.retry')}</Text>
        </Pressable>
      </View>
    );
  }
  return state.kind === 'staff' ? (
    <CashierTiles locale={locale} call={call} />
  ) : (
    <>
      <DeviceReporter locale={locale} call={call} />
      <CustomerHome locale={locale} call={call} />
    </>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8, marginTop: 16 },
  alert: {
    color: roles['status.error.text'],
    backgroundColor: roles['status.error.background'],
    padding: 12,
    borderRadius: 8,
  },
  secondary: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: roles['action.secondary.border'],
  },
  secondaryText: { color: roles['action.secondary.border'], fontSize: 16, fontWeight: '600' },
});
