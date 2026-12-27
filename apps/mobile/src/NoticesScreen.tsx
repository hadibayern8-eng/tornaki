import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { noticeReward } from './customer-flow';
import { ListFooter, Page, type ViewProps } from './customer-page';
import { AppText, Card, Icon } from './ui';
import { color, focusRing, radius, size, space } from './ui/theme';
import { useFocus } from './ui/use-focus';

/** The notices, newest first. One that says a reward can be collected opens it (owner decision 68). */
export function NoticesScreen({ flow, state, ui }: ViewProps) {
  const { notices } = state;
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('notices.title')}
      rows={{
        data: notices.items,
        keyOf: (notice) => notice.id,
        render: (notice) => {
          const text = (
            <>
              <AppText>
                {ui.text(`notice.${notice.kind as 'reward_ready'}`, {
                  // The reward's effective deadline, in the program's zone (P05-10).
                  date: notice.pickupUntil ? ui.date(notice.pickupUntil, notice.timeZone ?? undefined) : '',
                })}
              </AppText>
              <AppText variant="supporting" tone="muted">
                {ui.date(notice.deliveredAt)}
              </AppText>
            </>
          );
          if (!noticeReward(notice)) return <Card>{text}</Card>;
          return <OpensReward onPress={() => void flow.openNotice(notice)}>{text}</OpensReward>;
        },
        // P05-09: Try again reads the notices again (it did nothing before).
        footer: (
          <ListFooter
            ui={ui}
            list={notices}
            onMore={() => void flow.moreNotices()}
            onRetry={() => void flow.retryList('notices')}
          />
        ),
      }}
    >
      {notices.loaded && notices.items.length === 0 && <AppText>{ui.text('notices.empty')}</AppText>}
    </Page>
  );
}

function OpensReward({ onPress, children }: { onPress: () => void; children: ReactNode }) {
  const { focused, focusHandlers } = useFocus();
  return (
    <Pressable
      {...focusHandlers}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed, focused && focusRing]}
    >
      <View style={styles.text}>{children}</View>
      <Icon name="next" size={size.icon.chevron} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[4],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
  text: { flex: 1, gap: space[2] },
});
