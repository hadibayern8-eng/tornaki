import { useEffect, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, useWindowDimensions } from 'react-native';
import { clock } from '../collection-flow';
import type { CustomerFlow, RewardDetail } from '../customer-flow';
import type { Ui } from '../customer-page';
import { AppText } from '../ui';
import { color, size, space, typeStyle } from '../ui/theme';
import { dateOf } from './reward-text';
import { RewardTicket } from './RewardTicket';

/**
 * How sure the code is: usable, about to be replaced by one just asked for, or perhaps replaced already,
 * because the answer to that request never came (owner decision 68A, C2-02).
 */
export type CodeStanding = 'valid' | 'replacing' | 'doubtful';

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

/** The code and its countdown: the only part of the page that redraws every second. */
export function RunningCode({
  flow,
  code,
  standing,
  ui,
}: {
  flow: CustomerFlow;
  code: string;
  standing: CodeStanding;
  ui: Ui;
}) {
  const [, tick] = useState(0);
  const spacing = useCodeSpacing(code.length, ui);
  // At every whole second, and at the end: the flow then decides whether there still is a code to show.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      const left = flow.codeLeft() ?? 0;
      timer = setTimeout(
        () => {
          flow.checkCode();
          tick((value) => value + 1);
          next();
        },
        left > 0 ? Math.ceil(left % 1000) || 1000 : 1000,
      );
    };
    next();
    return () => clearTimeout(timer);
  }, [flow]);
  const seconds = Math.ceil((flow.codeLeft() ?? 0) / 1000);
  if (seconds === 0) return null;
  const spelled = { code: code.split('').join(' ') };
  const time = ui.ltr(clock(seconds));
  return (
    <>
      <AppText
        variant="ticketCode"
        center
        accessible
        accessibilityLabel={ui.text(
          standing === 'valid' ? 'reward.code.accessible' : 'pickup.code.earlier.accessible',
          spelled,
        )}
        // iOS also adds the space after the last character, which would push the code off the middle.
        style={[styles.code, { letterSpacing: spacing, paddingLeft: Platform.OS === 'ios' ? spacing : 0 }]}
      >
        {code}
      </AppText>
      <AppText variant="ticketLabel" center style={styles.text}>
        {standing === 'replacing'
          ? ui.text('pickup.code.replacing.label')
          : ui.text(standing === 'valid' ? 'reward.code.validFor' : 'pickup.code.doubt.left', { time })}
      </AppText>
    </>
  );
}

/** The ticket of a reward with a code: the running one, or what stands in its place. */
export function CodeTicket({
  reward,
  ui,
  children,
}: {
  reward: RewardDetail;
  ui: Ui;
  /** The running code, or a few words. */
  children: ReactNode;
}) {
  return (
    <RewardTicket reward={reward} ui={ui}>
      {typeof children === 'string' ? (
        <AppText variant="section" center style={styles.text}>
          {children}
        </AppText>
      ) : (
        children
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
