import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatSpend } from '@tornaki/domain/programs';
import { isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { clock, secondsLeft, type AttemptView, type CollectionFlow } from './collection-flow';
import { describeError } from './error-info';
import { QrCode } from './QrCode';
import { LTR_FIELD, startAligned } from './text-direction';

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
}: {
  flow: CollectionFlow;
  locale: Locale;
  timeZone: string;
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

  if (state.kind === 'closed') return null;
  const ltr = (value: string) => (locale === 'ar' ? isolateLtr(value) : value);
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(new Date(iso));
  const rewardText = (reward: AttemptView['reward']) =>
    reward.kind === 'item'
      ? reward.description
      : reward.percent !== null
        ? `${reward.description} (${reward.percent}%)`
        : `${reward.description} (${ltr(formatSpend(reward.amountMinor ?? 0, reward.currency ?? 'USD', locale))})`;

  if (state.kind === 'entry') {
    return (
      <View style={styles.panel}>
        <Text accessibilityRole="header" style={[styles.title, align]}>
          {text('cashierReward.verify')}
        </Text>
        <Text style={[styles.label, align]}>{text('cashierReward.code.label')}</Text>
        <TextInput
          accessibilityLabel={text('cashierReward.code.label')}
          value={state.code}
          onChangeText={flow.setCode}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={6}
          style={[styles.input, styles.code, LTR_FIELD]}
        />
        {state.error && (
          <Text accessibilityRole="alert" style={[styles.alert, styles.error, align]}>
            {describeError(locale, state.error)}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={state.busy || state.code.length !== 6}
          onPress={() => void flow.verify()}
          style={[styles.primary, (state.busy || state.code.length !== 6) && styles.disabled]}
        >
          <Text style={styles.primaryText}>
            {state.busy ? text('signIn.loading') : text('cashierReward.code.submit')}
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={flow.close} style={styles.secondary}>
          <Text style={styles.secondaryText}>{text('cashierReward.done')}</Text>
        </Pressable>
      </View>
    );
  }

  const { attempt } = state;
  const qrSeconds = state.qr ? secondsLeft(state.qr.expiresAt, state.skewMs) : 0;
  const reservedSeconds = secondsLeft(attempt.activeUntil, state.skewMs);
  const expired =
    attempt.status === 'expired' || (attempt.status === 'qr_issued' && state.qr !== null && qrSeconds === 0);
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={[styles.title, align]}>
        {text('cashierReward.handOver', { reward: rewardText(attempt.reward) })}
      </Text>
      <Text style={[styles.muted, align]}>
        {text('cashierReward.program', { program: attempt.reward.programName })}
      </Text>
      <Text style={[styles.muted, align]}>
        {text('cashierReward.deadline', { date: date(attempt.collectionDeadline) })}
      </Text>

      {attempt.status === 'reserved' && (
        <>
          <Text style={[styles.badge, align]}>
            {text('cashierReward.reserved', { time: ltr(clock(reservedSeconds)) })}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={state.busy !== null}
            onPress={() => void flow.issueQr()}
            style={[styles.primary, state.busy !== null && styles.disabled]}
          >
            <Text style={styles.primaryText}>{text('cashierReward.showQr')}</Text>
          </Pressable>
        </>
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

      {(expired || (attempt.status === 'qr_issued' && !state.qr)) && (
        <>
          {expired && (
            <Text style={[styles.alert, styles.warning, align]}>{text('cashierReward.qr.expired')}</Text>
          )}
          {(attempt.canReissue || attempt.status === 'qr_issued') && (
            <Pressable
              accessibilityRole="button"
              disabled={state.busy !== null}
              onPress={() => void flow.issueQr()}
              style={[styles.primary, state.busy !== null && styles.disabled]}
            >
              <Text style={styles.primaryText}>{text('cashierReward.qr.reissue')}</Text>
            </Pressable>
          )}
        </>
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
        <View style={styles.stack}>
          <Text accessibilityRole="alert" style={[styles.alert, styles.error, align]}>
            {describeError(locale, state.error)}
          </Text>
          {(state.error.code === 'network' || state.error.code === undefined) && (
            <Pressable accessibilityRole="button" onPress={() => void flow.retry()} style={styles.secondary}>
              <Text style={styles.secondaryText}>{text('signIn.retry')}</Text>
            </Pressable>
          )}
        </View>
      )}

      {(attempt.status === 'qr_issued' ||
        (attempt.status === 'expired' && attempt.endReason === 'qr_expired')) && (
        <View style={styles.stack}>
          <Text style={[styles.label, align]}>{text('cashierReward.reportNote')}</Text>
          <TextInput
            accessibilityLabel={text('cashierReward.reportNote')}
            value={state.note}
            onChangeText={flow.setNote}
            maxLength={500}
            style={[styles.input, align]}
          />
          <Pressable
            accessibilityRole="button"
            disabled={state.busy !== null}
            onPress={() => void flow.reportHandover()}
            style={[styles.secondary, state.busy !== null && styles.disabled]}
          >
            <Text style={styles.secondaryText}>{text('cashierReward.report')}</Text>
          </Pressable>
        </View>
      )}

      {(attempt.status === 'reserved' || attempt.status === 'qr_issued') && (
        <Pressable
          accessibilityRole="button"
          disabled={state.busy !== null}
          onPress={() => void flow.cancel()}
          style={styles.secondary}
        >
          <Text style={styles.secondaryText}>{text('cashierReward.cancel')}</Text>
        </Pressable>
      )}
      {state.busy && <ActivityIndicator color={roles['action.primary.background']} />}
      <Pressable accessibilityRole="button" onPress={flow.close} style={styles.secondary}>
        <Text style={styles.secondaryText}>{text('cashierReward.done')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: roles['surface.card'],
    borderColor: roles['border.decorative'],
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    gap: 12,
    marginTop: 16,
  },
  stack: { gap: 8 },
  title: { fontSize: 20, fontWeight: '700', color: roles['text.primary'] },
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
  primary: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: roles['action.primary.background'],
  },
  primaryText: { color: roles['action.primary.text'], fontSize: 16, fontWeight: '700' },
  secondary: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: roles['action.secondary.border'],
  },
  secondaryText: { color: roles['action.secondary.border'], fontSize: 16, fontWeight: '600' },
  disabled: { backgroundColor: roles['control.disabled'], borderColor: roles['control.disabled'] },
  alert: { borderRadius: 8, padding: 12, fontSize: 15 },
  error: { color: roles['status.error.text'], backgroundColor: roles['status.error.background'] },
  info: { color: roles['status.info.text'], backgroundColor: roles['status.info.background'] },
  warning: { color: roles['status.warning.text'], backgroundColor: roles['status.warning.background'] },
  success: { color: roles['status.success.text'], backgroundColor: roles['status.success.background'] },
});
