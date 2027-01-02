import { createContext, useContext } from 'react';
import { StyleSheet, View } from 'react-native';
import { t, type Locale } from '@tornaki/i18n';
import type { StaffRole } from '../cashier-flow';
import { AppText, Icon } from '../ui';
import { color, radius, size, space } from '../ui/theme';

/** Where a member of staff is working, as the server named it. */
export interface Place {
  shop: string;
  /** Null when the server did not say: then no role is shown. */
  role: StaffRole | null;
}

const PlaceContext = createContext<Place | null>(null);
export const PlaceProvider = PlaceContext.Provider;
export const usePlace = () => useContext(PlaceContext);

/** The shop, on every page of the till, in plum: a sale entered at the wrong shop is easily seen. */
export function ShopBar({ locale, place, who }: { locale: Locale; place: Place; who: string | null }) {
  return (
    <View style={styles.bar}>
      <Icon name="store" tint={color['action.primary.text']} />
      <View style={styles.text}>
        <AppText variant="row" style={styles.light}>
          {place.shop}
        </AppText>
        {who !== null && (
          <AppText variant="caption" style={styles.light}>
            {who}
          </AppText>
        )}
      </View>
      {place.role && (
        <AppText variant="status" style={styles.light}>
          {t(locale, `staff.role.${place.role}`)}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: size.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingHorizontal: space[4],
    paddingVertical: space[2],
    borderRadius: radius.medium,
    backgroundColor: color['action.primary.background'],
  },
  text: { flex: 1 },
  light: { color: color['action.primary.text'] },
});
