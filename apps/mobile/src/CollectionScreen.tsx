import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatSpend } from '@tornaki/domain/programs';
import { isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { StaffScreen } from './AppScreen';
import {
  clock,
  collectionCanClose,
  collectionCanGoBack,
  noteWritten,
  secondsLeft,
  type AttemptView,
  type CollectionFlow,
} from './collection-flow';
import { describeError, describeUnconfirmed } from './error-info';
import { useLeaveGuard } from './leave-guard';
import { QrCode } from './QrCode';
import { LTR_FIELD, startAligned } from './text-direction';
import { Banner, Button, ScreenMessage } from './ui';

/**
 * The cashier's reward collection screen (phase 05; business flow: Completion, collection, and history).
 * Code entry, the exact reward to hand over, the single-use collection QR with its server-timed
 * countdown, reissue after expiry, cancel, and "customer left without confirming". It never shows who
 * the customer is (D12) and can never record the collection itself (D7).
 */
export function CollectionScreen({
  flow,
  locale,
  timeZone,
  shopName,
}: {
  flow: CollectionFlow;
  locale: Locale;
  /** Null when the shop's programs do not tell it: times are then the phone's, and say so. */
  timeZone: string | null;
  shopName?: string;
}) {
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);
  const align = startAligned(locale);
  const [, tick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    const subscription = AppState.addEventListener('change', (status) =>
      flow.setForeground(status === 'active'),
    );
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [flow]);

  const { guard, dialog } = useLeaveGuard(locale, collectionCanClose(state) && noteWritten(state));

  if (state.kind === 'closed') return null;
  const ltr = (value: string) => (locale === 'ar' ? isolateLtr(value) : value);
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      ...(timeZone
        ? { dateStyle: 'medium', timeStyle: 'short', timeZone }
        : {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            timeZoneName: 'short',
          }),
    }).format(new Date(iso));
  const rewardText = (reward: AttemptView['reward']) =>
    reward.kind === 'item'
      ? reward.description
      : reward.percent !== null
        ? `${reward.description} (${reward.percent}%)`
        : `${reward.description} (${ltr(formatSpend(reward.amountMinor ?? 0, reward.currency ?? 'USD', locale))})`;

  const busy = state.kind === 'entry' ? state.busy : state.busy !== null;
  const frame = {
    locale,
    context: shopName,
    back: { onPress: flow.back, held: !collectionCanGoBack(state) },
  };
  const toPrograms = (
    <Button
      variant="secondary"
      label={text('cashierReward.done')}
      disabled={!collectionCanClose(state)}
      disabledReason={text('app.back.held')}
      onPress={guard(flow.close)}
    />
  );

  if (state.kind === 'entry') {
    return (
      <StaffScreen
        key="entry"
        {...frame}
        title={text('cashierReward.verify')}
        actions={
          <>
            <Button
              label={text(state.unconfirmed ? 'signIn.retry' : 'cashierReward.code.submit')}
              busy={state.busy}
              busyLabel={text('signIn.loading')}
              disabled={state.code.length !== 6}
              onPress={() => void flow.verify()}
            />
            {toPrograms}
          </>
        }
      >
        <Text style={[styles.label, align]}>{text('cashierReward.code.label')}</Text>
        <TextInput
          accessibilityLabel={text('cashierReward.code.label')}
          value={state.code}
          onChangeText={flow.setCode}
          editable={!state.busy && !state.unconfirmed}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={6}
          style={[styles.input, styles.code, LTR_FIELD]}
        />
        {state.error && (
          <ScreenMessage>
            <Banner
              tone="error"
              message={
                state.unconfirmed
                  ? describeUnconfirmed(locale, state.error)
                  : describeError(locale, state.error)
              }
            />
          </ScreenMessage>
        )}
      </StaffScreen>
    );
  }

  const { attempt, unconfirmed } = state;
  // While one command is on its way or unanswered, only that one can be sent (again).
  const blocked = (command: 'qr' | 'report' | 'cancel') =>
    (busy && state.busy !== command) || (unconfirmed !== null && unconfirmed !== command);
  const qrSeconds = state.qr ? secondsLeft(state.qr.expiresAt, state.skewMs) : 0;
  const reservedSeconds = secondsLeft(attempt.activeUntil, state.skewMs);
  const expired =
    attempt.status === 'expired' || (attempt.status === 'qr_issued' && state.qr !== null && qrSeconds === 0);
  // The one next step, then what else may be done.
  const next =
    attempt.status === 'reserved'
      ? text('cashierReward.showQr')
      : (expired && attempt.canReissue) || (attempt.status === 'qr_issued' && (expired || !state.qr))
        ? text('cashierReward.qr.reissue')
        : null;
  const canReport =
    attempt.status === 'qr_issued' || (attempt.status === 'expired' && attempt.endReason === 'qr_expired');
  return (
    <>
      <StaffScreen
        key="attempt"
        {...frame}
        title={text('cashierReward.handOver', { reward: rewardText(attempt.reward) })}
        actions={
          <>
            {next && (
              <Button
                label={next}
                busy={state.busy === 'qr'}
                busyLabel={text('signIn.loading')}
                disabled={blocked('qr')}
                onPress={() => void flow.issueQr()}
              />
            )}
            {canReport && (
              <Button
                variant="secondary"
                label={text('cashierReward.report')}
                busy={state.busy === 'report'}
                disabled={blocked('report')}
                onPress={() => void flow.reportHandover()}
              />
            )}
            {(attempt.status === 'reserved' || attempt.status === 'qr_issued') && (
              <Button
                variant="secondary"
                label={text('cashierReward.cancel')}
                busy={state.busy === 'cancel'}
                disabled={blocked('cancel')}
                onPress={() => void flow.cancel()}
              />
            )}
            {toPrograms}
          </>
        }
      >
        <Text style={[styles.muted, align]}>
          {text('cashierReward.program', { program: attempt.reward.programName })}
        </Text>
        <Text style={[styles.muted, align]}>
          {text('cashierReward.deadline', { date: date(attempt.collectionDeadline) })}
        </Text>

        {attempt.status === 'reserved' && (
          <Text style={[styles.badge, align]}>
            {text('cashierReward.reserved', { time: ltr(clock(reservedSeconds)) })}
          </Text>
        )}

        {attempt.status === 'qr_issued' && state.qr && !expired && (
          <View style={styles.qrBlock} accessibilityLiveRegion="polite">
            <Text style={[styles.label, styles.center]}>{text('cashierReward.qr.title')}</Text>
            <QrCode
              value={state.qr.url}
              size={260}
              label={text('cashierReward.qr.accessible', { seconds: qrSeconds })}
            />
            <Text style={[styles.countdown, styles.center]}>
              {text('cashierReward.qr.countdown', { time: ltr(clock(qrSeconds)) })}
            </Text>
          </View>
        )}

        {attempt.status === 'qr_issued' && !state.qr && (
          <Text style={[styles.alert, styles.warning, align]}>{text('cashierReward.qr.lost')}</Text>
        )}

        {expired && (
          <Text style={[styles.alert, styles.warning, align]}>
            {text(
              attempt.endReason === 'reservation_expired'
                ? 'cashierReward.reservationEnded'
                : 'cashierReward.qr.expired',
            )}
          </Text>
        )}

        {attempt.status === 'confirmed' && (
          <Text accessibilityRole="alert" style={[styles.alert, styles.success, align]}>
            {text('cashierReward.confirmed')}
          </Text>
        )}
        {attempt.status === 'cancelled' && (
          <Text style={[styles.alert, styles.info, align]}>{text('cashierReward.cancelled')}</Text>
        )}
        {attempt.status === 'handover_review' && (
          <Text style={[styles.alert, styles.info, align]}>{text('cashierReward.reported')}</Text>
        )}

        {state.error && (
          <ScreenMessage>
            <View style={styles.stack}>
              <Banner
                tone="error"
                message={
                  unconfirmed ? describeUnconfirmed(locale, state.error) : describeError(locale, state.error)
                }
              />
              {unconfirmed && (
                <Button variant="secondary" label={text('signIn.retry')} onPress={() => void flow.retry()} />
              )}
            </View>
          </ScreenMessage>
        )}

        {canReport && (
          <View style={styles.stack}>
            <Text style={[styles.label, align]}>{text('cashierReward.reportNote')}</Text>
            <TextInput
              accessibilityLabel={text('cashierReward.reportNote')}
              value={state.note}
              onChangeText={flow.setNote}
              editable={!busy && unconfirmed !== 'report'}
              maxLength={500}
              style={[styles.input, align]}
            />
          </View>
        )}
      </StaffScreen>
      {dialog}
    </>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
  label: { fontSize: 16, fontWeight: '600', color: roles['text.primary'] },
  muted: { fontSize: 14, color: roles['text.muted'] },
  center: { textAlign: 'center' },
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
  code: { letterSpacing: 8, textAlign: 'center', fontSize: 24 },
  badge: {
    alignSelf: 'flex-start',
    fontSize: 14,
    fontWeight: '600',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
    color: roles['status.info.text'],
    backgroundColor: roles['status.info.background'],
  },
  qrBlock: { alignItems: 'center', gap: 8 },
  countdown: { fontSize: 18, fontWeight: '700', color: roles['text.primary'] },
  alert: { borderRadius: 8, padding: 12, fontSize: 15 },
  info: { color: roles['status.info.text'], backgroundColor: roles['status.info.background'] },
  warning: { color: roles['status.warning.text'], backgroundColor: roles['status.warning.background'] },
  success: { color: roles['status.success.text'], backgroundColor: roles['status.success.background'] },
});
