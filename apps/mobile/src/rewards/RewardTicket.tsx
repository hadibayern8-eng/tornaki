import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';
import type { RewardDetail } from '../customer-flow';
import { rewardLine, type Ui } from '../customer-page';
import { AppText, Icon } from '../ui';
import { color, radius, size, space } from '../ui/theme';

const { ticket } = size;

/**
 * The ticket of an earned reward (CUS-05-050, 051, 054 to 056, 061 and 087): whose it is and what it
 * gives above the perforation, `children` under it. Pale once collected.
 */
export function RewardTicket({
  reward,
  ui,
  collected = false,
  children,
}: {
  reward: RewardDetail;
  ui: Ui;
  collected?: boolean;
  children: ReactNode;
}) {
  return (
    <View testID="reward-ticket" style={[styles.ticket, collected && styles.collected]}>
      <View style={styles.head}>
        <Icon name="gift" size={ticket.icon} tint={color['reward.earned.text']} />
        <View style={styles.names}>
          <AppText variant="ticketLabel" style={styles.text}>
            {reward.brand ?? reward.programName}
          </AppText>
          <AppText variant="ticketTitle" style={styles.text}>
            {rewardLine(reward, ui)}
          </AppText>
        </View>
      </View>
      <View style={styles.perforation}>
        <View style={[styles.notch, styles.start]} />
        <Svg style={styles.dashes} height={size.border}>
          <Line
            x1="0"
            y1={size.border / 2}
            x2="100%"
            y2={size.border / 2}
            stroke={color['action.primary.background']}
            strokeWidth={size.border}
            strokeDasharray={[ticket.dash, ticket.dash]}
          />
        </Svg>
        <View style={[styles.notch, styles.end]} />
      </View>
      <View style={styles.body}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  ticket: {
    borderRadius: radius.medium,
    overflow: 'hidden',
    backgroundColor: color['reward.earned.background'],
  },
  collected: { backgroundColor: color['reward.detail.background'] },
  head: {
    minHeight: ticket.head,
    flexDirection: 'row',
    alignItems: 'center',
    gap: ticket.text - ticket.edge - ticket.icon,
    paddingStart: ticket.edge,
    paddingEnd: space[4],
    paddingVertical: space[4],
  },
  names: { flex: 1 },
  text: { color: color['reward.earned.text'] },
  /** The two notches show the page behind the ticket; they take no height of their own. */
  perforation: {
    height: 2 * ticket.notch,
    marginVertical: -ticket.notch,
    justifyContent: 'center',
  },
  notch: {
    position: 'absolute',
    width: 2 * ticket.notch,
    height: 2 * ticket.notch,
    borderRadius: ticket.notch,
    backgroundColor: color['surface.public'],
  },
  start: { start: -ticket.notch },
  end: { end: -ticket.notch },
  dashes: { marginHorizontal: space[4] },
  body: { gap: space[4], paddingHorizontal: space[4], paddingVertical: space[5] },
});
