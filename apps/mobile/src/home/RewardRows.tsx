import { StyleSheet, View } from 'react-native';
import { rewardLine, type Ui } from '../customer-ui';
import { ListRow } from '../ui';
import { space } from '../ui/theme';
import type { HomeReward } from './home-content';

/** How a reward stands, in the words of the wallet where it has them. Only a ready one is called ready. */
export function standingText({ reward, standing }: HomeReward, ui: Ui): string {
  if (standing === 'question') return ui.text('card.reward.review');
  if (standing === 'paused') return ui.text('card.reward.paused');
  return ui.text(`home.reward.${standing}`, { date: ui.moment(reward.deadline, reward.timeZone) });
}

/** The rewards that come first, each opening its own page (owner decision 87, C8-D03). */
export function RewardRows({
  rewards,
  ui,
  onOpen,
}: {
  rewards: HomeReward[];
  ui: Ui;
  onOpen: (rewardId: string) => void;
}) {
  if (rewards.length === 0) return null;
  return (
    <View style={styles.rows}>
      {rewards.map((row) => {
        const { reward, standing, brand } = row;
        const ready = standing === 'ready' || standing === 'today';
        return (
          <ListRow
            key={reward.id}
            icon="gift"
            earned={ready}
            title={rewardLine(reward, ui)}
            supporting={ui.name(brand ?? reward.programName)}
            status={standingText(row, ui)}
            attention={standing === 'question'}
            onPress={() => onOpen(reward.id)}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({ rows: { gap: space[2] } });
