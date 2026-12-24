import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import type { PreferenceCommand } from '@tornaki/domain/messaging';
import { isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { describeError } from './error-info';
import type { NotificationAdapter, OsPermission } from './notifications';
import type { PreferencesFlow } from './preferences-flow';
import { startAligned } from './text-direction';

const PREF_ERRORS = new Set([
  'brand_not_found',
  'program_not_found',
  'wording_unknown',
  'wording_not_approved',
]);

/**
 * Profile · Preferences in the app (owner decision 61; docs/ux/screens.md): the device's notification
 * permission as this build can read it, the wording to agree to, and per brand its marketing consent, its
 * mute and its programs' mutes. One change at a time; an unconfirmed change offers Retry (the same change,
 * never the opposite) and Check (what is saved). The flow outlives this screen for the whole session.
 */
export function PreferencesScreen({
  locale,
  flow,
  notifications,
}: {
  locale: Locale;
  flow: PreferencesFlow;
  notifications: NotificationAdapter;
}) {
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  const [permission, setPermission] = useState<OsPermission | null>(null);
  useEffect(() => {
    let active = true;
    const read = () =>
      void notifications.permission().then(
        (value) => active && setPermission(value),
        () => active && setPermission('unknown'),
      );
    read();
    if (flow.getState().brands.length === 0 && flow.getState().pending === null) void flow.load();
    const subscription = AppState.addEventListener('change', (status) => {
      if (status !== 'active') return;
      read();
      void flow.refresh();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [flow, notifications]);

  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);
  const align = startAligned(locale);
  const ltr = (value: string) => (locale === 'ar' ? isolateLtr(value) : value);
  const describe = (error: { code?: string }) =>
    error.code && PREF_ERRORS.has(error.code)
      ? text(`prefs.error.${error.code}` as MessageKey)
      : describeError(locale, error);
  const wording = state.wordings.find((candidate) => candidate.language === locale) ?? null;
  /** Turning marketing on needs the wording it agrees to; turning it off never does. */
  const canConsent = state.consentAvailable && wording !== null;
  const busy = state.pending !== null;
  const action = (command: PreferenceCommand) => {
    if (command.kind === 'consent')
      return text(command.granted ? 'prefs.action.consentOn' : 'prefs.action.consentOff', {
        brand: ltr(command.brandName),
      });
    if (command.kind === 'brandMute')
      return text(command.muted ? 'prefs.action.brandMute' : 'prefs.action.brandUnmute', {
        brand: ltr(command.brandName),
      });
    return text(command.muted ? 'prefs.action.programMute' : 'prefs.action.programUnmute', {
      program: ltr(command.programName),
    });
  };
  const permissionKey: Record<OsPermission, MessageKey> = {
    granted: 'prefs.device.granted',
    denied: 'prefs.device.denied',
    unknown: 'prefs.device.unknown',
    unavailable: 'prefs.device.unavailable',
  };
  const notice = state.notice;

  return (
    <View style={styles.panel} testID="preferences-screen">
      <Text accessibilityRole="header" style={[styles.title, align]}>
        {text('prefs.title')}
      </Text>
      <Text style={[styles.body, align]}>{text('prefs.intro')}</Text>
      <Text style={[styles.muted, align]}>{text('prefs.channels')}</Text>
      <Text style={[styles.muted, align]}>{text('prefs.consentVsMute')}</Text>
      <Text style={[styles.muted, align]}>{text('prefs.transactional')}</Text>

      <View style={styles.card}>
        <Text style={[styles.label, align]}>{text('prefs.device.title')}</Text>
        {permission === null ? (
          <ActivityIndicator color={roles['action.primary.background']} />
        ) : (
          <Text style={[styles.body, align]} testID={`device-permission-${permission}`}>
            {text(permissionKey[permission])}
          </Text>
        )}
        <Text style={[styles.muted, align]}>{text('prefs.device.note')}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void notifications.openSettings().catch(() => undefined)}
          style={styles.secondary}
        >
          <Text style={styles.secondaryText}>{text('prefs.device.settings')}</Text>
        </Pressable>
      </View>

      {state.status === 'ready' &&
        (state.consentAvailable && wording ? (
          <View style={styles.card} testID="consent-wording">
            <Text style={[styles.label, align]}>{text('prefs.wording.title')}</Text>
            <Text style={[styles.body, align]}>{wording.body}</Text>
            {wording.legalStatus === 'synthetic_v0' && (
              <Text style={[styles.muted, align]}>{text('prefs.wording.synthetic')}</Text>
            )}
          </View>
        ) : (
          <Text style={[styles.alert, styles.info, align]}>{text('prefs.wording.unavailable')}</Text>
        ))}

      {state.pending?.status === 'unknown' && (
        <View style={styles.stack} testID="prefs-uncertain">
          <Text accessibilityRole="alert" style={[styles.alert, styles.warning, align]}>
            {text('prefs.uncertain', { action: action(state.pending.command) })}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => void flow.retry()} style={styles.primary}>
            <Text style={styles.primaryText}>{text('prefs.retry')}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => void flow.check()} style={styles.secondary}>
            <Text style={styles.secondaryText}>{text('prefs.check')}</Text>
          </Pressable>
          {state.pending.checked && (
            <Pressable accessibilityRole="button" onPress={() => flow.dismiss()} style={styles.secondary}>
              <Text style={styles.secondaryText}>{text('prefs.dismiss')}</Text>
            </Pressable>
          )}
          <Text style={[styles.muted, align]}>{text('prefs.locked')}</Text>
        </View>
      )}
      {(state.pending?.status === 'sending' || state.pending?.status === 'checking') && (
        <Text accessibilityLiveRegion="polite" style={[styles.muted, align]}>
          {text('prefs.saving')}
        </Text>
      )}
      {notice && (
        <Text
          accessibilityRole={notice.kind === 'error' ? 'alert' : 'text'}
          accessibilityLiveRegion="polite"
          testID="prefs-notice"
          style={[
            styles.alert,
            notice.kind === 'success' ? styles.success : notice.kind === 'error' ? styles.error : styles.info,
            align,
          ]}
        >
          {notice.kind === 'error'
            ? text('prefs.refused', { reason: describe(notice.error) })
            : text(
                notice.key,
                Object.fromEntries(
                  Object.entries(notice.params ?? {}).map(([key, value]) => [key, ltr(value)]),
                ),
              )}
        </Text>
      )}

      {state.status === 'loading' && state.brands.length === 0 && (
        <View style={styles.stack} accessibilityLiveRegion="polite">
          <ActivityIndicator color={roles['action.primary.background']} />
          <Text style={[styles.muted, align]}>{text('prefs.loading')}</Text>
        </View>
      )}
      {state.status === 'failed' && (
        <View style={styles.stack}>
          <Text accessibilityRole="alert" style={[styles.alert, styles.error, align]}>
            {describe(state.error ?? {})}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => void flow.load()} style={styles.secondary}>
            <Text style={styles.secondaryText}>{text('signIn.retry')}</Text>
          </Pressable>
        </View>
      )}
      {state.status === 'ready' && state.brands.length === 0 && (
        <Text style={[styles.body, align]}>{text('prefs.empty')}</Text>
      )}

      {state.brands.map((brand) => (
        <View key={brand.brandId} style={styles.card} testID={`brand-${brand.brandId}`}>
          <Text style={[styles.cardTitle, align]}>{ltr(brand.brandName)}</Text>
          <Text style={[styles.label, align]} testID={`consent-${brand.consented ? 'on' : 'off'}`}>
            {text(brand.consented ? 'prefs.consent.on' : 'prefs.consent.off')}
          </Text>
          {brand.brandMuted && <Text style={[styles.muted, align]}>{text('prefs.brand.mutedNote')}</Text>}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy || (!brand.consented && !canConsent) }}
            disabled={busy || (!brand.consented && !canConsent)}
            onPress={() => {
              const about = { kind: 'consent', brandId: brand.brandId, brandName: brand.brandName } as const;
              if (brand.consented) void flow.send({ ...about, granted: false });
              else if (wording) void flow.send({ ...about, granted: true, wordingId: wording.id });
            }}
            style={[
              brand.consented ? styles.secondary : styles.primary,
              (busy || (!brand.consented && !canConsent)) && styles.disabled,
            ]}
          >
            <Text style={brand.consented ? styles.secondaryText : styles.primaryText}>
              {text(brand.consented ? 'prefs.consent.turnOff' : 'prefs.consent.turnOn', {
                brand: ltr(brand.brandName),
              })}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={() =>
              void flow.send({
                kind: 'brandMute',
                brandId: brand.brandId,
                brandName: brand.brandName,
                muted: !brand.brandMuted,
              })
            }
            style={[styles.secondary, busy && styles.disabled]}
          >
            <Text style={styles.secondaryText}>
              {text(brand.brandMuted ? 'prefs.brand.unmute' : 'prefs.brand.mute', {
                brand: ltr(brand.brandName),
              })}
            </Text>
          </Pressable>
          {brand.programs.length > 0 && <Text style={[styles.label, align]}>{text('prefs.programs')}</Text>}
          {brand.programs.map((program) => (
            <View key={program.programId} style={styles.stack}>
              <Text style={[styles.body, align]}>
                {ltr(program.name)} · {text(program.muted ? 'prefs.program.muted' : 'prefs.program.active')}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() =>
                  void flow.send({
                    kind: 'programMute',
                    programId: program.programId,
                    programName: program.name,
                    brandId: brand.brandId,
                    muted: !program.muted,
                  })
                }
                style={[styles.secondary, busy && styles.disabled]}
              >
                <Text style={styles.secondaryText}>
                  {text(program.muted ? 'prefs.program.unmute' : 'prefs.program.mute', {
                    program: ltr(program.name),
                  })}
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      ))}
      {state.nextCursor && (
        <Pressable
          accessibilityRole="button"
          disabled={state.loadingMore}
          onPress={() => void flow.more()}
          style={styles.secondary}
        >
          <Text style={styles.secondaryText}>{text('prefs.more')}</Text>
        </Pressable>
      )}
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
  },
  stack: { gap: 8 },
  title: { fontSize: 20, fontWeight: '700', color: roles['text.primary'] },
  label: { fontSize: 16, fontWeight: '600', color: roles['text.primary'] },
  body: { fontSize: 15, color: roles['text.primary'] },
  muted: { fontSize: 14, color: roles['text.muted'] },
  card: {
    borderWidth: 1,
    borderColor: roles['border.decorative'],
    borderRadius: 12,
    padding: 12,
    gap: 8,
    backgroundColor: roles['surface.public'],
  },
  cardTitle: { fontSize: 17, fontWeight: '700', color: roles['action.primary.background'] },
  alert: { padding: 12, borderRadius: 8, fontSize: 15 },
  error: { color: roles['status.error.text'], backgroundColor: roles['status.error.background'] },
  warning: { color: roles['status.warning.text'], backgroundColor: roles['status.warning.background'] },
  info: { color: roles['status.info.text'], backgroundColor: roles['status.info.background'] },
  success: { color: roles['status.success.text'], backgroundColor: roles['status.success.background'] },
  primary: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    backgroundColor: roles['action.primary.background'],
  },
  primaryText: { color: roles['action.primary.text'], fontSize: 16, fontWeight: '700', textAlign: 'center' },
  secondary: {
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: roles['action.secondary.border'],
  },
  secondaryText: {
    color: roles['action.secondary.border'],
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  disabled: { opacity: 0.5 },
});
