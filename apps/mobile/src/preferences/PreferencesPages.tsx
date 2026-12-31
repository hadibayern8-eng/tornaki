import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import type { Ui } from '../customer-page';
import type { NotificationAdapter } from '../notifications';
import type { PreferencesFlow } from '../preferences-flow';
import { BrandListScreen } from './BrandListScreen';
import { BrandScreen } from './BrandScreen';
import { DeviceNotificationsScreen } from './DeviceNotificationsScreen';

/**
 * *Messages from shops* and the pages opened from it (decision 80). Which one is shown, and where Back leads, the flow
 * decides; it outlives these pages for the whole session, with a change nobody confirmed. Read at each visit and after a
 * return from the background. The list stays in place under the others, so Back shows it where it was scrolled to.
 */
export function PreferencesPages({
  ui,
  flow,
  notifications,
  onBack,
}: {
  ui: Ui;
  flow: PreferencesFlow;
  notifications: NotificationAdapter;
  /** From the list, to Profile. */
  onBack: () => void;
}) {
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  // With the page itself, not after it: no press can come between the two (decision 80A, C5-04).
  useLayoutEffect(() => {
    flow.present(ui.locale);
    return () => flow.present(null);
  }, [flow, ui.locale]);
  useEffect(() => {
    void flow.open();
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void flow.refresh();
    });
    return () => {
      subscription.remove();
      flow.leave();
    };
  }, [flow]);

  const back = () => {
    if (!flow.back()) onBack();
  };
  const { page } = state;
  const shared = { ui, flow, state, onBack: back };
  const brand = page.kind === 'brand' && state.brands.find(({ brandId }) => brandId === page.brandId);
  const over = brand ? (
    <BrandScreen {...shared} brand={brand} key={brand.brandId} />
  ) : (
    page.kind === 'device' && (
      <DeviceNotificationsScreen ui={ui} notifications={notifications} onBack={back} />
    )
  );
  return (
    <View style={styles.fill}>
      <View
        style={StyleSheet.absoluteFill}
        pointerEvents={over ? 'none' : 'auto'}
        accessibilityElementsHidden={Boolean(over)}
        importantForAccessibility={over ? 'no-hide-descendants' : 'auto'}
      >
        <BrandListScreen {...shared} front={!over} />
      </View>
      {over && <View style={StyleSheet.absoluteFill}>{over}</View>}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
