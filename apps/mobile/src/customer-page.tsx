import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatSpend } from '@tornaki/domain/programs';
import { isolateLtr, isolateName, t, timeZoneText, type Locale, type MessageKey } from '@tornaki/i18n';
import { CustomerScreen } from './AppScreen';
import {
  customerCanGoBack,
  type CustomerFlow,
  type CustomerState,
  type Paged,
  type RewardSummary,
  type Tab,
} from './customer-flow';
import { describeError } from './error-info';
import { startAligned } from './text-direction';
import {
  AppText,
  Banner,
  BottomBar,
  Button,
  ErrorState,
  LoadingState,
  ScreenMessage,
  useBack,
  type Destination,
  type ScreenRows,
} from './ui';
import { space } from './ui/theme';

/** What the customer's screens share: their texts and dates, the frame, and the end of a paged list. */

export interface Ui {
  text: (key: MessageKey, params?: Record<string, string | number>) => string;
  align: ReturnType<typeof startAligned>;
  ltr: (value: string) => string;
  /** A name written by a retailer, set inside a sentence or beside a number. */
  name: (value: string) => string;
  /** A time zone's identifier, set inside a sentence. */
  zone: (value: string) => string;
  date: (iso: string, timeZone?: string) => string;
  /** The month in words, as drawn: in the program's own zone, or in the phone's where nothing else is known. */
  day: (iso: string, timeZone?: string) => string;
  moment: (iso: string, timeZone: string) => string;
  locale: Locale;
}

export interface ViewProps {
  flow: CustomerFlow;
  state: CustomerState;
  ui: Ui;
}

/** Texts, amounts and dates in the language shown. */
export function customerUi(locale: Locale): Ui {
  const inWords = (iso: string, timeZone?: string, time: Intl.DateTimeFormatOptions = {}) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      day: 'numeric',
      month: locale === 'ar' ? 'long' : 'short',
      year: 'numeric',
      timeZone,
      ...time,
    }).format(new Date(iso));
  return {
    locale,
    text: (key, params) => t(locale, key, params),
    align: startAligned(locale),
    ltr: (value) => (locale === 'ar' ? isolateLtr(value) : value),
    name: (value) => isolateName(locale, value),
    zone: (value) => timeZoneText(locale, value),
    date: (iso, timeZone) =>
      new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        ...(timeZone ? { timeZone } : {}),
      }).format(new Date(iso)),
    day: (iso, timeZone) => inWords(iso, timeZone),
    moment: (iso, timeZone) => inWords(iso, timeZone, { hour: '2-digit', minute: '2-digit' }),
  };
}

/**
 * The areas of the bottom bar: only those that exist (owner decision 65). Home and Discover join it with
 * their own features. Profile has a row for the notices as well (decision 73); their place here ends only once
 * Home has a verified mark for new ones (OD-08).
 */
const AREAS = [
  { key: 'wallet', icon: 'wallet' },
  { key: 'notices', icon: 'bell' },
  { key: 'profile', icon: 'profile' },
] as const satisfies readonly { key: Tab; icon: Destination['icon'] }[];

/**
 * A screen of the customer's area: the first one of each area carries the bottom bar, every other one a
 * way back. An action's failure, or its unknown outcome, comes first.
 */
export function Page<Row>({
  flow,
  state,
  ui,
  title,
  rows,
  actions,
  onBack = flow.back,
  trailing,
  heading,
  problem,
  notice,
  children,
}: ViewProps & {
  title?: string;
  rows?: ScreenRows<Row>;
  actions?: ReactNode;
  /** A control at the end of the header, after the language. */
  trailing?: ReactNode;
  /** An editorial heading, for the screens drawn with one (owner decision 66). */
  heading?: 'display';
  /** What the action's failure means here, when the shared wording says too little. */
  problem?: string;
  /** Stands in for the message about a failed or unanswered action; null for none. */
  notice?: ReactNode;
  /** Back from a screen that asks first. */
  onBack?: () => void;
  children?: ReactNode;
}) {
  const first = state.screen.kind === 'tabs' && !state.noticesOverProfile;
  const area = first ? AREAS.find(({ key }) => key === state.tab) : undefined;
  // The wallet is the first screen of the app: Back on another area returns to it, as Android expects.
  useBack(area && customerCanGoBack(state) ? { onPress: flow.back } : undefined);
  return (
    <CustomerScreen
      locale={ui.locale}
      title={title}
      heading={heading}
      trailing={trailing}
      back={area ? undefined : { onPress: onBack }}
      bar={
        area && (
          <BottomBar
            destinations={AREAS.map((entry) => ({ ...entry, label: ui.text(`customer.tab.${entry.key}`) }))}
            selected={area.key}
            onSelect={flow.selectTab}
          />
        )
      }
      rows={rows}
      actions={actions}
    >
      {notice}
      {notice === undefined && (state.error || state.uncertain) && (
        <ScreenMessage>
          <View style={styles.stack}>
            <Banner
              tone="error"
              message={
                state.uncertain
                  ? ui.text('collect.uncertain')
                  : (problem ?? describeError(ui.locale, state.error ?? {}))
              }
            />
            <Button variant="secondary" label={ui.text('signIn.retry')} onPress={() => void flow.retry()} />
          </View>
        </ScreenMessage>
      )}
      {children}
    </CustomerScreen>
  );
}

export function Loading({ ui, label }: { ui: Ui; label: MessageKey }) {
  return <LoadingState label={ui.text(label)} />;
}

export function Failed({ ui, error, onRetry }: { ui: Ui; error: { code?: string }; onRetry: () => void }) {
  return (
    <ErrorState
      message={describeError(ui.locale, error)}
      retryLabel={ui.text('signIn.retry')}
      onRetry={onRetry}
    />
  );
}

/**
 * The end of a paged list (owner decision 52, P05-08): loading, a failed page with a Try again that reads
 * it again, "Show more" while pages remain, and a note once everything is shown.
 */
export function ListFooter({
  ui,
  list,
  onMore,
  onRetry,
}: {
  ui: Ui;
  list: Paged<unknown>;
  onMore: () => void;
  onRetry: () => void;
}) {
  if (list.error) return <Failed ui={ui} error={list.error} onRetry={onRetry} />;
  if (list.loading) return <Loading ui={ui} label="list.loading" />;
  if (list.nextCursor) return <Button variant="secondary" label={ui.text('list.more')} onPress={onMore} />;
  if (list.items.length > 0)
    return (
      <AppText variant="supporting" tone="muted">
        {ui.text('list.end')}
      </AppText>
    );
  return null;
}

export function rewardLine(
  reward: Pick<RewardSummary, 'kind' | 'description' | 'percent' | 'amountMinor' | 'currency'>,
  ui: Ui,
) {
  if (reward.kind === 'item') return reward.description;
  if (reward.percent !== null) return `${reward.description} (${reward.percent}%)`;
  return `${reward.description} (${ui.ltr(formatSpend(reward.amountMinor ?? 0, reward.currency ?? 'USD', ui.locale))})`;
}

const styles = StyleSheet.create({ stack: { gap: space[2] } });
