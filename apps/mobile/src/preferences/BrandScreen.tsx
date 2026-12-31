import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { MessageKey } from '@tornaki/i18n';
import { CustomerScreen } from '../AppScreen';
import type { Ui } from '../customer-page';
import {
  consentWording,
  type BrandRow,
  type ConsentWording,
  type PreferencesFlow,
} from '../preferences-flow';
import { AppText, Banner, Button, Card, ListRow, LoadingState, Switch } from '../ui';
import { space } from '../ui/theme';
import { ChangeMessage, OutdatedPreferences, type PreferencesPageProps } from './PreferenceMessages';

/** Why marketing cannot be turned on now. */
const WHY_NOT: Record<ConsentWording['status'], MessageKey> = {
  current: 'prefs.wording.title',
  checking: 'messages.wording.checking',
  failed: 'messages.wording.failed',
  refused: 'messages.wording.refused',
  unavailable: 'prefs.wording.unavailable',
};

/** One switch of the page: a change without the state it asks for. */
type Control =
  | { kind: 'consent' | 'brandMute'; brandId: string }
  | { kind: 'programMute'; brandId: string; programId: string };
/** Whether two changes belong to the same switch. */
const sameControl = (a: Control, b: Control) =>
  a.kind === b.kind &&
  a.brandId === b.brandId &&
  (a.kind !== 'programMute' || b.kind !== 'programMute' || a.programId === b.programId);

/**
 * CUS-06-081, the messages of one brand (decision 80, C5-D02 to D04): the text to agree to, directly above the one
 * switch for offers and reminders; and apart from it the mutes, which never change the consent. Each switch shows what
 * the server confirmed and sends its own change at once; what became of it stands under it.
 */
export function BrandScreen({
  brand,
  onBack,
  ...page
}: PreferencesPageProps & { brand: BrandRow; onBack: () => void }) {
  const { ui, flow, state } = page;
  const { pending } = state;
  const name = ui.name(brand.brandName);
  const wording = consentWording(state, ui.locale);
  const about = pending?.command ?? state.notice?.about;

  const { brandId, brandName } = brand;
  const consent = { kind: 'consent', brandId, brandName } as const;
  const brandMute = { kind: 'brandMute', brandId, brandName } as const;
  const programMute = (program: BrandRow['programs'][number]) =>
    ({ kind: 'programMute', brandId, programId: program.programId, programName: program.name }) as const;
  /** What became of a change stands under its switch; of one made elsewhere, at the top. */
  const elsewhere =
    about?.brandId !== brandId ||
    (about.kind === 'programMute' && !brand.programs.some(({ programId }) => programId === about.programId));
  const under = (control: Control) => about && sameControl(control, about) && <ChangeMessage {...page} />;

  const change = (control: Control) => ({
    busy: pending?.status === 'sending' && sameControl(pending.command, control),
    busyLabel: ui.text('prefs.saving'),
    disabled: pending !== null && !(pending.status === 'sending' && sameControl(pending.command, control)),
    disabledReason: pending && pending.status !== 'sending' ? ui.text('prefs.locked') : undefined,
  });
  const inWords = (on: boolean) => ui.text(on ? 'messages.switch.on' : 'messages.switch.off');
  const consentChange = change(consent);
  /** Turning on needs the text that is on this page now. Turning off never needs one. */
  const canTurn = brand.consented || wording.status === 'current';

  return (
    <CustomerScreen
      locale={ui.locale}
      title={ui.text('messages.brand.title', { brand: name })}
      back={{ onPress: onBack }}
    >
      <AppText tone="muted">{ui.text('messages.brand.lead')}</AppText>
      <OutdatedPreferences {...page} />
      {elsewhere && <ChangeMessage {...page} />}

      <Group>
        {brand.consented ? (
          <Banner tone="info" icon="bell" message={ui.text('messages.brand.on', { brand: name })} />
        ) : (
          <WordingToAgreeTo ui={ui} flow={flow} wording={wording} />
        )}
        <Switch
          {...consentChange}
          label={ui.text('messages.consent.label')}
          name={`${ui.text('messages.consent.label')}, ${name}`}
          supporting={brand.consented && brand.brandMuted ? ui.text('prefs.brand.mutedNote') : undefined}
          value={brand.consented}
          stateLabel={inWords(brand.consented)}
          disabled={consentChange.disabled || (!consentChange.busy && !canTurn)}
          disabledReason={
            consentChange.disabledReason ?? (canTurn ? undefined : ui.text(WHY_NOT[wording.status]))
          }
          onChange={(granted) => {
            if (!granted) void flow.send({ ...consent, granted });
            else if (wording.status === 'current')
              void flow.send({ ...consent, granted, wordingId: wording.wording.id });
          }}
        />
        {under(consent)}
      </Group>

      <Group>
        <AppText variant="section" accessibilityRole="header">
          {ui.text('messages.mute.title')}
        </AppText>
        <AppText tone="muted">{ui.text('messages.mute.about')}</AppText>
        <Switch
          {...change(brandMute)}
          label={ui.text('prefs.brand.mute', { brand: name })}
          value={brand.brandMuted}
          stateLabel={inWords(brand.brandMuted)}
          onChange={(muted) => void flow.send({ ...brandMute, muted })}
        />
        {under(brandMute)}
        {brand.programs.map((program) => {
          const control = programMute(program);
          return (
            <Group key={program.programId}>
              <Switch
                {...change(control)}
                label={ui.text('prefs.program.mute', { program: ui.name(program.name) })}
                value={program.muted}
                stateLabel={inWords(program.muted)}
                onChange={(muted) => void flow.send({ ...control, muted })}
              />
              {under(control)}
            </Group>
          );
        })}
      </Group>

      <ListRow icon="bell" title={ui.text('messages.device.row')} onPress={flow.openDevice} />
    </CustomerScreen>
  );
}

const Group = ({ children }: { children: ReactNode }) => <View style={styles.group}>{children}</View>;

/** The text itself, or why there is none and marketing cannot be turned on. */
function WordingToAgreeTo({ ui, flow, wording }: { ui: Ui; flow: PreferencesFlow; wording: ConsentWording }) {
  if (wording.wording)
    return (
      <View testID="consent-wording">
        <Card>
          <AppText variant="card">{ui.text('prefs.wording.title')}</AppText>
          <AppText>{wording.wording.body}</AppText>
          {wording.wording.legalStatus === 'synthetic_v0' && (
            <AppText variant="supporting" tone="muted">
              {ui.text('prefs.wording.synthetic')}
            </AppText>
          )}
        </Card>
      </View>
    );
  const why = ui.text(WHY_NOT[wording.status]);
  if (wording.status === 'checking') return <LoadingState label={why} />;
  // After a failed read the notice at the top already offers to read again.
  if (wording.status !== 'refused') return <Banner tone="info" message={why} />;
  return (
    <>
      <Banner tone="warning" message={why} />
      <Button
        variant="secondary"
        label={ui.text('messages.wording.reload')}
        onPress={() => void flow.load()}
      />
    </>
  );
}

const styles = StyleSheet.create({ group: { gap: space[2] } });
