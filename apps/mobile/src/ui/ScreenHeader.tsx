import type { ReactNode } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
// The approved in-app header artwork, byte for byte (docs/brand/README.md#mobile-runtime-files).
import LOGO from '../../assets/brand/header-primary.png';
import { useBack, type BackAction } from './back';
import { Icon } from './Icon';
import { color, focusRing, radius, size, space } from './theme';
import { useFocus } from './use-focus';

interface ScreenHeaderProps {
  /** The accessible name of Logo A. The artwork is never mirrored or scaled with the text. */
  logoLabel: string;
  /**
   * With a way back the logo is centered; on a first screen it leads the row. Android's own Back does
   * the same as this control, and nothing while it is disabled; `hint` then says why.
   */
  back?: BackAction & { label: string; hint?: string };
  /** A control at the end of the row. */
  trailing?: ReactNode;
}

/** The row under the status bar (components C04 and C05). */
export function ScreenHeader({ logoLabel, back, trailing }: ScreenHeaderProps) {
  const goBack = useBack(back);
  const logo = (
    <Image
      source={LOGO}
      accessible
      accessibilityRole="image"
      accessibilityLabel={logoLabel}
      resizeMode="contain"
      style={back ? size.logo.centred : [size.logo.leading, styles.leading]}
    />
  );
  return (
    <View style={styles.row}>
      {back ? (
        <>
          <View style={styles.side}>
            <BackControl {...back} onPress={goBack} />
          </View>
          {logo}
          <View style={[styles.side, styles.end]}>{trailing}</View>
        </>
      ) : (
        <>
          {logo}
          {trailing}
        </>
      )}
    </View>
  );
}

function BackControl({ label, hint, onPress, disabled = false }: NonNullable<ScreenHeaderProps['back']>) {
  const { focused, focusHandlers } = useFocus();
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      accessibilityHint={disabled ? hint : undefined}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.control, pressed && styles.pressed, focused && focusRing]}
    >
      <Icon
        name="arrow"
        back
        size={size.icon.header}
        tint={disabled ? color['control.disabled.text'] : color['icon.default']}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: size.header,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingEnd: space[1],
  },
  leading: { marginStart: space[4] },
  side: { flex: 1, flexDirection: 'row' },
  end: { justifyContent: 'flex-end' },
  control: {
    width: size.header,
    height: size.header,
    marginStart: space[2],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.large,
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
});
