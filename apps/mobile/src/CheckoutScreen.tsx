import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { formatSpend, type SpendCurrency } from '@tornaki/domain/programs';
import { reusableFrom, transactionCurrencies } from '@tornaki/domain/checkout';
import { roles } from '@tornaki/tokens';
import { StaffScreen } from './AppScreen';
import {
  checkoutBack,
  checkoutCanLeave,
  isFinal,
  purchaseFormChanged,
  type CheckoutFlow,
  type CheckoutState,
  type SaleCommand,
  type SaleView,
} from './checkout-flow';
import type { Tile } from './cashier-tiles';
import { describeError, describeUnconfirmed } from './error-info';
import { useLeaveGuard } from './leave-guard';
import { QrCode } from './QrCode';
import { LTR_FIELD, startAligned } from './text-direction';
import { Banner, Button, ErrorState, LoadingState, ScreenMessage } from './ui';

/**
 * The cashier's checkout screens (phase 04; mobile design revision 01, CSH-04): purchase entry, QR
 * with its countdown, waiting and pending states, park and resume, Offer approved · awaiting
 * payment, Confirm paid, Settlement pending, void, finish without offer, the outcome with Done, and the
 * manager's shift-close reconciliation list.
 * Everything renders from the flow's committed server state; `locale` only selects the words, so a
 * language switch sends nothing. One primary action per state. A purchase whose answer is missing is
 * shown as it was sent, with Try again as its only action (owner decision 65A).
 */
type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/** What the frame of every checkout screen takes (AppScreen.tsx). */
interface Frame {
  locale: Locale;
  context?: string;
  back: { onPress: () => void; held: boolean };
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function CheckoutScreen({
  flow,
  locale,
  tiles,
  shopName,
}: {
  flow: CheckoutFlow;
  locale: Locale;
  tiles: Tile[];
  shopName?: string;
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
    context: shopName,
    back: { onPress: flow.back, held: checkoutBack(state) === 'held' },
  };
  if (state.kind === 'list') return <SaleList state={state} flow={flow} frame={frame} text={text} />;
  if (state.kind === 'form')
    return <PurchaseForm state={state} flow={flow} frame={frame} tiles={tiles} text={text} />;
  return <SaleScreen state={state} flow={flow} frame={frame} text={text} align={align} />;
}

function money(locale: Locale, minor: number, currency: SpendCurrency) {
  const shown = formatSpend(minor, currency, locale);
  return locale === 'ar' ? isolateLtr(shown) : shown;
}

function PurchaseForm({
  state,
  flow,
  frame,
  tiles,
  text,
}: {
  state: Extract<CheckoutState, { kind: 'form' }>;
  flow: CheckoutFlow;
  frame: Frame;
  tiles: Tile[];
  text: Translate;
}) {
  const { locale } = frame;
  const align = startAligned(locale);
  const available = tiles.filter((tile) => tile.status === 'available' && tile.input);
  const ordered = [
    ...available.filter((tile) => tile.programId === state.programId),
    ...available.filter((tile) => tile.programId !== state.programId),
  ];
  const programs = ordered.map((tile) => ({
    programId: tile.programId,
    input: tile.input as NonNullable<Tile['input']>,
  }));
  const currencies = transactionCurrencies(programs);
  const locked = !checkoutCanLeave(state);
  const { guard, dialog } = useLeaveGuard(locale, !locked && purchaseFormChanged(state));
  const problem = (field: string) => state.problems[field];
  const problemText = (field: string) => {
    const value = problem(field);
    if (!value) return null;
    if (value === 'nothing_entered') return text('checkout.invalid.nothing');
    if (value === 'currency_conflict') return text('error.selection_inputs_invalid');
    return text(`checkout.invalid.${value}` as MessageKey, { example: locale === 'ar' ? '4,50' : '4.50' });
  };
  return (
    <>
      <StaffScreen
        {...frame}
        back={{ ...frame.back, onPress: guard(frame.back.onPress) }}
        title={text(state.editing ? 'checkout.qr.editing' : 'checkout.new')}
        actions={
          <>
            <Button
              label={text(state.unconfirmed ? 'checkout.retry' : 'checkout.generate')}
              busy={state.busy}
              busyLabel={text('signIn.loading')}
              onPress={() => void flow.submit()}
            />
            <Button
              variant="secondary"
              label={text('checkout.cancel')}
              disabled={locked}
              disabledReason={text('app.back.held')}
              onPress={guard(flow.leave)}
            />
          </>
        }
      >
        {currencies.map((currency) => (
          <View key={currency} style={styles.field}>
            <Text style={[styles.label, align]}>{text('checkout.spend.label', { currency })}</Text>
            <TextInput
              accessibilityLabel={text('checkout.spend.label', { currency })}
              keyboardType="decimal-pad"
              value={state.fields.transactionSpend[currency] ?? ''}
              editable={!locked}
              onChangeText={(value) =>
                flow.setField((fields) => ({
                  ...fields,
                  transactionSpend: { ...fields.transactionSpend, [currency]: value },
                }))
              }
              style={[styles.input, LTR_FIELD]}
            />
            {problemText(`transaction:${currency}`) && (
              <Text accessibilityRole="alert" style={[styles.fieldError, align]}>
                {problemText(`transaction:${currency}`)}
              </Text>
            )}
          </View>
        ))}
        {ordered
          .filter((tile) => tile.input?.kind !== 'transaction_spend')
          .map((tile) => {
            const input = tile.input as NonNullable<Tile['input']>;
            const source = reusableFrom(programs, tile.programId, state.fields.programs);
            const label =
              input.kind === 'item_quantity'
                ? text('checkout.items.label', {
                    item: input.qualifyingItem ?? text('checkout.items.anyItem'),
                  })
                : text('checkout.eligible.label', {
                    currency: input.kind === 'eligible_spend' ? input.currency : '',
                  });
            return (
              <View key={tile.programId} style={styles.field}>
                <Text style={[styles.label, align]}>{`${tile.name} · ${label}`}</Text>
                <TextInput
                  accessibilityLabel={`${tile.name}. ${label}`}
                  keyboardType={input.kind === 'item_quantity' ? 'number-pad' : 'decimal-pad'}
                  value={state.fields.programs[tile.programId] ?? ''}
                  editable={!locked}
                  onChangeText={(value) =>
                    flow.setField((fields) => ({
                      ...fields,
                      programs: { ...fields.programs, [tile.programId]: value },
                    }))
                  }
                  style={[styles.input, LTR_FIELD]}
                />
                {source && !(state.fields.programs[tile.programId] ?? '').trim() && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: locked }}
                    disabled={locked}
                    onPress={() =>
                      flow.setField((fields) => ({
                        ...fields,
                        programs: { ...fields.programs, [tile.programId]: fields.programs[source] ?? '' },
                      }))
                    }
                    style={styles.reuse}
                  >
                    <Text style={styles.secondaryText}>
                      {text('checkout.reuse', {
                        program: tiles.find((other) => other.programId === source)?.name ?? '',
                      })}
                    </Text>
                  </Pressable>
                )}
                {problemText(`program:${tile.programId}`) && (
                  <Text accessibilityRole="alert" style={[styles.fieldError, align]}>
                    {problemText(`program:${tile.programId}`)}
                  </Text>
                )}
              </View>
            );
          })}
        {problemText('form') && (
          <Text accessibilityRole="alert" style={[styles.fieldError, align]}>
            {problemText('form')}
          </Text>
        )}
        {!state.editing && state.offers.length > 0 && (
          <View style={styles.field}>
            <Text style={[styles.label, align]}>{text('checkout.offer.label')}</Text>
            {[null, ...state.offers].map((offer) => {
              const selected = (offer?.id ?? null) === state.fields.offerId;
              return (
                <Pressable
                  key={offer?.id ?? 'none'}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: locked }}
                  disabled={locked}
                  onPress={() => flow.setField((fields) => ({ ...fields, offerId: offer?.id ?? null }))}
                  style={[styles.choice, selected && styles.choiceSelected]}
                >
                  <Text style={[styles.body, align]}>
                    {offer
                      ? `${offer.title} · ${money(locale, offer.valueMinor, offer.currency)}`
                      : text('checkout.offer.none')}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <View style={styles.field}>
          <Text style={[styles.label, align]}>{text('checkout.receipt.optional')}</Text>
          <TextInput
            accessibilityLabel={text('checkout.receipt.optional')}
            autoCapitalize="characters"
            autoCorrect={false}
            value={state.fields.receiptReference}
            editable={!locked}
            onChangeText={(value) => flow.setField((fields) => ({ ...fields, receiptReference: value }))}
            style={[styles.input, LTR_FIELD]}
          />
        </View>
        {state.unconfirmed ? (
          <Failure message={describeUnconfirmed(locale, state.error)} />
        ) : (
          state.error && <Failure message={describeError(locale, state.error)} />
        )}
      </StaffScreen>
      {dialog}
    </>
  );
}

function Failure({ message }: { message: string }) {
  return (
    <ScreenMessage>
      <Banner tone="error" message={message} />
    </ScreenMessage>
  );
}

function Countdown({
  deadline,
  skewMs,
  locale,
  text,
}: {
  deadline: string;
  skewMs: number;
  locale: Locale;
  text: Translate;
}) {
  const now = useNow(true);
  const remaining = Math.max(0, Date.parse(deadline) - (now - skewMs));
  const seconds = Math.ceil(remaining / 1000);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <Text accessibilityLiveRegion="polite" style={[styles.countdown, startAligned(locale)]}>
      {remaining > 0
        ? text('checkout.qr.countdown', { time: locale === 'ar' ? isolateLtr(clock) : clock })
        : text('checkout.qr.expired')}
    </Text>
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
  const now = useNow(sale.status === 'issued');
  const qrLive = sale.status === 'issued' && state.qr && Date.parse(state.qr.deadline) > now - state.skewMs;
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
  const secondsLeft = state.qr
    ? Math.max(0, Math.ceil((Date.parse(state.qr.deadline) - (now - state.skewMs)) / 1000))
    : 0;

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
      {act &&
        ((sale.status === 'issued' && !qrLive) || sale.status === 'qr_expired') &&
        button('checkout.qr.regenerate', () => void flow.regenerate(), 'primary', 'qr')}
      {act &&
        // Also when the server opened the correction and its answer was lost.
        (sale.status === 'issued' || sale.status === 'qr_expired' || sale.status === 'editing') &&
        button('checkout.qr.edit', () => void flow.edit(), 'secondary', 'edit')}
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

        {/* Purchase review: what these details earn, before the scan; Edit corrects them. */}
        {sale.status === 'issued' &&
          sale.selection?.options.map((option) =>
            option.programs.map((program) => (
              <Text key={`${option.kind}:${program.programId}`} style={[styles.body, align]}>
                {text('checkout.earns', { quantity: program.quantity, program: program.name })}
                {option.kind === 'exclusive' ? ` · ${text('tiles.exclusive')}` : ''}
              </Text>
            )),
          )}

        {sale.status === 'issued' && state.qr && (
          <View style={styles.qrBox}>
            {qrLive ? (
              <QrCode
                value={state.qr.claimUrl}
                size={260}
                label={text('checkout.qr.accessible', { reference: sale.reference, seconds: secondsLeft })}
              />
            ) : null}
            <Countdown deadline={state.qr.deadline} skewMs={state.skewMs} locale={locale} text={text} />
          </View>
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
          <ScreenMessage>
            <View style={styles.voidBox}>
              <Text accessibilityRole="header" style={[styles.label, align]}>
                {text('checkout.void.title')}
              </Text>
              <Text style={[styles.muted, align]}>{text('checkout.void.body')}</Text>
              {button('checkout.void.paymentFailed', () => void flow.voidSale('payment_failed'), 'danger')}
              {button('checkout.void.billCancelled', () => void flow.voidSale('bill_cancelled'), 'danger')}
              {button('checkout.void.keep', () => setConfirmVoid(false))}
              {state.busy === 'void' && <LoadingState label={text('signIn.loading')} />}
            </View>
          </ScreenMessage>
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
  reuse: { minHeight: 48, justifyContent: 'center' },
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
  fieldError: { color: roles['status.error.text'], fontSize: 14 },
  banner: { padding: 12, borderRadius: 8, fontSize: 16, fontWeight: '600' },
  info: { color: roles['status.info.text'], backgroundColor: roles['status.info.background'] },
  success: { color: roles['status.success.text'], backgroundColor: roles['status.success.background'] },
  warning: { color: roles['status.warning.text'], backgroundColor: roles['status.warning.background'] },
  error: { color: roles['status.error.text'], backgroundColor: roles['status.error.background'] },
  qrBox: { alignItems: 'center', gap: 8, direction: 'ltr' },
  countdown: { fontSize: 18, fontWeight: '700', color: roles['text.primary'] },
  choice: {
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: roles['border.control'],
    borderRadius: 8,
    padding: 12,
    backgroundColor: roles['surface.card'],
  },
  choiceSelected: { borderColor: roles['action.primary.background'], borderWidth: 2 },
  secondaryText: { color: roles['action.secondary.border'], fontSize: 16, fontWeight: '600' },
  voidBox: { gap: 8, padding: 12, borderRadius: 8, backgroundColor: roles['status.error.background'] },
});
