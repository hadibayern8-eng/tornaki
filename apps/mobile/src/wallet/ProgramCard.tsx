import { Pressable, StyleSheet, View } from 'react-native';
import type { ProgramCardView, RewardSummary } from '../customer-flow';
import type { Ui } from '../customer-page';
import { AppText, Icon } from '../ui';
import { color, focusRing, radius, size, space } from '../ui/theme';
import { useFocus } from '../ui/use-focus';
import { emblemIcon, progressText, ruleText, statusText } from './program-text';
import { Progress } from './Progress';

interface ProgramCardProps {
  program: ProgramCardView;
  reward?: RewardSummary;
  ui: Ui;
  /** Instead of the reward's name alone: how much is left for it. Only while the card can earn. */
  lead?: string;
  /** Opens the program; absent on the program's own page. */
  onPress?: () => void;
}

/**
 * One loyalty card (CUS-05-021 and 023 to 025): item stamps, visits or spend points. The whole card is one
 * target and one sentence for a screen reader.
 */
export function ProgramCard({ program, reward, ui, lead, onPress }: ProgramCardProps) {
  const { focused, focusHandlers } = useFocus();
  const progress = progressText(program, ui);
  const rule = program.earning && ruleText(program.earning, ui);
  const promise = lead ?? ui.text('card.reward', { reward: ui.name(program.reward) });
  const status = statusText(program, reward, ui);
  return (
    <Pressable
      {...focusHandlers}
      accessible
      accessibilityRole={onPress && 'button'}
      accessibilityLabel={[program.name, program.brand, progress, rule, promise, status]
        .filter(Boolean)
        .join(ui.locale === 'ar' ? '، ' : ', ')}
      accessibilityHint={onPress && ui.text('card.open')}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed, focused && focusRing]}
    >
      <View style={styles.head}>
        <Icon name={emblemIcon(program.emblem)} />
        <View style={styles.names}>
          <AppText variant="card">{program.name}</AppText>
          <AppText variant="supporting" tone="muted">
            {program.brand}
          </AppText>
        </View>
        {onPress && <Icon name="next" size={size.icon.chevron} />}
      </View>
      <View style={styles.line}>
        <AppText variant="row" tone="brand">
          {progress}
        </AppText>
        {rule && (
          <AppText variant="caption" tone="muted" style={styles.rule}>
            {rule}
          </AppText>
        )}
      </View>
      <Progress
        balance={program.balance}
        threshold={program.threshold}
        stamps={program.earning?.mechanic === 'stamps'}
      />
      <View>
        <AppText variant="supporting">{promise}</AppText>
        <AppText variant="supporting" tone="muted">
          {status}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space[3],
    paddingVertical: space[4],
    paddingHorizontal: space[4] + size.border + 1,
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  names: { flex: 1 },
  /** The rule moves under the progress when both do not fit on one line. */
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space[3],
  },
  rule: { flexShrink: 1 },
});
