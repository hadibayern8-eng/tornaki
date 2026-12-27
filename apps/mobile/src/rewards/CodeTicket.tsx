import { useEffect, useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions } from 'react-native';
import { clock, secondsLeft } from '../collection-flow';
import type { CustomerState, RewardDetail } from '../customer-flow';
import type { Ui } from '../customer-page';
import { AppText } from '../ui';
import { color, size, space, typeStyle } from '../ui/theme';
import { dateOf } from './reward-text';
import { RewardTicket } from './RewardTicket';

export type ShownCode = Extract<NonNullable<CustomerState['code']>, { code: string }>;

/** Seconds a code can still be shown: to its own end, and never past the reward's deadline. */
const codeLeft = ({ expiresAt, skewMs }: ShownCode, { deadline }: RewardDetail) =>
  Math.min(secondsLeft(expiresAt, skewMs), secondsLeft(deadline, skewMs));

/** Whether the code can still be shown; the screen is drawn again when it no longer can. */
export function useCodeRunning(shown: ShownCode | null, reward: RewardDetail | null): boolean {
  const [, tick] = useState(0);
  const left = shown && reward ? codeLeft(shown, reward) : 0;
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => tick((value) => value + 1), left * 1000);
    return () => clearTimeout(timer);
  });
  return left > 0;
}

/** A monospaced character is this wide, for each unit of its size. */
const ADVANCE = 0.6;

/** Room between the characters, as drawn, or less where the screen is small or the text large. */
function useCodeSpacing(length: number, ui: Ui): number {
  const { width, fontScale } = useWindowDimensions();
  const room = Math.min(width, size.maxContent) - 4 * space[4];
  const { fontSize = 0 } = typeStyle('ticketCode', ui.locale);
  const free = room / length - ADVANCE * fontSize * fontScale;
  // Android scales the spacing with the text.
  return Math.floor(Math.min(space[4], Math.max(space[1], free - 1))) / fontScale;
}

/** The ticket with its short code and countdown: the only part of the page that redraws every second. */
export function CodeTicket({ shown, reward, ui }: { shown: ShownCode; reward: RewardDetail; ui: Ui }) {
  const [, tick] = useState(0);
  const spacing = useCodeSpacing(shown.code.length, ui);
  const seconds = codeLeft(shown, reward);
  const running = seconds > 0;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return (
    <RewardTicket reward={reward} ui={ui}>
      {running ? (
        <>
          <AppText
            variant="ticketCode"
            center
            accessible
            accessibilityLabel={ui.text('reward.code.accessible', { code: shown.code.split('').join(' ') })}
            // iOS also adds the space after the last character, which would push the code off the middle.
            style={[
              styles.code,
              { letterSpacing: spacing, paddingLeft: Platform.OS === 'ios' ? spacing : 0 },
            ]}
          >
            {shown.code}
          </AppText>
          <AppText variant="ticketLabel" center style={styles.text}>
            {ui.text('reward.code.validFor', { time: ui.ltr(clock(seconds)) })}
          </AppText>
        </>
      ) : (
        <AppText variant="section" center style={styles.text}>
          {ui.text('pickup.code.expired')}
        </AppText>
      )}
      <AppText variant="ticketLabel" center style={styles.text}>
        {ui.text('pickup.until', dateOf(reward.deadline, reward, ui))}
      </AppText>
    </RewardTicket>
  );
}

const styles = StyleSheet.create({
  text: { color: color['reward.earned.text'] },
  code: { color: color['reward.earned.text'], writingDirection: 'ltr' },
});
