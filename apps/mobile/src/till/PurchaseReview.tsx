import { StyleSheet, View } from 'react-native';
import { StaffScreen } from '../AppScreen';
import type { Tile } from '../cashier-tiles';
import { checkoutCanLeave, type CheckoutFlow, type CheckoutState } from '../checkout-flow';
import { customerUi, type Ui } from '../customer-ui';
import { describeError } from '../error-info';
import { AppText, Button, Card, LoadingState } from '../ui';
import { color, radius, space } from '../ui/theme';
import { digits } from '../wallet/program-text';
import type { Frame } from './frame';
import { FormFailure } from './PurchaseEntry';
import { creditIn, fieldLabel, money, nameOf, reasonText } from './text';

type Form = Extract<CheckoutState, { kind: 'form' }>;

/** The purchase once more, as it will be sent, with what the server says it can earn. Generate QR is the one step on. */
export function PurchaseReview({
  state,
  flow,
  frame,
  tiles,
}: {
  state: Form;
  flow: CheckoutFlow;
  frame: Frame;
  tiles: Tile[];
}) {
  const ui = customerUi(frame.locale);
  const locked = !checkoutCanLeave(state);
  const { reviewed, editing, fields } = state;
  const attached = editing?.offer ?? state.offers.find(({ id }) => id === fields.offerId) ?? null;
  // An offer that is over (refused, lapsed, finished without it) no longer decides anything.
  const offer = editing && editing.offerStatus !== 'open' ? null : attached;
  const receipt = fields.receiptReference.trim();
  const entries = (reviewed?.programs ?? []).flatMap(({ programId, itemCount, eligibleSpendMinor }) => {
    const program = state.programs.find((one) => one.programId === programId);
    if (!program) return [];
    const value =
      itemCount !== undefined
        ? digits(ui, itemCount)
        : money(ui, eligibleSpendMinor ?? 0, reviewed?.currency === 'LBP' ? 'LBP' : 'USD');
    return [
      { programId, name: nameOf(programId, state.programs, tiles), label: fieldLabel(program, ui), value },
    ];
  });
  const line = (field: string, value: string) => `${field}: ${value}`;
  return (
    <StaffScreen
      key="review"
      {...frame}
      title={ui.text('checkout.review')}
      primary={
        <Button
          label={ui.text(state.unconfirmed ? 'checkout.retry' : 'checkout.generate')}
          busy={state.busy}
          busyLabel={ui.text('signIn.loading')}
          onPress={() => void flow.submit()}
        />
      }
      actions={
        <Button
          variant="secondary"
          label={ui.text('till.review.change')}
          disabled={locked}
          disabledReason={ui.text('app.back.held')}
          onPress={flow.change}
        />
      }
    >
      <Card>
        {reviewed?.transactionSpendMinor !== undefined && reviewed.currency && (
          <AppText>
            {line(
              ui.text('checkout.spend.label', { currency: reviewed.currency }),
              money(ui, reviewed.transactionSpendMinor, reviewed.currency === 'LBP' ? 'LBP' : 'USD'),
            )}
          </AppText>
        )}
        {entries.map((entry) => (
          <View key={entry.programId}>
            <AppText variant="row">{ui.name(entry.name)}</AppText>
            <AppText>{line(entry.label, entry.value)}</AppText>
          </View>
        ))}
        {offer && (
          <AppText>{`${ui.name(offer.title)} · ${money(ui, offer.valueMinor, offer.currency)}`}</AppText>
        )}
        <AppText tone="muted">
          {receipt
            ? line(ui.text('checkout.receipt.label'), ui.ltr(receipt))
            : ui.text('reconcile.noReceipt')}
        </AppText>
      </Card>
      <Expected
        state={state}
        noLoyalty={offer !== null && !offer.earnsLoyalty}
        flow={flow}
        tiles={tiles}
        ui={ui}
      />
      <FormFailure state={state} frame={frame} />
    </StaffScreen>
  );
}

/** What the purchase can earn, as the server said it, or that this is not known. */
function Expected({
  state,
  noLoyalty,
  flow,
  tiles,
  ui,
}: {
  state: Form;
  noLoyalty: boolean;
  flow: CheckoutFlow;
  tiles: Tile[];
  ui: Ui;
}) {
  const { preview, reviewed } = state;
  // The preview is not told of the offer: with one that gives no loyalty, its amounts would be untrue (D88-F03).
  if (noLoyalty) return <NoLoyalty ui={ui} />;
  if (!preview || preview.status === 'loading')
    return <LoadingState label={ui.text('till.review.loading')} />;
  if (preview.status === 'unavailable') {
    // The purchase itself may already be recorded: the one thing to do then is to ask again.
    if (state.unconfirmed) return null;
    const reason =
      preview.error && preview.error.code !== 'network' && describeError(ui.locale, preview.error);
    return (
      <View style={styles.tinted}>
        <AppText>{[reason, ui.text('till.review.unavailable')].filter(Boolean).join(' ')}</AppText>
        {preview.error && !state.busy && !state.unconfirmed && (
          <Button variant="link" label={ui.text('checkout.retry')} onPress={() => void flow.retryPreview()} />
        )}
      </View>
    );
  }
  const { options, excluded } = preview.value;
  const entered = new Set(reviewed?.programs?.map(({ programId }) => programId));
  const missing = ['missing_item_count', 'missing_spend', 'missing_transaction_spend'];
  // A visit card counts the total, so it is concerned as soon as a total was entered.
  const concerned = excluded.filter(
    ({ programId, reason }) =>
      !missing.includes(reason) &&
      (entered.has(programId) ||
        (reviewed?.transactionSpendMinor !== undefined && state.shown.includes(programId))),
  );
  return (
    <View style={styles.tinted}>
      <AppText variant="card" accessibilityRole="header">
        {ui.text(options.length === 0 ? 'till.review.nothing' : 'till.review.expected')}
      </AppText>
      <Credits options={options} tiles={tiles} ui={ui} />
      {concerned.map((program) => (
        <AppText key={program.programId} variant="supporting">
          {reasonText(program, ui)}
        </AppText>
      ))}
      {options.length > 0 && (
        <AppText variant="supporting" tone="muted">
          {ui.text('till.review.advice')}
        </AppText>
      )}
    </View>
  );
}

/** The credits of each option; several options are the customer's to choose between. */
export function Credits({
  options,
  tiles,
  ui,
}: {
  options: readonly { kind: string; programs: { programId: string; name: string; quantity: number }[] }[];
  tiles: readonly Tile[];
  ui: Ui;
}) {
  const choice = options.length > 1;
  return (
    <>
      {choice && <AppText>{ui.text('till.review.choice')}</AppText>}
      {options.map(({ programs }) => {
        const lines = programs.map((program) => creditIn(program, tiles, ui));
        const key = programs.map(({ programId }) => programId).join();
        if (choice) return <AppText key={key} variant="row">{`• ${lines.join(' + ')}`}</AppText>;
        return lines.map((credit) => (
          <AppText key={credit} variant="row">
            {credit}
          </AppText>
        ));
      })}
    </>
  );
}

export const NoLoyalty = ({ ui }: { ui: Ui }) => (
  <View style={styles.tinted}>
    <AppText>{ui.text('till.review.noLoyalty')}</AppText>
  </View>
);

const styles = StyleSheet.create({
  tinted: {
    gap: space[1],
    padding: space[4],
    borderRadius: radius.medium,
    backgroundColor: color['surface.tint'],
  },
});
