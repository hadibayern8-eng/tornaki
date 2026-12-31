import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText, Icon } from '../ui';
import type { IconName } from '../ui/icon-paths';
import { color, radius, size, space } from '../ui/theme';

/** The icon stands 30 from the row's edge and the words 56, as in ListRow. */
const START = space[4] + size.border + 1;

interface FactProps {
  icon: IconName;
  title: string;
  details?: string[];
  /** Set apart as something that was counted, in the tone of a success; its words say so too. */
  tone?: 'success';
  /** What can be done about it, under the words and apart from them for a screen reader. */
  children?: ReactNode;
}

/** A row of the design that only informs: no arrow, and nothing happens on a tap. */
export function Fact({ icon, title, details = [], tone, children }: FactProps) {
  return (
    <View style={[styles.card, tone && styles.success]}>
      <View accessible accessibilityLabel={[title, ...details].join(', ')} style={styles.fact}>
        <Icon name={icon} />
        <View style={styles.words}>
          <AppText variant="row">{title}</AppText>
          {details.map((detail, index) => (
            <AppText key={`${index}-${detail}`} variant="supporting" tone={tone ? 'primary' : 'muted'}>
              {detail}
            </AppText>
          ))}
        </View>
      </View>
      {children && <View style={styles.action}>{children}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: size.row,
    justifyContent: 'center',
    paddingStart: START,
    paddingEnd: space[3] + size.border + 1,
    paddingVertical: space[2],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  success: {
    backgroundColor: color['status.success.background'],
    borderColor: color['status.success.background'],
  },
  fact: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  words: { flex: 1 },
  // A link button brings its own room at the sides: its words then stand under the words above.
  action: { paddingStart: size.icon.row + space[4] - space[2] },
});
