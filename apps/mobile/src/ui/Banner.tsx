import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Icon } from './Icon';
import type { IconName } from './icon-paths';
import { color, radius, size, space } from './theme';

type Tone = 'error' | 'warning' | 'info' | 'success';

const LOOKS: Record<Tone, { icon: IconName; text: string; background: string }> = {
  error: {
    icon: 'bell',
    text: color['status.error.text'],
    background: color['status.error.background'],
  },
  warning: {
    icon: 'bell',
    text: color['status.warning.text'],
    background: color['status.warning.background'],
  },
  info: {
    icon: 'clock',
    text: color['status.info.text'],
    background: color['status.info.background'],
  },
  success: {
    icon: 'check',
    text: color['status.success.text'],
    background: color['status.success.background'],
  },
};

interface BannerProps {
  tone: Tone;
  message: string;
  /** Instead of the icon of the tone. */
  icon?: IconName;
  /** Read out at once. Errors always are; a notice that needs attention asks for it. */
  alert?: boolean;
}

/** A message under the title (components C48, C57 and C68). The words carry it, not the color. */
export function Banner({ tone, message, icon = LOOKS[tone].icon, alert = tone === 'error' }: BannerProps) {
  const look = LOOKS[tone];
  return (
    <View style={[styles.banner, { backgroundColor: look.background }]}>
      <View style={styles.icon}>
        <Icon name={icon} size={size.icon.banner} tint={look.text} />
      </View>
      <AppText
        accessibilityRole={alert ? 'alert' : undefined}
        accessibilityLiveRegion={alert ? 'assertive' : 'polite'}
        style={[styles.text, { color: look.text }]}
      >
        {message}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    gap: space[3],
    paddingHorizontal: space[4],
    paddingVertical: space[4],
    borderRadius: radius.medium,
  },
  icon: { paddingTop: 1 },
  text: { flex: 1 },
});
