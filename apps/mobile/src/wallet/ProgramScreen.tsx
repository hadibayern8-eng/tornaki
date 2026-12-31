import { StyleSheet, View } from 'react-native';
import type { ProgramDetail } from '../customer-flow';
import { Failed, Loading, Page, rewardLine, type Ui, type ViewProps } from '../customer-page';
import { AppText, Banner, ListRow } from '../ui';
import { space } from '../ui/theme';
import { ProgramCard } from './ProgramCard';
import { noticesOf, rewardStatus, termsOf } from './program-text';
import { StaleWarning } from './StaleWarning';

export function shopsLine(
  { shops, shopCount }: Pick<ProgramDetail, 'shops' | 'shopCount'>,
  ui: Ui,
  most = 2,
): string {
  const first = shops.slice(0, most).map((shop) => ui.name(shop.name));
  const names = first.join(ui.locale === 'ar' ? '، ' : ', ');
  return shopCount > first.length
    ? ui.text('program.shops.more', { first: names, count: shopCount - first.length })
    : names;
}

/** One program: what it promises, how far the customer is, and where it counts (CUS-05-023 to 025). */
export function ProgramScreen({ flow, state, ui }: ViewProps) {
  const { screen, program } = state;
  const id = screen.kind === 'program' ? screen.programId : null;
  const ready = program?.status === 'ready' ? program.value : null;
  const card = ready?.program ?? [...state.wallet.items, ...state.past.items].find((item) => item.id === id);
  const reward = ready
    ? (ready.reward ?? undefined)
    : [...state.wallet.rewards, ...state.past.rewards].find((item) => item.programId === id);
  return (
    <Page flow={flow} state={state} ui={ui} title={card?.name} heading="display">
      {program?.stale && (
        <StaleWarning
          ui={ui}
          error={program.stale}
          busy={program.reading === true}
          onRetry={() => void flow.retryProgram()}
        />
      )}
      {ready?.description !== undefined && ready.description !== '' && (
        <AppText tone="muted">{ready.description}</AppText>
      )}
      {card && <ProgramCard program={card} reward={reward} ui={ui} />}
      {program?.status === 'error' && (
        <Failed ui={ui} error={program.error} onRetry={() => void flow.retryProgram()} />
      )}
      {program?.status === 'loading' && <Loading ui={ui} label="program.loading" />}
      {ready && (
        <>
          {noticesOf(ready, ui).map(({ title, tone, message }) => (
            <View key={title} style={styles.group}>
              <AppText variant="section" accessibilityRole="header">
                {title}
              </AppText>
              <Banner tone={tone} message={message} alert={false} />
            </View>
          ))}
          {ready.reward && (
            <ListRow
              tinted
              icon="gift"
              title={rewardLine(ready.reward, ui)}
              supporting={rewardStatus(ready.reward, ui)}
              onPress={() => void flow.openReward(ready.reward?.id as string)}
            />
          )}
          <View style={styles.group}>
            <AppText variant="row" tone="brand" accessibilityRole="header">
              {ui.text('program.terms')}
            </AppText>
            {termsOf(ready, ui).map((term) => (
              <AppText key={term} tone="muted">
                {term}
              </AppText>
            ))}
          </View>
          <ListRow
            icon="pin"
            title={ui.text('program.shops')}
            supporting={shopsLine(ready, ui)}
            onPress={flow.openShops}
          />
        </>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({ group: { gap: space[2] } });
