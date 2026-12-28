import { Image, StyleSheet, View } from 'react-native';
// Flags and their licence: apps/mobile/assets/auth/README.md.
import AE from '../../assets/auth/ae.png';
import LB from '../../assets/auth/lb.png';
import { Icon } from '../ui';
import { size } from '../ui/theme';
import type { PhoneCountry } from './countries';

const FLAGS = { LB, AE } as const;

/** The round flag of a country, or the sign of a choice where none is chosen. The text beside it names it. */
export function Flag({ country }: { country: PhoneCountry }) {
  return (
    <View style={styles.circle} accessible={false} importantForAccessibility="no-hide-descendants">
      {country === 'other' ? (
        <Icon name="down" />
      ) : (
        <Image source={FLAGS[country]} resizeMode="cover" style={styles.flag} testID={`flag-${country}`} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    width: size.entry.flag,
    height: size.entry.flag,
    borderRadius: size.entry.flag / 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  flag: { width: size.entry.flag, height: size.entry.flag },
});
