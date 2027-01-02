import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StaffScreen } from '../AppScreen';
import type { CashierState } from '../cashier-flow';
import type { LastSale } from '../checkout-flow';
import type { Ui } from '../customer-ui';
import { describeError } from '../error-info';
import { AppText, Banner, Button, LoadingState, ScreenMessage } from '../ui';
import { color, size, space } from '../ui/theme';
import { ProgramTile } from './ProgramTile';

interface Actions {
  onProgram: (programId: string) => void;
  onVerify: () => void;
  onRefresh: () => void;
  onParked: () => void;
  onShiftClose: () => void;
  onChangeShop: () => void;
  onOpenLast: (saleId: string) => void;
}

const LAST = {
  scanned: { text: 'till.last.scanned', tone: 'success' },
  claimed: { text: 'till.last.claimed', tone: 'success' },
  unscanned: { text: 'till.last.unscanned', tone: 'info' },
} as const;

/** How the sale before ended, until the next one: its reference, and the way back to it. */
function ResultNote({ last, ui, onOpen }: { last: LastSale; ui: Ui; onOpen: () => void }) {
  const { text, tone } = LAST[last.outcome];
  return (
    <ScreenMessage about={last.saleId}>
      <View style={styles.note}>
        <Banner tone={tone} message={ui.text(text, { reference: ui.ltr(last.reference) })} />
        {last.error && <Banner tone="error" message={describeError(ui.locale, last.error)} />}
        <Button variant="link" label={ui.text('till.last.open')} busy={last.busy} onPress={onOpen} />
      </View>
    </ScreenMessage>
  );
}

/** The first page of the till: the shop's programs, each one the start of a purchase. */
export function TilesScreen({
  state,
  last,
  ui,
  ...on
}: { state: Extract<CashierState, { kind: 'tiles' }>; last: LastSale | undefined; ui: Ui } & Actions) {
  const insets = useSafeAreaInsets();
  const { tiles, operationalStatus } = state.data;
  return (
    <StaffScreen
      key="tiles"
      locale={ui.locale}
      actions={
        state.canChange && (
          <Button variant="secondary" label={ui.text('tiles.changeShop')} onPress={on.onChangeShop} />
        )
      }
      bar={
        // For the shop, whatever its programs: a reward outlives its program, and a freeze (I6, D88-F01).
        <View style={[styles.bar, { paddingBottom: insets.bottom + space[2] }]}>
          <View style={styles.pinned}>
            <Button variant="secondary" label={ui.text('till.verify')} onPress={on.onVerify} />
          </View>
        </View>
      }
    >
      <View style={styles.head}>
        <AppText variant="title" accessibilityRole="header" style={styles.title}>
          {ui.text('checkout.new')}
        </AppText>
        <Button
          variant="link"
          label={ui.text('till.refresh')}
          busy={state.refreshing}
          busyLabel={ui.text('till.refreshing')}
          onPress={on.onRefresh}
        />
      </View>
      {last && <ResultNote last={last} ui={ui} onOpen={() => on.onOpenLast(last.saleId)} />}
      {state.refreshError && (
        <Banner
          tone="warning"
          message={ui.text('till.refreshFailed', { reason: describeError(ui.locale, state.refreshError) })}
        />
      )}
      {operationalStatus === 'payment_pending' && (
        <Banner tone="info" message={ui.text('till.shop.pending')} />
      )}
      {operationalStatus === 'frozen' && <Banner tone="warning" message={ui.text('till.shop.frozen')} />}
      {operationalStatus === 'inactive' && <Banner tone="warning" message={ui.text('till.shop.inactive')} />}
      <View style={styles.tiles}>
        {tiles.length === 0 && <AppText tone="muted">{ui.text('till.empty')}</AppText>}
        {tiles.map((tile) => (
          <ProgramTile
            key={tile.programId}
            tile={tile}
            ui={ui}
            onPress={() => on.onProgram(tile.programId)}
          />
        ))}
      </View>
      <View style={styles.lists}>
        <Button variant="link" label={ui.text('checkout.parked.title')} onPress={on.onParked} />
        {state.canReconcile && (
          <Button variant="link" label={ui.text('reconcile.title')} onPress={on.onShiftClose} />
        )}
      </View>
    </StaffScreen>
  );
}

/** While the shop's programs are read for the first time. */
export const TilesLoading = ({ ui }: { ui: Ui }) => (
  <StaffScreen key="loading" locale={ui.locale}>
    <LoadingState label={ui.text('tiles.loading')} />
  </StaffScreen>
);

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space[2], marginVertical: -space[2] },
  title: { flex: 1 },
  tiles: { gap: space[2] },
  note: { gap: space[1] },
  lists: { flexDirection: 'row', flexWrap: 'wrap', gap: space[4] },
  bar: {
    paddingTop: space[2],
    paddingHorizontal: space[4],
    borderTopWidth: size.border,
    borderTopColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  pinned: { width: '100%', maxWidth: size.maxContent, alignSelf: 'center' },
});
