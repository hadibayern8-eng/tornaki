import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { formatSpend, type SpendCurrency } from '@tornaki/domain/programs';
import { roles } from '@tornaki/tokens';
import { StaffScreen } from './AppScreen';
import {
  checkoutBack,
  isFinal,
  type CheckoutFlow,
  type CheckoutState,
  type SaleCommand,
  type SaleView,
} from './checkout-flow';
import type { Tile } from './cashier-tiles';
import { customerUi } from './customer-ui';
import { describeError } from './error-info';
import { useLeaveGuard } from './leave-guard';
import { LTR_FIELD, startAligned } from './text-direction';
import type { Frame } from './till/frame';
import { PurchaseEntry } from './till/PurchaseEntry';
import { PurchaseQrScreen } from './till/PurchaseQrScreen';
import { PurchaseReview } from './till/PurchaseReview';
import { VoidQuestion } from './till/VoidQuestion';
import { Banner, Button, ErrorState, LoadingState, ScreenMessage } from './ui';

/**
 * The cashier's checkout screens (phase 04; mobile design revision 01, CSH-04). Entry, review and the QR are
 * pages of their own (till/, owner decision 89). Here: a sale after its scan, park and resume, Offer approved ·
 * awaiting payment, Confirm paid, Settlement pending, void, finish without offer, the outcome with Done, and the
 * manager's shift-close reconciliation list.
 * Everything renders from the flow's committed server state; `locale` only selects the words, so a
 * language switch sends nothing. One primary action per state. A purchase whose answer is missing is
 * shown as it was sent, with Try again as its only action (owner decision 65A).
 */
/** Until somebody scans, the sale is its QR. */
const BEFORE_SCAN = new Set<SaleView['status']>(['issued', 'editing', 'qr_expired']);

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

export function CheckoutScreen({
  flow,
  locale,
  tiles,
}: {
  flow: CheckoutFlow;
  locale: Locale;
  tiles: Tile[];
}) {
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  const text: Translate = (key, params) => t(locale, key, params);
  const align = startAligned(locale);

  // Background stops the long poll; foreground reads the current state once, then polls again.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') flow.resumeVisible();
      else flow.pause();
    });
    return () => subscription.remove();
  }, [flow]);

  if (state.kind === 'closed') return null;
  const frame: Frame = {
    locale,
    back: { onPress: flow.back, held: checkoutBack(state) === 'held' },
  };
  if (state.kind === 'list') return <SaleList state={state} flow={flow} frame={frame} text={text} />;
  if (state.kind === 'form') {
    const Page = state.step === 'review' ? PurchaseReview : PurchaseEntry;
    return <Page state={state} flow={flow} frame={frame} tiles={tiles} />;
  }
  if (BEFORE_SCAN.has(state.sale.status) && !state.sale.reconciledByOutage)
    return <PurchaseQrScreen state={state} flow={flow} frame={frame} tiles={tiles} />;
  return <SaleScreen state={state} flow={flow} frame={frame} text={text} align={align} />;
}

function money(locale: Locale, minor: number, currency: SpendCurrency) {
  const shown = formatSpend(minor, currency, locale);
  return locale === 'ar' ? isolateLtr(shown) : shown;
}

function Failure({ message }: { message: string }) {
  return (
    <ScreenMessage>
      <Banner tone="error" message={message} />
    </ScreenMessage>
  );
}

function statusText(
  sale: SaleView,
  text: Translate,
  locale: Locale,
): { key: string; tone: 'info' | 'success' | 'warning' | 'error' } {
  const time = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', { timeStyle: 'short' }).format(
          new Date(iso),
        )
      : '';
  if (sale.reconciledByOutage) return { key: text('checkout.status.reconciled'), tone: 'success' };
  switch (sale.status) {
    case 'issued':
      return { key: text('checkout.status.waiting'), tone: 'info' };
    case 'editing':
      return { key: text('checkout.qr.editing'), tone: 'warning' };
    case 'qr_expired':
      return { key: text('checkout.qr.expired'), tone: 'warning' };
    case 'scanned':
      if (sale.offerStatus === 'open')
        return {
          key: sale.offerRefusal
            ? text('checkout.offer.refused', { reason: text(`error.${sale.offerRefusal}` as MessageKey) })
            : text('checkout.status.pending'),
          tone: sale.offerRefusal ? 'warning' : 'info',
        };
      if (sale.offerStatus === 'closed_without_offer')
        return { key: text('checkout.offer.closed'), tone: 'success' };
      return { key: text('checkout.status.scanned'), tone: 'success' };
    case 'parked':
      return { key: text('checkout.status.parked', { time: time(sale.parkExpiresAt) }), tone: 'info' };
    case 'approved':
      return { key: text('checkout.status.approved'), tone: 'warning' };
    case 'settled':
      return { key: text('checkout.status.settled'), tone: 'success' };
    case 'claimed':
      return { key: text('checkout.status.claimed'), tone: 'success' };
    case 'voided':
      return { key: text('checkout.status.voided'), tone: 'error' };
    case 'expired':
      return { key: text('checkout.status.expired'), tone: 'warning' };
  }
}

function SaleScreen({
  state,
  flow,
  frame,
  text,
  align,
}: {
  state: Extract<CheckoutState, { kind: 'sale' }>;
  flow: CheckoutFlow;
  frame: Frame;
  text: Translate;
  align: ReturnType<typeof startAligned>;
}) {
  const { locale } = frame;
  const { sale } = state;
  const [receipt, setReceipt] = useState(sale.receiptReference ?? '');
  const [till, setTill] = useState(sale.tillId ?? '');
  const [confirmVoid, setConfirmVoid] = useState(false);
  const busy = state.busy !== null;
  const reconciled = sale.reconciledByOutage === true;
  const final = isFinal(sale);
  const settlementPending = state.uncertain?.command === 'confirm-paid';
  const canVoid =
    !final && !settlementPending && (sale.status !== 'parked' || state.openedFrom === 'reconciliation');
  const banner = settlementPending
    ? { key: text('checkout.status.settlementPending'), tone: 'warning' as const }
    : statusText(sale, text, locale);
  const reference = locale === 'ar' ? isolateLtr(sale.reference) : sale.reference;

  const button = (
    label: MessageKey,
    onPress: () => void,
    variant: 'primary' | 'secondary' | 'danger' = 'secondary',
    command?: SaleCommand,
  ) => (
    <Button
      variant={variant}
      label={text(label)}
      busy={busy && state.busy === command}
      busyLabel={text('signIn.loading')}
      disabled={busy && state.busy !== command}
      onPress={onPress}
    />
  );

  // What was typed for Confirm paid is lost by leaving; once sent, it is kept with the command.
  const typed =
    sale.status === 'approved' &&
    !settlementPending &&
    !busy &&
    (receipt.trim() !== (sale.receiptReference ?? '') || till.trim() !== (sale.tillId ?? ''));
  const { guard, dialog } = useLeaveGuard(locale, typed);
  const act = !settlementPending && !reconciled;
  const fromClose = state.openedFrom === 'reconciliation';
  const waitingForOffer = act && sale.status === 'scanned' && sale.offerStatus === 'open';
  // One primary action per state.
  const actions = (
    <>
      {settlementPending &&
        button('checkout.retry', () => void flow.retry(), 'primary', state.uncertain?.command)}
      {waitingForOffer &&
        sale.posCanPark &&
        button('checkout.park', () => void flow.park(), 'primary', 'park')}
      {waitingForOffer &&
        button(
          'checkout.finishWithoutOffer',
          () => void flow.finishWithoutOffer(),
          sale.posCanPark ? 'secondary' : 'primary',
          'finish-without-offer',
        )}
      {!settlementPending &&
        sale.status === 'parked' &&
        button('checkout.resume', () => void flow.resume(), 'primary', 'resume')}
      {!settlementPending &&
        sale.status === 'approved' &&
        button('checkout.confirmPaid', () => void flow.confirmPaid(receipt, till), 'primary', 'confirm-paid')}
      {fromClose
        ? button('reconcile.back', guard(flow.done), final ? 'primary' : 'secondary')
        : final || (sale.releasesCashier && sale.status !== 'parked')
          ? button('checkout.done', guard(flow.done), 'primary')
          : sale.status === 'parked' && button('checkout.done', guard(flow.done))}
      {canVoid && !confirmVoid && button('checkout.void', () => setConfirmVoid(true), 'danger')}
    </>
  );

  return (
    <>
      <StaffScreen
        {...frame}
        // An open question is answered first: Back keeps the sale.
        back={
          canVoid && confirmVoid && !busy
            ? { onPress: () => setConfirmVoid(false) }
            : { ...frame.back, onPress: guard(frame.back.onPress) }
        }
        title={text('checkout.reference', { reference })}
        actions={actions}
      >
        <Text
          accessibilityRole={banner.tone === 'error' || banner.tone === 'warning' ? 'alert' : 'text'}
          style={[styles.banner, styles[banner.tone], align]}
        >
          {banner.key}
        </Text>
        {settlementPending && (
          <Text style={[styles.muted, align]}>{text('checkout.status.settlementPendingHint')}</Text>
        )}
        {sale.status === 'approved' && !settlementPending && (
          <Text style={[styles.muted, align]}>{text('checkout.status.approvedHint')}</Text>
        )}
        {state.connection === 'retrying' && (
          <Text style={[styles.muted, align]}>{text('checkout.status.connection')}</Text>
        )}
        {sale.offer && (
          <Text style={[styles.body, align]}>
            {`${sale.offer.title} · ${money(locale, sale.offer.valueMinor, sale.offer.currency)}`}
          </Text>
        )}

        {state.error && (!settlementPending || (state.error.code && state.error.code !== 'network')) && (
          <Failure message={describeError(locale, state.error)} />
        )}

        {waitingForOffer && !sale.posCanPark && (
          <Text style={[styles.muted, align]}>{text('checkout.parking.off')}</Text>
        )}
        {sale.status === 'approved' && !settlementPending && (
          <View style={styles.field}>
            <Text style={[styles.label, align]}>
              {sale.receiptRequired ? text('checkout.receipt.label') : text('checkout.receipt.optional')}
            </Text>
            <TextInput
              accessibilityLabel={text('checkout.receipt.label')}
              autoCapitalize="characters"
              autoCorrect={false}
              value={receipt}
              editable={!busy}
              onChangeText={setReceipt}
              style={[styles.input, LTR_FIELD]}
            />
            <Text style={[styles.label, align]}>{text('checkout.till.label')}</Text>
            <TextInput
              accessibilityLabel={text('checkout.till.label')}
              autoCapitalize="characters"
              autoCorrect={false}
              value={till}
              editable={!busy}
              onChangeText={setTill}
              style={[styles.input, LTR_FIELD]}
            />
          </View>
        )}

        {canVoid && confirmVoid && (
          <VoidQuestion
            flow={flow}
            busy={state.busy}
            ui={customerUi(locale)}
            onKeep={() => setConfirmVoid(false)}
          />
        )}
      </StaffScreen>
      {dialog}
    </>
  );
}

/**
 * The cashier's open sales, or the manager's shift-close reconciliation: each sale with its
 * reference, state, time and receipt. Opening one shows its committed state and the actions allowed.
 */
function SaleList({
  state,
  flow,
  frame,
  text,
}: {
  state: Extract<CheckoutState, { kind: 'list' }>;
  flow: CheckoutFlow;
  frame: Frame;
  text: Translate;
}) {
  const { locale } = frame;
  const align = startAligned(locale);
  const closing = state.scope === 'reconciliation';
  const ltr = (value: string) => (locale === 'ar' ? isolateLtr(value) : value);
  const created = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  const receipt = (sale: SaleView) =>
    !sale.receiptReference
      ? text('reconcile.noReceipt')
      : sale.tillId
        ? text('reconcile.receiptTill', { receipt: ltr(sale.receiptReference), till: ltr(sale.tillId) })
        : text('reconcile.receipt', { receipt: ltr(sale.receiptReference) });
  const row = (sale: SaleView) => (
    <Pressable accessibilityRole="button" onPress={() => void flow.show(sale.id)} style={styles.choice}>
      <Text style={[styles.label, align]}>
        {text('checkout.reference', { reference: ltr(sale.reference) })}
      </Text>
      <Text style={[styles.muted, align]}>
        {closing ? text(`sale.state.${sale.status}`) : statusText(sale, text, locale).key}
      </Text>
      {closing && (
        <Text style={[styles.muted, align]}>
          {text('reconcile.created', { time: created(sale.purchasedAt) })}
        </Text>
      )}
      {closing && <Text style={[styles.muted, align]}>{receipt(sale)}</Text>}
    </Pressable>
  );
  return (
    <StaffScreen
      key={state.scope}
      {...frame}
      title={text(closing ? 'reconcile.title' : 'checkout.parked.title')}
      rows={{
        data: state.sales,
        keyOf: (sale) => sale.id,
        render: row,
        footer: (
          <>
            {state.busy && <LoadingState label={text('list.loading')} />}
            {state.error && (
              <ErrorState
                message={describeError(locale, state.error)}
                retryLabel={text('checkout.retry')}
                onRetry={() => void flow.reloadList()}
              />
            )}
            {state.nextCursor && !state.busy && !state.error && (
              <Button
                variant="secondary"
                label={text('checkout.list.more')}
                onPress={() => void flow.showMore()}
              />
            )}
          </>
        ),
      }}
      actions={<Button variant="secondary" label={text('checkout.cancel')} onPress={flow.leave} />}
    >
      {closing && <Text style={[styles.muted, align]}>{text('reconcile.hint')}</Text>}
      {!state.busy && !state.error && state.sales.length === 0 && (
        <Text style={[styles.muted, align]}>
          {text(closing ? 'reconcile.empty' : 'checkout.parked.empty')}
        </Text>
      )}
    </StaffScreen>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 15, fontWeight: '600', color: roles['text.primary'] },
  body: { fontSize: 15, color: roles['text.primary'] },
  muted: { fontSize: 14, color: roles['text.muted'] },
  field: { gap: 6 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: roles['border.control'],
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 18,
    color: roles['text.primary'],
    backgroundColor: roles['surface.card'],
  },
  banner: { padding: 12, borderRadius: 8, fontSize: 16, fontWeight: '600' },
  info: { color: roles['status.info.text'], backgroundColor: roles['status.info.background'] },
  success: { color: roles['status.success.text'], backgroundColor: roles['status.success.background'] },
  warning: { color: roles['status.warning.text'], backgroundColor: roles['status.warning.background'] },
  error: { color: roles['status.error.text'], backgroundColor: roles['status.error.background'] },
  choice: {
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: roles['border.control'],
    borderRadius: 8,
    padding: 12,
    backgroundColor: roles['surface.card'],
  },
});
