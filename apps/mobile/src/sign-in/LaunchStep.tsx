import { Image, StyleSheet, View } from 'react-native';
import { t } from '@tornaki/i18n';
// The approved stacked lockup for in-app launch art, byte for byte (docs/brand/README.md#mobile-runtime-files).
import LOCKUP from '../../assets/brand/launch-primary.png';
import { color, size } from '../ui/theme';

/**
 * CUS-01-001: the logo while the app finds out its language and who is signed in. Without words, which would
 * be in a language not known yet, and without a button: the app goes on by itself.
 */
export function LaunchStep() {
  return (
    <View style={styles.page}>
      <View style={styles.above} />
      <Image
        source={LOCKUP}
        accessible
        accessibilityRole="image"
        // The name is the same in both languages.
        accessibilityLabel={t('en', 'brand.name')}
        accessibilityState={{ busy: true }}
        resizeMode="contain"
        style={size.logo.launch}
      />
      <View style={styles.below} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: 'center', backgroundColor: color['surface.public'] },
  // The logo stands a little above the middle, as drawn.
  above: { flex: 260 },
  below: { flex: 409 },
});
