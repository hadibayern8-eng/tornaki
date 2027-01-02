import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { StaffScreen } from '../AppScreen';
import type { Tile } from '../cashier-tiles';
import type { CheckoutFlow, CheckoutState } from '../checkout-flow';
import { customerUi } from '../customer-ui';
import { describeError, describeUnconfirmed } from '../error-info';
import { QrCode } from '../QrCode';
import { AppText, Banner, Button, Card, ConfirmDialog, ScreenMessage } from '../ui';
import { color, radius, size, space } from '../ui/theme';
import { useNow, type Frame } from './frame';
import { Credits, NoLoyalty } from './PurchaseReview';
import { money } from './text';
import { VoidQuestion } from './VoidQuestion';

/** With its quiet zone: the largest whole-dot size that fits every phone from 360 dp (D88-F19). */
const QR_SIZE = 330;
/** Below this height the facts stand under the QR, so that all of it is in view at once, also with large text. */
const SHORT_SCREEN = 700;
const SHORT_SCREEN_QR = 280;

/** A purchase before its scan: its QR for the customer, or that the QR ended, and what the cashier can do then. */
export function PurchaseQrScreen({
  state,
  flow,
  frame,
  tiles,
}: {
  state: Extract<CheckoutState, { kind: 'sale' }>;
  flow: CheckoutFlow;
  frame: Frame;
  tiles: Tile[];
}) {
  const ui = customerUi(frame.locale);
  const { width, height } = useWindowDimensions();
  const [asking, setAsking] = useState<'void' | 'decline' | null>(null);
  const { sale, qr, uncertain, leaving } = state;
  const issued = sale.status === 'issued';
  const now = useNow(issued);
  const seconds = qr ? Math.max(0, Math.ceil((Date.parse(qr.deadline) - (now - state.skewMs)) / 1000)) : 0;
  // Once the cashier ends the QR, nobody is asked to scan it, whatever the answer turns out to be.
  const live = issued && qr !== null && seconds > 0 && !leaving;
  // Only the server ends a QR: until it says so, one that is over here may still be scanned.
  const ended = sale.status === 'qr_expired' || sale.status === 'editing';
  const busy = state.busy !== null;
  const reference = ui.ltr(sale.reference);
  const clock = ui.ltr(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
  const offer = sale.offerStatus === 'open' ? sale.offer : null;
  const waiting = leaving && uncertain !== null;

  const command = (name: typeof state.busy) => ({
    busy: state.busy === name,
    busyLabel: ui.text('signIn.loading'),
    disabled: busy && state.busy !== name,
  });
  const facts = (
    <View style={styles.facts}>
      <AppText variant="receipt">{ui.text('checkout.reference', { reference })}</AppText>
      <AppText variant="row" accessibilityLiveRegion="polite">
        {ui.text('checkout.qr.countdown', { time: clock })}
      </AppText>
    </View>
  );
  const actions = waiting ? (
    <Button label={ui.text('checkout.retry')} {...command('edit')} onPress={() => void flow.retry()} />
  ) : (
    <>
      {!live && !leaving && sale.status !== 'editing' && (
        <Button
          label={ui.text('checkout.qr.regenerate')}
          {...command('qr')}
          onPress={() => void flow.regenerate()}
        />
      )}
      <Button
        variant={sale.status === 'editing' ? 'primary' : 'secondary'}
        label={ui.text('checkout.qr.edit')}
        {...command('edit')}
        busy={state.busy === 'edit' && !leaving}
        disabled={busy}
        onPress={() => void flow.edit()}
      />
      <Button
        variant="secondary"
        label={ui.text(ended ? 'till.next' : 'till.decline')}
        {...command('edit')}
        busy={state.busy === 'edit' && leaving}
        disabled={busy || uncertain !== null}
        onPress={() => (ended ? void flow.decline() : setAsking('decline'))}
      />
      {asking !== 'void' && (
        <Button
          variant="link"
          label={ui.text('checkout.void')}
          disabled={busy}
          onPress={() => setAsking('void')}
        />
      )}
    </>
  );

  return (
    <>
      <StaffScreen
        key="qr"
        {...frame}
        // An open question is answered first: Back keeps the sale.
        back={asking === 'void' && !busy ? { onPress: () => setAsking(null) } : frame.back}
        title={live ? ui.text('checkout.qr.title') : ui.text('checkout.reference', { reference })}
        actions={actions}
      >
        {live ? (
          <>
            {height >= SHORT_SCREEN && facts}
            <View style={styles.qr}>
              <QrCode
                value={qr.claimUrl}
                size={Math.min(height < SHORT_SCREEN ? SHORT_SCREEN_QR : QR_SIZE, width - space[4] * 2)}
                label={ui.text('checkout.qr.accessible', { reference: sale.reference, seconds })}
              />
            </View>
            {height < SHORT_SCREEN && facts}
            <AppText tone="muted" center>
              {ui.text('checkout.status.waiting')}
            </AppText>
          </>
        ) : (
          !leaving && (
            <Banner
              tone="warning"
              alert
              message={ui.text(
                sale.status === 'editing'
                  ? 'checkout.qr.editing'
                  : issued && !qr
                    ? 'checkout.status.waiting'
                    : 'checkout.qr.expired',
              )}
            />
          )
        )}
        {state.connection === 'retrying' && (
          <AppText variant="supporting" tone="muted">
            {ui.text('checkout.status.connection')}
          </AppText>
        )}
        {waiting ? (
          <ScreenMessage>
            <Banner tone="warning" alert message={ui.text('till.decline.uncertain')} />
          </ScreenMessage>
        ) : (
          state.error && (
            <ScreenMessage>
              <Banner
                tone="error"
                message={(uncertain ? describeUnconfirmed : describeError)(ui.locale, state.error)}
              />
            </ScreenMessage>
          )
        )}
        {asking === 'void' && (
          <VoidQuestion flow={flow} busy={state.busy} ui={ui} onKeep={() => setAsking(null)} />
        )}
        {offer && (
          <Card>
            <AppText>{`${ui.name(offer.title)} · ${money(ui, offer.valueMinor, offer.currency)}`}</AppText>
          </Card>
        )}
        {offer && !offer.earnsLoyalty ? (
          <NoLoyalty ui={ui} />
        ) : (
          sale.selection &&
          sale.selection.options.length > 0 && (
            <View style={styles.summary}>
              <AppText variant="card">{ui.text('till.review.expected')}</AppText>
              <Credits options={sale.selection.options} tiles={tiles} ui={ui} />
            </View>
          )
        )}
      </StaffScreen>
      {asking === 'decline' && issued && !busy && (
        <ConfirmDialog
          locale={frame.locale}
          title={ui.text('till.decline.title')}
          message={ui.text('till.decline.body')}
          keepLabel={ui.text('till.decline.keep')}
          onKeep={() => setAsking(null)}
          confirmLabel={ui.text('till.decline.confirm')}
          onConfirm={() => {
            setAsking(null);
            void flow.decline();
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  facts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space[2] },
  /** White to its edge, and never mirrored: a camera reads it as it was drawn. */
  qr: {
    alignSelf: 'center',
    direction: 'ltr',
    overflow: 'hidden',
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
  },
  summary: {
    gap: space[1],
    padding: space[4],
    borderRadius: radius.medium,
    backgroundColor: color['surface.tint'],
  },
});
