import { StyleSheet, View } from 'react-native';
import type { PreferenceCommand } from '@tornaki/domain/messaging';
import type { MessageKey } from '@tornaki/i18n';
import type { Ui } from '../customer-page';
import { describeError, type ErrorInfo } from '../error-info';
import type { PreferencesFlow, PreferencesNotice, PreferencesState } from '../preferences-flow';
import { AppText, Banner, Button, ScreenMessage } from '../ui';
import { space } from '../ui/theme';

/** What the pages of *Messages from shops* say about a change and about a failed read (decision 80). */
export interface PreferencesPageProps {
  ui: Ui;
  flow: PreferencesFlow;
  state: PreferencesState;
}

const OWN_ERRORS = new Set([
  'brand_not_found',
  'program_not_found',
  'wording_unknown',
  'wording_not_approved',
]);

export const preferenceError = (ui: Ui, error: ErrorInfo) =>
  error.code && OWN_ERRORS.has(error.code)
    ? ui.text(`prefs.error.${error.code}` as MessageKey)
    : describeError(ui.locale, error);

/** The change in words, as part of a sentence: "turn off marketing from Cedar Cup". */
export function changeText(ui: Ui, command: PreferenceCommand): string {
  if (command.kind === 'consent')
    return ui.text(command.granted ? 'prefs.action.consentOn' : 'prefs.action.consentOff', {
      brand: ui.name(command.brandName),
    });
  if (command.kind === 'brandMute')
    return ui.text(command.muted ? 'prefs.action.brandMute' : 'prefs.action.brandUnmute', {
      brand: ui.name(command.brandName),
    });
  return ui.text(command.muted ? 'prefs.action.programMute' : 'prefs.action.programUnmute', {
    program: ui.name(command.programName),
  });
}

function noticeText(ui: Ui, notice: PreferencesNotice): string {
  if (notice.kind === 'error') return ui.text('prefs.refused', { reason: preferenceError(ui, notice.error) });
  const params = Object.entries(notice.params ?? {}).map(([key, value]) => [key, ui.name(value)]);
  const text = ui.text(notice.key, Object.fromEntries(params));
  // Marketing is confirmed to be off: that costs the customer nothing (C5-D06).
  const { about } = notice;
  const withdrawn = notice.kind === 'success' && about?.kind === 'consent' && !about.granted;
  return withdrawn ? `${text} ${ui.text('messages.stillEarn')}` : text;
}

/**
 * The result of a change, or that nobody knows it: then the same change can be sent again, what is saved can be read,
 * and after that the change can be given up. While it is on its way its own switch says so.
 */
export function ChangeMessage({ ui, flow, state }: PreferencesPageProps) {
  const { pending, notice } = state;
  if (!pending || (pending.status === 'sending' && !pending.repeated))
    return (
      notice &&
      !pending && (
        <ScreenMessage about={notice}>
          <View testID="prefs-notice">
            <Banner tone={notice.kind} message={noticeText(ui, notice)} />
          </View>
        </ScreenMessage>
      )
    );
  const { status } = pending;
  return (
    <ScreenMessage about={notice}>
      <View style={styles.stack} testID="prefs-uncertain">
        <Banner
          alert
          tone="warning"
          message={ui.text('messages.unconfirmed', { action: changeText(ui, pending.command) })}
        />
        {notice && (
          <AppText accessibilityLiveRegion="polite">
            {/* Not "Not saved": the reason speaks of this attempt, and an earlier one may have been saved. */}
            {notice.kind === 'error' ? preferenceError(ui, notice.error) : noticeText(ui, notice)}
          </AppText>
        )}
        <Button
          label={ui.text('prefs.retry')}
          busy={status === 'sending'}
          busyLabel={ui.text('prefs.saving')}
          disabled={status === 'checking'}
          onPress={() => void flow.retry()}
        />
        <Button
          variant="secondary"
          label={ui.text('prefs.check')}
          busy={status === 'checking'}
          disabled={status === 'sending'}
          busyLabel={ui.text('signIn.loading')}
          onPress={() => void flow.check()}
        />
        {pending.checked && status === 'unknown' && (
          <Button variant="secondary" label={ui.text('prefs.dismiss')} onPress={() => flow.dismiss()} />
        )}
      </View>
    </ScreenMessage>
  );
}

/** The last read failed: what is shown is from an earlier one. */
export function OutdatedPreferences({ ui, flow, state }: PreferencesPageProps) {
  if (state.status !== 'failed' || state.brands.length === 0) return null;
  const reason = preferenceError(ui, state.error ?? {});
  return (
    <ScreenMessage about={state.error}>
      <View style={styles.stack} testID="prefs-outdated">
        <Banner alert tone="warning" message={ui.text('access.stale', { reason })} />
        <Button variant="secondary" label={ui.text('signIn.retry')} onPress={() => void flow.load()} />
      </View>
    </ScreenMessage>
  );
}

const styles = StyleSheet.create({ stack: { gap: space[2] } });
