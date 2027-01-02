import { useEffect, useReducer, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSession } from '../AppScreen';
import type { CustomerFlow } from '../customer-flow';
import { Page, type Ui, type ViewProps } from '../customer-page';
import { describeError } from '../error-info';
import { hasNew } from '../notices/notice-mark';
import { AppText, Banner, Button, EmptyState, IconButton, ListRow, LoadingRows } from '../ui';
import { space } from '../ui/theme';
import { StaleWarning } from '../wallet/StaleWarning';
import { homeContent, type HomeContent } from './home-content';
import { DEADLINE_MARGIN_MS } from './home-reader';
import { NextCard } from './NextCard';
import { RewardRows } from './RewardRows';

/** The screen looks at the time again at least this often: a day ends without anything being asked. */
const LOOK_MS = 60 * 60 * 1000;

/**
 * Looks at the time again when the earliest deadline shown passes, and then reads once. In the background nothing
 * runs: Home is read when the app comes back.
 */
function useDeadline(flow: CustomerFlow, deadline: number | null, watching: boolean) {
  const [, look] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!watching) return;
    const left = deadline === null ? Infinity : deadline + DEADLINE_MARGIN_MS - flow.serverNow();
    const timer = setTimeout(
      () => {
        look();
        if (left <= LOOK_MS) void flow.home.refresh();
      },
      Math.min(Math.max(left, 0), LOOK_MS),
    );
    return () => clearTimeout(timer);
  });
}

/**
 * CUS-05-013, the customer's Home (owner decision 87, Stage C8): one page that says what is true now, in the order of
 * what matters: what needs the customer, the next reward, and the way to everything else. What stands here is decided
 * in home-content.ts.
 */
export function HomeScreen({ flow, state, ui }: ViewProps) {
  const name = useSession()?.name;
  const { wallet } = state;
  const reading = useSyncExternalStore(flow.home.subscribe, flow.home.getState);
  const marked = hasNew(useSyncExternalStore(flow.notices.mark.subscribe, flow.notices.mark.getState));
  const content = homeContent(wallet, flow.serverNow());
  const front = flow.getState();
  const watching = wallet.loaded && !state.away && front.tab === 'home' && front.screen.kind === 'tabs';
  useDeadline(flow, content.nextDeadline, watching);
  const retry = () => void flow.home.retry();
  const busy = reading.reading || wallet.loading;
  const page = {
    flow,
    state,
    ui,
    title: name ? ui.text('home.hello', { name: ui.name(name) }) : ui.text('home.hello.any'),
    heading: 'display' as const,
    trailing: (
      <>
        <IconButton
          icon="bell"
          marked={marked}
          label={ui.text(marked ? 'home.notices.new' : 'notices.title')}
          onPress={() => flow.openNotices('home')}
        />
        <IconButton icon="clock" label={ui.text('customer.tab.history')} onPress={flow.openHistory} />
      </>
    ),
  };
  if (!wallet.loaded)
    return wallet.error && !wallet.loading ? (
      <Page {...page} actions={<Button label={ui.text('signIn.retry')} onPress={retry} />}>
        <AppText variant="title" accessibilityRole="header">
          {ui.text('home.failed.title')}
        </AppText>
        <Banner tone="error" message={describeError(ui.locale, wallet.error)} />
      </Page>
    ) : (
      <Page {...page}>
        <AppText tone="muted">{ui.text('home.loading')}</AppText>
        <LoadingRows label={ui.text('home.loading')} rows={3} />
      </Page>
    );
  // Cards are still on their way: what was found is shown, and nothing is called next.
  const growing = wallet.loading && !wallet.stale && !content.complete;
  return (
    <Page
      {...page}
      actions={
        <Button
          variant="secondary"
          label={ui.text('wallet.refresh')}
          busy={busy}
          busyLabel={ui.text('home.loading')}
          onPress={() => void flow.refresh()}
        />
      }
    >
      {wallet.stale && (
        <View style={styles.group}>
          <StaleWarning ui={ui} error={wallet.error ?? {}} busy={wallet.loading} onRetry={retry} />
          {wallet.readAt && (
            <AppText variant="supporting" tone="muted">
              {ui.text('home.updated', { date: ui.date(new Date(wallet.readAt.serverMs).toISOString()) })}
            </AppText>
          )}
        </View>
      )}
      <RewardRows rewards={content.rewards} ui={ui} onOpen={(id) => void flow.openReward(id)} />
      {growing ? (
        <LoadingRows label={ui.text('home.more.loading')} rows={1} />
      ) : (
        content.card && (
          <NextCard
            card={content.card}
            complete={content.complete}
            earning={reading.earning}
            ui={ui}
            onOpen={(id) => void flow.openProgram(id)}
          />
        )
      )}
      {!wallet.stale && wallet.error && !wallet.loading && (
        <View style={styles.group}>
          <Banner tone="error" message={ui.text('home.more.failed')} />
          <Button variant="secondary" label={ui.text('signIn.retry')} onPress={retry} />
        </View>
      )}
      {content.empty && <EmptyState title={ui.text('home.empty.title')} body={ui.text('home.empty.body')} />}
      <ListRow
        tinted
        icon="wallet"
        title={ui.text('home.wallet')}
        supporting={walletLine(content, growing, ui)}
        onPress={() => flow.selectTab('wallet')}
      />
    </Page>
  );
}

/** What the wallet has beyond this page. Nothing is counted. */
function walletLine({ moreRewards, complete }: HomeContent, growing: boolean, ui: Ui): string {
  if (moreRewards) return ui.text('home.wallet.rewards');
  return ui.text(complete || growing ? 'home.wallet.body' : 'home.wallet.partial');
}

const styles = StyleSheet.create({ group: { gap: space[2] } });
