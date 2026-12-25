import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatSpend } from '@tornaki/domain/programs';
import { isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { CustomerScreen, SignedInAs, SignOut } from './AppScreen';
import type { CheckoutCall } from './checkout-flow';
import { clock, secondsLeft } from './collection-flow';
import {
  createCustomerFlow,
  customerCanGoBack,
  reportChanged,
  type ComplaintView,
  type CustomerFlow,
  type CustomerState,
  type Paged,
  type RewardSummary,
  type Tab,
} from './customer-flow';
import { appNotifications } from './device-setup';
import { describeError } from './error-info';
import { useLeaveGuard } from './leave-guard';
import { createPreferencesFlow } from './preferences-flow';
import { PreferencesScreen } from './PreferencesScreen';
import { startAligned } from './text-direction';
import {
  Banner,
  BottomBar,
  Button,
  ErrorState,
  ListRow,
  LoadingState,
  ScreenMessage,
  useBack,
  type Destination,
  type ScreenRows,
} from './ui';

/**
 * The customer's area of the app (phase 05; owner decision 51, D14): wallet, reward record and short
 * code, the answer to a handover report, refusal reports, history, notices and the deletion request.
 * Collection is confirmed on the collection link the phone's own camera opens (no in-app camera). One
 * flow per signed-in session: the sign-in screen mounts this with the session as its key.
 */
export function CustomerHome({ locale, call }: { locale: Locale; call: CheckoutCall }) {
  const [flow] = useState(() => createCustomerFlow({ call }));
  const state = useSyncExternalStore(flow.subscribe, flow.getState);
  // Phase 06 checkpoint 3 (owner decision 61): the session's preferences, kept across tabs.
  const [preferences] = useState(() => createPreferencesFlow({ call }));
  useEffect(() => () => preferences.dispose(), [preferences]);
  useEffect(() => {
    void flow.start();
    // Back from the background: read again what is on screen (nothing local is taken as truth).
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void flow.refresh();
    });
    return () => {
      subscription.remove();
      flow.dispose();
    };
  }, [flow]);
  const text = (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);
  const align = startAligned(locale);
  const ltr = (value: string) => (locale === 'ar' ? isolateLtr(value) : value);
  const date = (iso: string, timeZone?: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(iso));
  const view = { flow, state, ui: { text, align, ltr, date, locale } };
  const { screen, tab } = state;

  if (screen.kind === 'reward') return <Reward {...view} />;
  if (screen.kind === 'complaintForm') return <ComplaintForm {...view} />;
  if (screen.kind === 'complaint') return <Complaint {...view} />;
  if (tab === 'history') return <History {...view} />;
  if (tab === 'notices') return <Notices {...view} />;
  if (tab === 'account') return <Account {...view} />;
  if (tab === 'preferences')
    return (
      <PreferencesScreen
        locale={locale}
        flow={preferences}
        notifications={appNotifications}
        onBack={flow.back}
      />
    );
  return <Wallet {...view} />;
}

interface Ui {
  text: (key: MessageKey, params?: Record<string, string | number>) => string;
  align: ReturnType<typeof startAligned>;
  ltr: (value: string) => string;
  date: (iso: string, timeZone?: string) => string;
  locale: Locale;
}

interface ViewProps {
  flow: CustomerFlow;
  state: CustomerState;
  ui: Ui;
}

/**
 * The areas of the bottom bar: only those that exist (owner decision 65). Home and Discover join it with
 * their own features, and Account becomes part of Profile; where notices end up is not decided (OD-08).
 */
const AREAS = [
  { key: 'wallet', icon: 'wallet' },
  { key: 'notices', icon: 'bell' },
  { key: 'account', icon: 'profile' },
] as const satisfies readonly { key: Tab; icon: Destination['icon'] }[];

/**
 * A screen of the customer's area: the first one of each area carries the bottom bar, every other one a
 * way back. An action's failure, or its unknown outcome, comes first.
 */
function Page<Row>({
  flow,
  state,
  ui,
  title,
  rows,
  actions,
  onBack = flow.back,
  children,
}: ViewProps & {
  title?: string;
  rows?: ScreenRows<Row>;
  actions?: ReactNode;
  /** Back from a screen that asks first. */
  onBack?: () => void;
  children?: ReactNode;
}) {
  const area = state.screen.kind === 'tabs' ? AREAS.find(({ key }) => key === state.tab) : undefined;
  // The wallet is the first screen of the app: Back on another area returns to it, as Android expects.
  useBack(area && customerCanGoBack(state) ? { onPress: flow.back } : undefined);
  return (
    <CustomerScreen
      locale={ui.locale}
      title={title}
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
      {(state.error || state.uncertain) && (
        <ScreenMessage>
          <View style={styles.stack}>
            <Banner
              tone="error"
              message={
                state.uncertain ? ui.text('collect.uncertain') : describeError(ui.locale, state.error ?? {})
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

function Loading({ ui, label }: { ui: Ui; label: MessageKey }) {
  return <LoadingState label={ui.text(label)} />;
}

function Failed({ ui, error, onRetry }: { ui: Ui; error: { code?: string }; onRetry: () => void }) {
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
function ListFooter({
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
  if (list.items.length > 0) return <Text style={[styles.muted, ui.align]}>{ui.text('list.end')}</Text>;
  return null;
}

function rewardLine(
  reward: Pick<RewardSummary, 'kind' | 'description' | 'percent' | 'amountMinor' | 'currency'>,
  ui: Ui,
) {
  if (reward.kind === 'item') return reward.description;
  if (reward.percent !== null) return `${reward.description} (${reward.percent}%)`;
  return `${reward.description} (${ui.ltr(formatSpend(reward.amountMinor ?? 0, reward.currency ?? 'USD', ui.locale))})`;
}

type WalletRow =
  | { key: string; heading: MessageKey }
  | { key: string; program: CustomerState['wallet']['items'][number] }
  | { key: string; reward: RewardSummary };

const REWARD_GROUPS: RewardSummary['state'][] = ['available', 'paused', 'collected', 'expired'];

/** The wallet as one list: the programs, then the rewards by state, each part under its heading. */
function walletRows({ items, rewards }: CustomerState['wallet']): WalletRow[] {
  return [
    ...(items.length > 0 ? [{ key: 'programs', heading: 'wallet.programs' as const }] : []),
    ...items.map((program) => ({ key: `program:${program.id}`, program })),
    ...REWARD_GROUPS.flatMap((group) => {
      const own = rewards.filter((reward) => reward.state === group);
      if (own.length === 0) return [];
      return [
        { key: group, heading: `wallet.rewards.${group}` as const },
        ...own.map((reward) => ({ key: `reward:${reward.id}`, reward })),
      ];
    }),
  ];
}

function Wallet({ flow, state, ui }: ViewProps) {
  const { wallet } = state;
  const page = { flow, state, ui, title: ui.text('wallet.title') };
  if (!wallet.loaded && wallet.loading)
    return (
      <Page {...page}>
        <Loading ui={ui} label="wallet.loading" />
      </Page>
    );
  if (!wallet.loaded && wallet.error)
    return (
      <Page {...page}>
        <Failed ui={ui} error={wallet.error} onRetry={() => void flow.retryList('wallet')} />
      </Page>
    );
  const row = (item: WalletRow) => {
    if ('heading' in item)
      return (
        <Text accessibilityRole="header" style={[styles.subtitle, styles.group, ui.align]}>
          {ui.text(item.heading)}
        </Text>
      );
    if ('program' in item) return <ProgramCard program={item.program} ui={ui} />;
    const { reward } = item;
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => void flow.openReward(reward.id)}
        style={styles.card}
      >
        <Text style={[styles.cardTitle, ui.align]}>{rewardLine(reward, ui)}</Text>
        <Text style={[styles.muted, ui.align]}>{reward.programName}</Text>
        {reward.state === 'available' && (
          <Text style={[styles.muted, ui.align]}>
            {ui.text('reward.state.available', { date: ui.date(reward.deadline, reward.timeZone) })}
          </Text>
        )}
      </Pressable>
    );
  };
  return (
    <Page
      {...page}
      rows={{
        data: walletRows(wallet),
        keyOf: (item) => item.key,
        render: row,
        footer: (
          <ListFooter
            ui={ui}
            list={wallet}
            onMore={() => void flow.moreWallet()}
            onRetry={() => void flow.retryList('wallet')}
          />
        ),
      }}
      actions={
        <Button variant="secondary" label={ui.text('wallet.refresh')} onPress={() => void flow.refresh()} />
      }
    >
      <Text style={[styles.muted, ui.align]}>{ui.text('wallet.note')}</Text>
      <ListRow
        icon="receipt"
        title={ui.text('customer.tab.history')}
        onPress={() => flow.selectTab('history')}
      />
      {wallet.items.length === 0 && <Text style={[styles.body, ui.align]}>{ui.text('wallet.empty')}</Text>}
    </Page>
  );
}

function ProgramCard({ program, ui }: { program: CustomerState['wallet']['items'][number]; ui: Ui }) {
  return (
    <View style={styles.card} accessible>
      <Text style={[styles.cardTitle, ui.align]}>
        {program.name} · {program.brand}
      </Text>
      <Text style={[styles.body, ui.align]}>
        {program.status === 'ended' && !program.completed
          ? ui.text('wallet.program.incomplete', { balance: program.balance, threshold: program.threshold })
          : ui.text('wallet.progress', { balance: program.balance, threshold: program.threshold })}
      </Text>
      <View style={styles.bar}>
        <View
          style={[styles.fill, { width: `${Math.min(100, (program.balance / program.threshold) * 100)}%` }]}
        />
      </View>
      <Text style={[styles.muted, ui.align]}>
        {program.completed ? `${ui.text('wallet.program.completed')} · ` : ''}
        {ui.text(program.status === 'ended' ? 'wallet.program.ended' : 'wallet.program.active', {
          date: ui.date(program.endsAt, program.timeZone),
        })}
      </Text>
    </View>
  );
}

function Reward({ flow, state, ui }: ViewProps) {
  const page = { flow, state, ui };
  if (!state.reward || state.reward.status === 'loading')
    return (
      <Page {...page}>
        <Loading ui={ui} label="wallet.loading" />
      </Page>
    );
  if (state.reward.status === 'error')
    return (
      <Page {...page}>
        <Failed ui={ui} error={state.reward.error} onRetry={() => void flow.refresh()} />
      </Page>
    );
  const reward = state.reward.value;
  const zone = reward.timeZone;
  const shown = state.code && 'code' in state.code ? state.code : null;
  const recovered = state.code !== null && 'recovered' in state.code;
  const review = reward.cases.find((item) => item.kind === 'post_collection_return');
  const heldAnswer = state.held.find((item) => item.name === 'handover');
  return (
    <Page {...page} title={rewardLine(reward, ui)}>
      <Text style={[styles.muted, ui.align]}>{reward.programName}</Text>
      <Text style={[styles.body, ui.align]}>
        {reward.state === 'available'
          ? ui.text('reward.state.available', { date: ui.date(reward.deadline, zone) })
          : reward.state === 'paused'
            ? ui.text('reward.state.paused', { date: ui.date(reward.deadline, zone) })
            : reward.state === 'collected'
              ? ui.text('reward.state.collected', {
                  date: ui.date(reward.collectedAt ?? reward.deadline, zone),
                  shop: reward.collectedShop ?? '',
                })
              : ui.text('reward.state.expired', { date: ui.date(reward.deadline, zone) })}
      </Text>
      {reward.extendedUntil && reward.state === 'available' && (
        <Text style={[styles.alert, styles.info, ui.align]}>
          {ui.text('reward.pickupExtended', { date: ui.date(reward.extendedUntil, zone) })}
        </Text>
      )}
      {heldAnswer ? (
        // An answer already sent stays bound to its review until it is confirmed (owner decision 53, P05-15).
        <View style={styles.card}>
          <Text accessibilityRole="header" style={[styles.subtitle, ui.align]}>
            {ui.text('reward.handover.title')}
          </Text>
          <Text style={[styles.alert, styles.info, ui.align]}>
            {ui.text('reward.handover.held', {
              answer: ui.text(
                heldAnswer.answer === 'not_received'
                  ? 'reward.handover.notReceived'
                  : 'reward.handover.received',
              ),
            })}
          </Text>
        </View>
      ) : (
        reward.handover && (
          <View style={styles.card}>
            <Text accessibilityRole="header" style={[styles.subtitle, ui.align]}>
              {ui.text('reward.handover.title')}
            </Text>
            <Text style={[styles.body, ui.align]}>{ui.text('reward.handover.body')}</Text>
            <Button
              label={ui.text('reward.handover.received')}
              disabled={state.busy === 'handover'}
              onPress={() => void flow.answerHandover('received')}
            />
            <Button
              variant="secondary"
              label={ui.text('reward.handover.notReceived')}
              disabled={state.busy === 'handover'}
              onPress={() => void flow.answerHandover('not_received')}
            />
          </View>
        )
      )}
      {state.done === 'handover' && reward.state === 'available' && (
        <Text style={[styles.alert, styles.success, ui.align]}>{ui.text('reward.handover.released')}</Text>
      )}
      {reward.state === 'available' && !reward.handover && (
        <View style={styles.card}>
          <Text style={[styles.body, ui.align]}>
            {ui.text('reward.shops', { shops: reward.shops.map((s) => s.name).join(', ') })}
          </Text>
          {recovered && (
            <Text style={[styles.alert, styles.info, ui.align]}>{ui.text('reward.code.recovered')}</Text>
          )}
          {shown && <ShortCode shown={shown} ui={ui} />}
          <Button
            label={ui.text(
              recovered ? 'reward.code.new' : shown ? 'reward.code.refresh' : 'reward.code.show',
            )}
            busy={state.busy === 'code'}
            busyLabel={ui.text('signIn.loading')}
            onPress={() => void flow.showCode()}
          />
        </View>
      )}
      {review && (
        <Text style={[styles.alert, styles.info, ui.align]}>
          {review.status === 'open'
            ? ui.text('reward.review.open')
            : ui.text(`reward.review.${(review.outcome ?? 'other') as 'other'}`, {
                reason: review.reason ?? '',
              })}
        </Text>
      )}
      {reward.complaint && (
        <Button
          variant="secondary"
          label={ui.text('complaint.reference', { reference: ui.ltr(reward.complaint.reference) })}
          onPress={() => void flow.openComplaint(reward.complaint?.id as string)}
        />
      )}
      {(reward.state === 'available' || reward.state === 'paused') &&
        !(
          reward.complaint &&
          (reward.complaint.status === 'open' || reward.complaint.status === 'rejected')
        ) && (
          <Button variant="secondary" label={ui.text('reward.complain')} onPress={flow.openComplaintForm} />
        )}
    </Page>
  );
}

/** The short code and its countdown: the only part of the customer's area that redraws every second. */
function ShortCode({ shown, ui }: { shown: { code: string; expiresAt: string; skewMs: number }; ui: Ui }) {
  const [, tick] = useState(0);
  const seconds = secondsLeft(shown.expiresAt, shown.skewMs);
  const running = seconds > 0;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!running)
    return <Text style={[styles.alert, styles.warning, ui.align]}>{ui.text('reward.code.expired')}</Text>;
  return (
    <>
      <Text accessibilityRole="header" style={[styles.subtitle, ui.align]}>
        {ui.text('reward.code.title')}
      </Text>
      <Text
        accessible
        accessibilityLabel={ui.text('reward.code.accessible', { code: shown.code.split('').join(' ') })}
        style={styles.code}
      >
        {shown.code}
      </Text>
      <Text style={[styles.muted, styles.center]}>
        {ui.text('reward.code.validFor', { time: ui.ltr(clock(seconds)) })}
      </Text>
      <Text style={[styles.body, ui.align]}>{ui.text('reward.code.next')}</Text>
    </>
  );
}

function ComplaintForm({ flow, state, ui }: ViewProps) {
  const shops = state.reward?.status === 'ready' ? state.reward.value.shops : [];
  // A report already sent is shown as it was sent and cannot be edited until it is confirmed (P05-15).
  const held = state.held.some((item) => item.name === 'complaint');
  const blocked = held || state.busy !== null || !state.form.shopId || !state.form.description.trim();
  const { guard, dialog } = useLeaveGuard(ui.locale, !held && state.busy === null && reportChanged(state));
  return (
    <>
      <Page
        flow={flow}
        state={state}
        ui={ui}
        onBack={guard(flow.back)}
        title={ui.text('complaint.title')}
        actions={
          !held && (
            <Button
              label={ui.text('complaint.submit')}
              busy={state.busy !== null}
              busyLabel={ui.text('signIn.loading')}
              disabled={blocked && state.busy === null}
              onPress={() => void flow.fileComplaint()}
            />
          )
        }
      >
        {held && <Text style={[styles.alert, styles.info, ui.align]}>{ui.text('complaint.held')}</Text>}
        <Text style={[styles.label, ui.align]}>{ui.text('complaint.shop')}</Text>
        {shops.map((shop) => (
          <Pressable
            key={shop.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: state.form.shopId === shop.id, disabled: held }}
            disabled={held}
            onPress={() => flow.setForm({ shopId: shop.id })}
            style={[styles.choice, state.form.shopId === shop.id && styles.choiceSelected]}
          >
            <Text style={[styles.body, ui.align]}>{shop.name}</Text>
          </Pressable>
        ))}
        <Text style={[styles.label, ui.align]}>{ui.text('complaint.description')}</Text>
        <TextInput
          accessibilityLabel={ui.text('complaint.description')}
          value={state.form.description}
          editable={!held}
          onChangeText={(description) => flow.setForm({ description: description.slice(0, 1000) })}
          multiline
          style={[styles.input, styles.multiline, ui.align]}
        />
        <Text style={[styles.muted, ui.align]}>{ui.text('complaint.textOnly')}</Text>
      </Page>
      {dialog}
    </>
  );
}

function complaintStatus(complaint: ComplaintView, ui: Ui): string {
  if (complaint.outcome === 'collected') return ui.text('complaint.outcome.collected');
  if (complaint.outcome === 'rejected_final') return ui.text('complaint.outcome.rejected_final');
  return ui.text(`complaint.status.${complaint.status}`);
}

function Complaint({ flow, state, ui }: ViewProps) {
  const page = { flow, state, ui };
  if (!state.complaint || state.complaint.status === 'loading')
    return (
      <Page {...page}>
        <Loading ui={ui} label="wallet.loading" />
      </Page>
    );
  if (state.complaint.status === 'error')
    return (
      <Page {...page}>
        <Failed ui={ui} error={state.complaint.error} onRetry={() => void flow.refresh()} />
      </Page>
    );
  const complaint = state.complaint.value;
  return (
    <Page
      {...page}
      title={ui.text('complaint.reference', { reference: ui.ltr(complaint.reference) })}
      actions={
        complaint.canEscalate && (
          <Button
            label={ui.text('complaint.escalate')}
            disabled={state.busy !== null}
            onPress={() => void flow.escalate()}
          />
        )
      }
    >
      {state.done === 'complaint' && (
        <Text style={[styles.alert, styles.success, ui.align]}>
          {ui.text('complaint.sent', { reference: ui.ltr(complaint.reference) })}
        </Text>
      )}
      <Text style={[styles.badgeText, ui.align]}>{complaintStatus(complaint, ui)}</Text>
      <Text style={[styles.muted, ui.align]}>
        {complaint.reward.programName} · {complaint.shop.name}
      </Text>
      {complaint.handledBy === 'retailer' && (
        <Text style={[styles.body, ui.align]}>
          {ui.text('complaint.handledBy.retailer', { date: ui.date(complaint.firstResponseDueAt) })}
        </Text>
      )}
      {complaint.handledBy === 'support' && (
        <Text style={[styles.body, ui.align]}>{ui.text('complaint.handledBy.support')}</Text>
      )}
      {complaint.decisionReason && <Text style={[styles.body, ui.align]}>{complaint.decisionReason}</Text>}
      {complaint.actions.map((action, index) => (
        <View key={`${action.at}-${index}`} style={styles.card}>
          <Text style={[styles.cardTitle, ui.align]}>
            {ui.text(`complaint.action.${action.kind as 'filed'}`)}
          </Text>
          <Text style={[styles.muted, ui.align]}>{ui.date(action.at)}</Text>
          {action.message && <Text style={[styles.body, ui.align]}>{action.message}</Text>}
        </View>
      ))}
      {complaint.canEscalate && complaint.escalationAllowedUntil && (
        <Text style={[styles.muted, ui.align]}>
          {ui.text('complaint.escalateUntil', { date: ui.date(complaint.escalationAllowedUntil) })}
        </Text>
      )}
    </Page>
  );
}

function History({ flow, state, ui }: ViewProps) {
  const { history } = state;
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('history.title')}
      rows={{
        data: history.items,
        keyOf: (item) => `${item.kind}-${item.id}`,
        render: (item) => (
          <View style={styles.card}>
            <Text style={[styles.cardTitle, ui.align]}>
              {ui.text(`history.${item.kind as 'purchase'}`, {
                shop: item.shop ?? '',
                program: item.program ?? '',
                reference: ui.ltr(item.reference ?? ''),
              })}
            </Text>
            <Text style={[styles.muted, ui.align]}>{ui.date(item.at)}</Text>
            {['return', 'correction', 'return_correction'].includes(item.kind) && item.detail && (
              <Text style={[styles.body, ui.align]}>
                {ui.text('history.reason', { reason: item.detail })}
              </Text>
            )}
          </View>
        ),
        footer: (
          <ListFooter
            ui={ui}
            list={history}
            onMore={() => void flow.moreHistory()}
            onRetry={() => void flow.retryList('history')}
          />
        ),
      }}
    >
      {history.items.length === 0 && !history.loading && !history.error && (
        <Text style={[styles.body, ui.align]}>{ui.text('history.empty')}</Text>
      )}
    </Page>
  );
}

function Notices({ flow, state, ui }: ViewProps) {
  const { notices } = state;
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('notices.title')}
      rows={{
        data: notices.items,
        keyOf: (notice) => notice.id,
        render: (notice) => (
          <View style={styles.card}>
            <Text style={[styles.body, ui.align]}>
              {ui.text(`notice.${notice.kind as 'reward_ready'}`, {
                // The reward's effective deadline, in the program's zone (P05-10).
                date: notice.pickupUntil ? ui.date(notice.pickupUntil, notice.timeZone ?? undefined) : '',
              })}
            </Text>
            <Text style={[styles.muted, ui.align]}>{ui.date(notice.deliveredAt)}</Text>
          </View>
        ),
        // P05-09: Try again reads the notices again (it did nothing before).
        footer: (
          <ListFooter
            ui={ui}
            list={notices}
            onMore={() => void flow.moreNotices()}
            onRetry={() => void flow.retryList('notices')}
          />
        ),
      }}
    >
      {notices.loaded && notices.items.length === 0 && (
        <Text style={[styles.body, ui.align]}>{ui.text('notices.empty')}</Text>
      )}
    </Page>
  );
}

function Account({ flow, state, ui }: ViewProps) {
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('customer.tab.account')}
      actions={<SignOut locale={ui.locale} />}
    >
      <SignedInAs locale={ui.locale} />
      <ListRow
        icon="bell"
        title={ui.text('customer.tab.preferences')}
        onPress={() => flow.selectTab('preferences')}
      />
      <Text accessibilityRole="header" style={[styles.subtitle, ui.align]}>
        {ui.text('complaint.list')}
      </Text>
      {state.complaints.loaded && state.complaints.items.length === 0 && (
        <Text style={[styles.body, ui.align]}>{ui.text('complaint.none')}</Text>
      )}
      {state.complaints.items.map((complaint) => (
        <Pressable
          key={complaint.id}
          accessibilityRole="button"
          onPress={() => void flow.openComplaint(complaint.id)}
          style={styles.card}
        >
          <Text style={[styles.cardTitle, ui.align]}>
            {ui.text('complaint.reference', { reference: ui.ltr(complaint.reference) })}
          </Text>
          <Text style={[styles.muted, ui.align]}>{complaintStatus(complaint, ui)}</Text>
        </Pressable>
      ))}
      <ListFooter
        ui={ui}
        list={state.complaints}
        onMore={() => void flow.moreComplaints()}
        onRetry={() => void flow.retryList('complaints')}
      />
      <Text accessibilityRole="header" style={[styles.subtitle, ui.align]}>
        {ui.text('deletion.title')}
      </Text>
      {state.deletion.status === 'loading' && <Loading ui={ui} label="signIn.loading" />}
      {state.deletion.status === 'error' && (
        <Failed ui={ui} error={state.deletion.error} onRetry={() => void flow.refresh()} />
      )}
      {state.deletion.status === 'ready' && (
        <>
          <Text style={[styles.body, ui.align]}>{ui.text('deletion.intro')}</Text>
          <Text style={[styles.body, ui.align]}>{ui.text('deletion.keeps')}</Text>
          <Text style={[styles.alert, styles.info, ui.align]}>
            {ui.text('deletion.pending', {
              rewards: state.deletion.value.pending.pendingRewards,
              complaints: state.deletion.value.pending.openComplaints,
              claims: state.deletion.value.pending.pendingOutageClaims,
            })}
          </Text>
          {state.deletion.value.request ? (
            <Text accessibilityRole="alert" style={[styles.alert, styles.success, ui.align]}>
              {ui.text('deletion.received', {
                reference: ui.ltr(state.deletion.value.request.reference),
                date: ui.date(state.deletion.value.request.receivedAt),
              })}
            </Text>
          ) : state.deletion.value.recentlyAuthenticated ? (
            <Button
              label={ui.text('deletion.confirm')}
              disabled={state.busy !== null}
              onPress={() => void flow.requestDeletion()}
            />
          ) : (
            <Text style={[styles.alert, styles.warning, ui.align]}>{ui.text('deletion.reauth')}</Text>
          )}
        </>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
  subtitle: { fontSize: 17, fontWeight: '700', color: roles['text.primary'] },
  /** Sets a part of the list apart from the one before. */
  group: { marginTop: 8 },
  label: { fontSize: 16, fontWeight: '600', color: roles['text.primary'] },
  body: { fontSize: 15, color: roles['text.primary'] },
  muted: { fontSize: 14, color: roles['text.muted'] },
  center: { textAlign: 'center' },
  card: {
    borderWidth: 1,
    borderColor: roles['border.decorative'],
    borderRadius: 12,
    padding: 12,
    gap: 6,
    backgroundColor: roles['surface.card'],
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: roles['action.primary.background'] },
  bar: {
    height: 8,
    borderRadius: 4,
    backgroundColor: roles['control.disabled'],
    overflow: 'hidden',
    direction: 'ltr',
  },
  fill: { height: 8, backgroundColor: roles['action.primary.background'] },
  code: {
    fontSize: 40,
    fontWeight: '700',
    letterSpacing: 10,
    textAlign: 'center',
    writingDirection: 'ltr',
    color: roles['text.primary'],
  },
  badgeText: { fontSize: 15, fontWeight: '700', color: roles['action.primary.background'] },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: roles['border.control'],
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 16,
    color: roles['text.primary'],
    backgroundColor: roles['surface.card'],
  },
  multiline: { minHeight: 110, textAlignVertical: 'top', paddingTop: 10 },
  choice: {
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: roles['border.control'],
    borderRadius: 8,
    padding: 10,
    backgroundColor: roles['surface.card'],
  },
  choiceSelected: { borderColor: roles['action.primary.background'], borderWidth: 2 },
  alert: { borderRadius: 8, padding: 12, fontSize: 15 },
  info: { color: roles['status.info.text'], backgroundColor: roles['status.info.background'] },
  warning: { color: roles['status.warning.text'], backgroundColor: roles['status.warning.background'] },
  success: { color: roles['status.success.text'], backgroundColor: roles['status.success.background'] },
});
