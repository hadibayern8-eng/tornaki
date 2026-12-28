import { Image, StyleSheet, Text, View } from 'react-native';
// Flags and their licence: apps/mobile/assets/auth/README.md.
import AE from '../../assets/auth/ae.png';
import LB from '../../assets/auth/lb.png';
import { Icon } from '../ui';
import { size } from '../ui/theme';
import type { PhoneCountry } from './countries';

/** The two flags revision 02 supplies. Every other one is the phone's own character for it. */
const DRAWN: Partial<Record<PhoneCountry, typeof LB>> = { LB, AE };

/** The regional indicators of a country's ISO code, which phones draw as its flag. */
const flagCharacter = (country: PhoneCountry) =>
  String.fromCodePoint(...[...country].map((letter) => 0x1f1a5 + letter.charCodeAt(0)));

/** The flag of a country, or a compass where none is certain. The text beside it names it. */
export function Flag({ country }: { country: PhoneCountry | null }) {
  const drawn = country && DRAWN[country];
  return (
    <View style={styles.frame} accessible={false} importantForAccessibility="no-hide-descendants">
      {country === null ? (
        <Icon name="discover" />
      ) : drawn ? (
        <Image source={drawn} resizeMode="cover" style={styles.flag} testID={`flag-${country}`} />
      ) : (
        <Text allowFontScaling={false} style={styles.character} testID={`flag-${country}`}>
          {flagCharacter(country)}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: size.entry.flag,
    height: size.entry.flag,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flag: { width: size.entry.flag, height: size.entry.flag, borderRadius: size.entry.flag / 2 },
  // Shown whole, as wide as the round ones: cut round, many flags lose what tells them apart.
  character: {
    width: 2 * size.entry.flag,
    textAlign: 'center',
    fontSize: size.entry.flagCharacter,
    lineHeight: size.entry.flagCharacter * 1.2,
  },
});
