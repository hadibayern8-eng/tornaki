import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { MessageKey } from '@tornaki/i18n';
import { CustomerScreen } from './AppScreen';
import {
  customerCanGoBack,
  type CustomerFlow,
  type CustomerState,
  type Paged,
  type Tab,
} from './customer-flow';
import type { Ui } from './customer-ui';
import { describeError } from './error-info';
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

export { customerUi, rewardLine, type Ui } from './customer-ui';

/** What the customer's screens share: the frame, and the end of a paged list; their texts are in customer-ui.ts. */

export interface ViewProps {
  flow: CustomerFlow;
  state: CustomerState;
  ui: Ui;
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

const styles = StyleSheet.create({ stack: { gap: space[2] } });
