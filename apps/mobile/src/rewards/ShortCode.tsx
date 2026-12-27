import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { roles } from '@tornaki/tokens';
import { clock, secondsLeft } from '../collection-flow';
import type { Ui } from '../customer-page';

/** The short code and its countdown: the only part of the customer's area that redraws every second. */
export function ShortCode({
  shown,
  ui,
}: {
  shown: { code: string; expiresAt: string; skewMs: number };
  ui: Ui;
}) {
  const [, tick] = useState(0);
  const seconds = secondsLeft(shown.expiresAt, shown.skewMs);
  const running = seconds > 0;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!running)
    return <Text style={[styles.alert, styles.warning, ui.align]}>{ui.text('reward.code.expired')}</Text>;
  return (
    <>
      <Text accessibilityRole="header" style={[styles.subtitle, ui.align]}>
        {ui.text('reward.code.title')}
      </Text>
      <Text
        accessible
        accessibilityLabel={ui.text('reward.code.accessible', { code: shown.code.split('').join(' ') })}
        style={styles.code}
      >
        {shown.code}
      </Text>
      <Text style={[styles.muted, styles.center]}>
        {ui.text('reward.code.validFor', { time: ui.ltr(clock(seconds)) })}
      </Text>
      <Text style={[styles.body, ui.align]}>{ui.text('reward.code.next')}</Text>
    </>
  );
}

const styles = StyleSheet.create({
  subtitle: { fontSize: 17, fontWeight: '700', color: roles['text.primary'] },
  body: { fontSize: 15, color: roles['text.primary'] },
  muted: { fontSize: 14, color: roles['text.muted'] },
  center: { textAlign: 'center' },
  code: {
    fontSize: 40,
    fontWeight: '700',
    letterSpacing: 10,
    textAlign: 'center',
    writingDirection: 'ltr',
    color: roles['text.primary'],
  },
  alert: { borderRadius: 8, padding: 12, fontSize: 15 },
  warning: { color: roles['status.warning.text'], backgroundColor: roles['status.warning.background'] },
});
