import { Pressable, StyleSheet, View } from 'react-native';
import type { SpendCurrency } from '@tornaki/domain/programs';
import type { MessageKey } from '@tornaki/i18n';
import { StaffScreen } from '../AppScreen';
import type { Tile } from '../cashier-tiles';
import {
  checkoutCanLeave,
  purchaseFormChanged,
  type CheckoutFlow,
  type CheckoutState,
  type TillProgram,
} from '../checkout-flow';
import { customerUi } from '../customer-ui';
import { describeError, describeUnconfirmed } from '../error-info';
import { useLeaveGuard } from '../leave-guard';
import { AppText, Banner, Button, ListRow, ScreenMessage, TextField } from '../ui';
import { color, radius, size, space } from '../ui/theme';
import { emblemIcon } from '../wallet/program-text';
import type { Frame } from './frame';
import { Stepper } from './Stepper';
import { fieldLabel, money, nameOf, receiptNeed } from './text';

/** The details of a purchase, for the chosen program first. Nothing is sent from here. */
export function PurchaseEntry({
  state,
  flow,
  frame,
  tiles,
}: {
  state: Extract<CheckoutState, { kind: 'form' }>;
  flow: CheckoutFlow;
  frame: Frame;
  tiles: Tile[];
}) {
  const ui = customerUi(frame.locale);
  const { fields, editing } = state;
  const locked = !checkoutCanLeave(state);
  const { guard, dialog } = useLeaveGuard(frame.locale, !locked && purchaseFormChanged(state));
  const problem = (field: string) => {
    const value = state.problems[field];
    if (!value) return undefined;
    if (value === 'nothing_entered') return ui.text('checkout.invalid.nothing');
    if (value === 'currency_conflict') return ui.text('error.selection_inputs_invalid');
    return ui.text(`checkout.invalid.${value}` as MessageKey, {
      example: frame.locale === 'ar' ? '4,50' : '4.50',
    });
  };
  const byId = new Map(state.programs.map((program) => [program.programId, program]));
  const shown = state.shown.flatMap((programId) => byId.get(programId) ?? []);
  const others = state.programs.filter(({ programId }) => !state.shown.includes(programId));
  const name = ({ programId }: TillProgram) => nameOf(programId, state.programs, tiles);
  const first = shown[0];
  const offer = state.offers.find(({ id }) => id === fields.offerId) ?? null;
  const needed = editing ? editing.receiptRequired : receiptNeed(offer);

  const setProgram = (programId: string, value: string) =>
    flow.setField((now) => ({ ...now, programs: { ...now.programs, [programId]: value } }));
  const setTotal = (currency: SpendCurrency, value: string) =>
    flow.setField((now) => ({ ...now, transactionSpend: { ...now.transactionSpend, [currency]: value } }));

  /** One total serves every visit card of its currency: it is asked for with the first of them. */
  const totals = new Set<SpendCurrency>();
  const field = (program: TillProgram) => {
    const { programId, input } = program;
    const label = fieldLabel(program, ui);
    if (input.kind === 'transaction_spend') {
      if (totals.has(input.currency)) return null;
      totals.add(input.currency);
      return (
        <TextField
          label={label}
          value={fields.transactionSpend[input.currency] ?? ''}
          error={problem(`transaction:${input.currency}`)}
          disabled={locked}
          leftToRight
          keyboardType="decimal-pad"
          onChangeText={(value) => setTotal(input.currency, value)}
        />
      );
    }
    const common = {
      label,
      name: `${name(program)}. ${label}`,
      value: fields.programs[programId] ?? '',
      error: problem(`program:${programId}`),
      disabled: locked,
    };
    return input.kind === 'item_quantity' ? (
      <Stepper
        {...common}
        program={name(program)}
        ui={ui}
        onChange={(value) => setProgram(programId, value)}
      />
    ) : (
      <TextField
        {...common}
        leftToRight
        keyboardType="decimal-pad"
        onChangeText={(value) => setProgram(programId, value)}
      />
    );
  };

  return (
    <>
      <StaffScreen
        key="entry"
        {...frame}
        back={{ ...frame.back, onPress: guard(frame.back.onPress) }}
        title={
          editing
            ? ui.text('checkout.reference', { reference: ui.ltr(editing.reference) })
            : first
              ? ui.name(name(first))
              : ui.text('checkout.new')
        }
        actions={
          <>
            <Button label={ui.text('checkout.review')} disabled={locked} onPress={() => void flow.review()} />
            <Button
              variant="secondary"
              label={ui.text('checkout.cancel')}
              disabled={locked}
              disabledReason={ui.text('app.back.held')}
              onPress={guard(flow.leave)}
            />
          </>
        }
      >
        {editing && <Banner tone="warning" message={ui.text('checkout.qr.editing')} />}
        {shown.map((program, index) => (
          <View key={program.programId} style={styles.program}>
            {(index > 0 || editing) && (
              <View style={styles.head}>
                <AppText variant="card" style={styles.name}>
                  {ui.name(name(program))}
                </AppText>
                {shown.length > 1 && (
                  <Button
                    variant="link"
                    label={ui.text('till.remove')}
                    name={ui.text('till.remove.name', { program: name(program) })}
                    disabled={locked}
                    onPress={() => flow.removeProgram(program.programId)}
                  />
                )}
              </View>
            )}
            {field(program)}
          </View>
        ))}
        {/* A total with no program of its own on show can only come from a sale being corrected. */}
        {(Object.entries(fields.transactionSpend) as [SpendCurrency, string][])
          .filter(([currency, value]) => value !== '' && !totals.has(currency))
          .map(([currency, value]) => (
            <TextField
              key={currency}
              label={ui.text('checkout.spend.label', { currency })}
              value={value}
              error={problem(`transaction:${currency}`)}
              disabled={locked}
              leftToRight
              keyboardType="decimal-pad"
              onChangeText={(text) => setTotal(currency, text)}
            />
          ))}
        {problem('form') && (
          <AppText variant="error" tone="error" accessibilityRole="alert">
            {problem('form')}
          </AppText>
        )}
        {others.length > 0 && !locked && (
          <View style={styles.group}>
            <AppText variant="card" accessibilityRole="header">
              {ui.text('till.add')}
            </AppText>
            {others.map((program) => (
              <ListRow
                key={program.programId}
                icon={emblemIcon(tiles.find((tile) => tile.programId === program.programId)?.emblem ?? '')}
                title={ui.name(name(program))}
                supporting={fieldLabel(program, ui)}
                onPress={() => flow.addProgram(program.programId)}
              />
            ))}
          </View>
        )}
        {!editing && state.offers.length > 0 && (
          <View style={styles.group}>
            <AppText variant="card" accessibilityRole="header">
              {ui.text('checkout.offer.label')}
            </AppText>
            {[null, ...state.offers].map((option) => {
              const selected = (option?.id ?? null) === fields.offerId;
              return (
                <Pressable
                  key={option?.id ?? 'none'}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: locked }}
                  disabled={locked}
                  onPress={() => flow.setField((now) => ({ ...now, offerId: option?.id ?? null }))}
                  style={[styles.choice, selected && styles.chosen]}
                >
                  <AppText>
                    {option
                      ? `${ui.name(option.title)} · ${money(ui, option.valueMinor, option.currency)}`
                      : ui.text('checkout.offer.none')}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        )}
        <TextField
          label={ui.text(needed === false ? 'checkout.receipt.optional' : 'checkout.receipt.label')}
          hint={needed === false ? undefined : ui.text(needed ? 'till.receipt.later' : 'till.receipt.maybe')}
          autoCapitalize="characters"
          autoCorrect={false}
          value={fields.receiptReference}
          disabled={locked}
          leftToRight
          onChangeText={(receiptReference) => flow.setField((now) => ({ ...now, receiptReference }))}
        />
        <FormFailure state={state} frame={frame} />
      </StaffScreen>
      {dialog}
    </>
  );
}

/** Why the purchase was not issued, or that this is not known yet. */
export function FormFailure({
  state,
  frame,
}: {
  state: Extract<CheckoutState, { kind: 'form' }>;
  frame: Frame;
}) {
  const message = state.unconfirmed
    ? describeUnconfirmed(frame.locale, state.error)
    : state.error && describeError(frame.locale, state.error);
  return (
    message && (
      <ScreenMessage>
        <Banner tone="error" message={message} />
      </ScreenMessage>
    )
  );
}

const styles = StyleSheet.create({
  program: { gap: space[1] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  name: { flex: 1 },
  group: { gap: space[2] },
  choice: {
    minHeight: size.row,
    justifyContent: 'center',
    paddingHorizontal: space[4],
    paddingVertical: space[2],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.control'],
    backgroundColor: color['surface.card'],
  },
  chosen: { borderColor: color['action.primary.background'], backgroundColor: color['surface.tint'] },
});
