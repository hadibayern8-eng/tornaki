import { Pressable, StyleSheet, View } from 'react-native';
import type { Cards, ProgramCardView, RewardSummary } from '../customer-flow';
import { ListFooter, Page, rewardLine, type Ui, type ViewProps } from '../customer-page';
import { describeError } from '../error-info';
import { AppText, Banner, Button, EmptyState, IconButton, ListRow, LoadingRows } from '../ui';
import { color, radius, size, space } from '../ui/theme';
import { ProgramCard } from './ProgramCard';
import { rewardStatus } from './program-text';

type Row =
  | { key: string; heading: string }
  | { key: string; program: ProgramCardView; reward?: RewardSummary }
  | { key: string; ready: RewardSummary };

const REWARD_GROUPS: RewardSummary['state'][] = ['available', 'paused', 'collected', 'expired'];

/** The cards, then the rewards by state: a reward ready to collect stays one step away. */
function rowsOf({ items, rewards }: Cards, ui: Ui): Row[] {
  const byProgram = new Map(rewards.map((reward) => [reward.programId, reward]));
  return [
    ...items.map((program) => ({
      key: `program:${program.id}`,
      program,
      reward: byProgram.get(program.id),
    })),
    ...REWARD_GROUPS.flatMap((group) => {
      const own = rewards.filter((reward) => reward.state === group);
      if (own.length === 0) return [];
      return [
        { key: group, heading: ui.text(`wallet.rewards.${group}`) },
        ...own.map((ready) => ({ key: `reward:${ready.id}`, ready })),
      ];
    }),
  ];
}

function State({ title, tone, message }: { title: string; tone: 'info' | 'error'; message: string }) {
  return (
    <>
      <AppText variant="title" accessibilityRole="header">
        {title}
      </AppText>
      <Banner tone={tone} message={message} />
    </>
  );
}

/** The customer's active loyalty cards (CUS-05-021): the first screen of the app until Home exists. */
export function WalletScreen({ flow, state, ui }: ViewProps) {
  const { wallet } = state;
  const page = {
    flow,
    state,
    ui,
    title: ui.text('card.title'),
    heading: 'display' as const,
    trailing: <IconButton icon="clock" label={ui.text('customer.tab.history')} onPress={flow.openHistory} />,
  };
  const retry = (
    <Button
      label={ui.text('signIn.retry')}
      busy={wallet.loading}
      busyLabel={ui.text('wallet.loading')}
      onPress={() => void flow.retryList('wallet')}
    />
  );
  const past = (
    <ListRow
      tinted
      icon="gift"
      title={ui.text('card.past')}
      supporting={ui.text('card.past.body')}
      onPress={() => void flow.openPast()}
    />
  );
  if (!wallet.loaded)
    return wallet.error ? (
      <Page {...page} actions={retry}>
        <State
          title={ui.text('card.failed.title')}
          tone="error"
          message={describeError(ui.locale, wallet.error)}
        />
      </Page>
    ) : (
      <Page {...page}>
        <State title={ui.text('card.loading.title')} tone="info" message={ui.text('card.loading.body')} />
        <LoadingRows label={ui.text('wallet.loading')} rows={3} />
      </Page>
    );
  const offline = wallet.error?.code === 'network';
  const rows = rowsOf(wallet, ui);
  return (
    <Page
      {...page}
      rows={{
        data: rows,
        keyOf: (row) => row.key,
        render: (row) => {
          if ('heading' in row)
            return (
              <AppText variant="row" tone="brand" accessibilityRole="header" style={styles.group}>
                {row.heading}
              </AppText>
            );
          if ('program' in row)
            return (
              <ProgramCard
                program={row.program}
                reward={row.reward}
                ui={ui}
                onPress={() => void flow.openProgram(row.program.id)}
              />
            );
          return (
            <ReadyReward reward={row.ready} ui={ui} onPress={() => void flow.openReward(row.ready.id)} />
          );
        },
        footer: (
          <View style={styles.footer}>
            <ListFooter
              ui={ui}
              // A failed refresh is told at the top, over the cards it concerns.
              list={wallet.stale ? { ...wallet, error: null, nextCursor: null, items: [] } : wallet}
              onMore={() => void flow.moreWallet()}
              onRetry={() => void flow.retryList('wallet')}
            />
            {past}
            <AppText variant="caption" tone="muted">
              {ui.text('wallet.note')}
            </AppText>
          </View>
        ),
      }}
      actions={
        wallet.stale ? (
          retry
        ) : (
          <Button
            variant="secondary"
            label={ui.text('wallet.refresh')}
            busy={wallet.loading}
            busyLabel={ui.text('wallet.loading')}
            onPress={() => void flow.refresh()}
          />
        )
      }
    >
      {wallet.stale && (
        <State
          title={ui.text(offline ? 'card.stale.offline' : 'card.stale.error')}
          tone="error"
          message={ui.text(offline ? 'card.stale.offline.body' : 'card.stale.error.body')}
        />
      )}
      {rows.length > 0 ? (
        <AppText tone="muted">{ui.text('card.active')}</AppText>
      ) : (
        !wallet.nextCursor && (
          <EmptyState title={ui.text('card.empty.title')} body={ui.text('card.empty.body')} />
        )
      )}
    </Page>
  );
}

function ReadyReward({ reward, ui, onPress }: { reward: RewardSummary; ui: Ui; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.reward, pressed && styles.pressed]}
    >
      <AppText variant="row">{rewardLine(reward, ui)}</AppText>
      <AppText variant="supporting" tone="muted">
        {reward.programName}
      </AppText>
      <AppText variant="supporting" tone="muted">
        {rewardStatus(reward, ui)}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: { marginTop: space[2] },
  footer: { gap: space[4] },
  reward: {
    minHeight: size.row,
    justifyContent: 'center',
    paddingVertical: space[2],
    paddingHorizontal: space[4],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
});
