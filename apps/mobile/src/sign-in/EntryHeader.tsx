import type { ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { t } from '@tornaki/i18n';
// The approved standalone wordmark, byte for byte (docs/brand/README.md#mobile-runtime-files).
import WORDMARK from '../../assets/brand/wordmark-primary.png';
import { IconButton, useBack, useLocale } from '../ui';
import type { BackAction } from '../ui/back';
import { size, space } from '../ui/theme';

interface EntryHeaderProps {
  /** Android's own Back does the same as this control, and nothing while it is disabled. */
  back?: BackAction;
  /** A control at the end of the row. */
  trailing?: ReactNode;
}

/** The row under the status bar before the signed-in area: the wordmark, always in the middle (revision 02). */
export function EntryHeader({ back, trailing }: EntryHeaderProps) {
  const locale = useLocale();
  const goBack = useBack(back);
  return (
    <View style={styles.row}>
      <View style={styles.side}>
        {back && (
          <IconButton {...back} label={t(locale, 'signIn.cancel')} icon="next" back onPress={goBack} />
        )}
      </View>
      {/* Never mirrored, and never scaled with the text. */}
      <Image
        source={WORDMARK}
        accessible
        accessibilityRole="image"
        accessibilityLabel={t(locale, 'brand.name')}
        resizeMode="contain"
        style={size.entry.wordmark}
      />
      <View style={[styles.side, styles.end]}>{trailing}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: size.header, flexDirection: 'row', alignItems: 'center', paddingHorizontal: space[1] },
  side: { flex: 1, flexDirection: 'row' },
  end: { justifyContent: 'flex-end', paddingEnd: space[1] },
});
