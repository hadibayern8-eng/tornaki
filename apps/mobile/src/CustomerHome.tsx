import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatSpend } from '@tornaki/domain/programs';
import { isolateLtr, t, type Locale, type MessageKey } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import type { CheckoutCall } from './checkout-flow';
import { clock, secondsLeft } from './collection-flow';
import {
  createCustomerFlow,
  type ComplaintView,
  type CustomerFlow,
  type CustomerState,
  type Paged,
  type RewardSummary,
  type Tab,
} from './customer-flow';
import { appNotifications } from './device-setup';
import { describeError } from './error-info';
import { createPreferencesFlow } from './preferences-flow';
import { PreferencesScreen } from './PreferencesScreen';
import { startAligned } from './text-direction';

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
  const [, tick] = useState(0);
  useEffect(() => {
    void flow.start();
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    // Back from the background: read again what is on screen (nothing local is taken as truth).
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void flow.refresh();
    });
    return () => {
      clearInterval(timer);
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
  const ui = { text, align, ltr, date, locale };

  return (
    <View style={styles.root}>
      {state.screen.kind === 'tabs' && (
        <View style={styles.tabs} accessibilityRole="tablist">
          {(['wallet', 'history', 'notices', 'account', 'preferences'] as Tab[]).map((tab) => (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected: state.tab === tab }}
              onPress={() => flow.selectTab(tab)}
              style={[styles.tab, state.tab === tab && styles.tabSelected]}
            >
              <Text style={[styles.tabText, state.tab === tab && styles.tabTextSelected]}>
                {text(`customer.tab.${tab}`)}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {(state.error || state.uncertain) && (
        <View style={styles.stack}>
          <Text accessibilityRole="alert" style={[styles.alert, styles.error, align]}>
            {state.uncertain ? text('collect.uncertain') : describeError(locale, state.error ?? {})}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => void flow.retry()} style={styles.secondary}>
            <Text style={styles.secondaryText}>{text('signIn.retry')}</Text>
          </Pressable>
        </View>
      )}
      {state.screen.kind === 'tabs' && state.tab === 'wallet' && <Wallet flow={flow} state={state} ui={ui} />}
      {state.screen.kind === 'tabs' && state.tab === 'history' && (
        <History flow={flow} state={state} ui={ui} />
      )}
      {state.screen.kind === 'tabs' && state.tab === 'notices' && (
        <Notices flow={flow} state={state} ui={ui} />
      )}
      {state.screen.kind === 'tabs' && state.tab === 'account' && (
        <Account flow={flow} state={state} ui={ui} />
      )}
      {state.screen.kind === 'tabs' && state.tab === 'preferences' && (
        <PreferencesScreen locale={locale} flow={preferences} notifications={appNotifications} />
      )}
      {state.screen.kind === 'reward' && <Reward flow={flow} state={state} ui={ui} />}
      {state.screen.kind === 'complaintForm' && <ComplaintForm flow={flow} state={state} ui={ui} />}
      {state.screen.kind === 'complaint' && <Complaint flow={flow} state={state} ui={ui} />}
    </View>
  );
}

interface Ui {
  text: (key: MessageKey, params?: Record<string, string | number>) => string;
  align: ReturnType<typeof startAligned>;
  ltr: (value: string) => string;
  date: (iso: string, timeZone?: string) => string;
  locale: Locale;
}

function Loading({ ui, label }: { ui: Ui; label: MessageKey }) {
  return (
    <View style={styles.panel} accessibilityLiveRegion="polite">
      <ActivityIndicator color={roles['action.primary.background']} />
      <Text style={[styles.muted, ui.align]}>{ui.text(label)}</Text>
    </View>
  );
}

function Failed({ ui, error, onRetry }: { ui: Ui; error: { code?: string }; onRetry: () => void }) {
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="alert" style={[styles.alert, styles.error, ui.align]}>
        {describeError(ui.locale, error)}
      </Text>
      <Pressable accessibilityRole="button" onPress={onRetry} style={styles.secondary}>
        <Text style={styles.secondaryText}>{ui.text('signIn.retry')}</Text>
      </Pressable>
    </View>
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
  if (list.loading) return <ActivityIndicator color={roles['action.primary.background']} />;
  if (list.nextCursor)
    return (
      <Pressable accessibilityRole="button" onPress={onMore} style={styles.secondary}>
        <Text style={styles.secondaryText}>{ui.text('list.more')}</Text>
      </Pressable>
    );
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

function Wallet({ flow, state, ui }: { flow: CustomerFlow; state: CustomerState; ui: Ui }) {
  if (!state.wallet.loaded && state.wallet.loading) return <Loading ui={ui} label="wallet.loading" />;
  if (!state.wallet.loaded && state.wallet.error)
    return <Failed ui={ui} error={state.wallet.error} onRetry={() => void flow.retryList('wallet')} />;
  const wallet = { programs: state.wallet.items, rewards: state.wallet.rewards };
  const groups: RewardSummary['state'][] = ['available', 'paused', 'collected', 'expired'];
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={[styles.title, ui.align]}>
        {ui.text('wallet.title')}
      </Text>
      <Text style={[styles.muted, ui.align]}>{ui.text('wallet.note')}</Text>
      {wallet.programs.length === 0 && <Text style={[styles.body, ui.align]}>{ui.text('wallet.empty')}</Text>}
      {wallet.programs.length > 0 && (
        <Text accessibilityRole="header" style={[styles.subtitle, ui.align]}>
          {ui.text('wallet.programs')}
        </Text>
      )}
      {wallet.programs.map((program) => (
        <View key={program.id} style={styles.card} accessible>
          <Text style={[styles.cardTitle, ui.align]}>
            {program.name} · {program.brand}
          </Text>
          <Text style={[styles.body, ui.align]}>
            {program.status === 'ended' && !program.completed
              ? ui.text('wallet.program.incomplete', {
                  balance: program.balance,
                  threshold: program.threshold,
                })
              : ui.text('wallet.progress', { balance: program.balance, threshold: program.threshold })}
          </Text>
          <View style={styles.bar}>
            <View
              style={[
                styles.fill,
                { width: `${Math.min(100, (program.balance / program.threshold) * 100)}%` },
              ]}
            />
          </View>
          <Text style={[styles.muted, ui.align]}>
            {program.completed ? `${ui.text('wallet.program.completed')} · ` : ''}
            {ui.text(program.status === 'ended' ? 'wallet.program.ended' : 'wallet.program.active', {
              date: ui.date(program.endsAt, program.timeZone),
            })}
          </Text>
        </View>
      ))}
      {groups.map((group) => {
        const rewards = wallet.rewards.filter((reward) => reward.state === group);
        if (rewards.length === 0) return null;
        return (
          <View key={group} style={styles.stack}>
            <Text accessibilityRole="header" style={[styles.subtitle, ui.align]}>
              {ui.text(`wallet.rewards.${group}`)}
            </Text>
            {rewards.map((reward) => (
              <Pressable
                key={reward.id}
                accessibilityRole="button"
                onPress={() => void flow.openReward(reward.id)}
                style={styles.card}
              >
                <Text style={[styles.cardTitle, ui.align]}>{rewardLine(reward, ui)}</Text>
                <Text style={[styles.muted, ui.align]}>{reward.programName}</Text>
                {group === 'available' && (
                  <Text style={[styles.muted, ui.align]}>
                    {ui.text('reward.state.available', { date: ui.date(reward.deadline, reward.timeZone) })}
                  </Text>
                )}
              </Pressable>
            ))}
          </View>
        );
      })}
      <ListFooter
        ui={ui}
        list={state.wallet}
        onMore={() => void flow.moreWallet()}
        onRetry={() => void flow.retryList('wallet')}
      />
      <Pressable accessibilityRole="button" onPress={() => void flow.refresh()} style={styles.secondary}>
        <Text style={styles.secondaryText}>{ui.text('wallet.refresh')}</Text>
      </Pressable>
    </View>
  );
}

function Reward({ flow, state, ui }: { flow: CustomerFlow; state: CustomerState; ui: Ui }) {
  if (!state.reward || state.reward.status === 'loading') return <Loading ui={ui} label="wallet.loading" />;
  if (state.reward.status === 'error')
    return <Failed ui={ui} error={state.reward.error} onRetry={() => void flow.refresh()} />;
  const reward = state.reward.value;
  const zone = reward.timeZone;
  const shown = state.code && 'code' in state.code ? state.code : null;
  const recovered = state.code !== null && 'recovered' in state.code;
  const codeSeconds = shown ? secondsLeft(shown.expiresAt, shown.skewMs) : 0;
  const review = reward.cases.find((item) => item.kind === 'post_collection_return');
  const heldAnswer = state.held.find((item) => item.name === 'handover');
  return (
    <View style={styles.panel}>
      <Pressable accessibilityRole="button" onPress={flow.back} style={styles.hit}>
        <Text style={[styles.link, ui.align]}>{ui.text('reward.back')}</Text>
      </Pressable>
      <Text accessibilityRole="header" style={[styles.title, ui.align]}>
        {rewardLine(reward, ui)}
      </Text>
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
            <Pressable
              accessibilityRole="button"
              disabled={state.busy === 'handover'}
              onPress={() => void flow.answerHandover('received')}
              style={styles.primary}
            >
              <Text style={styles.primaryText}>{ui.text('reward.handover.received')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={state.busy === 'handover'}
              onPress={() => void flow.answerHandover('not_received')}
              style={styles.secondary}
            >
              <Text style={styles.secondaryText}>{ui.text('reward.handover.notReceived')}</Text>
            </Pressable>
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
          {shown && codeSeconds > 0 ? (
            <>
              <Text accessibilityRole="header" style={[styles.subtitle, ui.align]}>
                {ui.text('reward.code.title')}
              </Text>
              <Text
                accessible
                accessibilityLabel={ui.text('reward.code.accessible', {
                  code: shown.code.split('').join(' '),
                })}
                style={styles.code}
              >
                {shown.code}
              </Text>
              <Text style={[styles.muted, styles.center]}>
                {ui.text('reward.code.validFor', { time: ui.ltr(clock(codeSeconds)) })}
              </Text>
              <Text style={[styles.body, ui.align]}>{ui.text('reward.code.next')}</Text>
            </>
          ) : (
            shown && (
              <Text style={[styles.alert, styles.warning, ui.align]}>{ui.text('reward.code.expired')}</Text>
            )
          )}
          <Pressable
            accessibilityRole="button"
            disabled={state.busy === 'code'}
            onPress={() => void flow.showCode()}
            style={[styles.primary, state.busy === 'code' && styles.disabled]}
          >
            <Text style={styles.primaryText}>
              {ui.text(recovered ? 'reward.code.new' : shown ? 'reward.code.refresh' : 'reward.code.show')}
            </Text>
          </Pressable>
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
        <Pressable
          accessibilityRole="button"
          onPress={() => void flow.openComplaint(reward.complaint?.id as string)}
          style={styles.secondary}
        >
          <Text style={styles.secondaryText}>
            {ui.text('complaint.reference', { reference: ui.ltr(reward.complaint.reference) })}
          </Text>
        </Pressable>
      )}
      {(reward.state === 'available' || reward.state === 'paused') &&
        !(
          reward.complaint &&
          (reward.complaint.status === 'open' || reward.complaint.status === 'rejected')
        ) && (
          <Pressable accessibilityRole="button" onPress={flow.openComplaintForm} style={styles.secondary}>
            <Text style={styles.secondaryText}>{ui.text('reward.complain')}</Text>
          </Pressable>
        )}
    </View>
  );
}

function ComplaintForm({ flow, state, ui }: { flow: CustomerFlow; state: CustomerState; ui: Ui }) {
  const shops = state.reward?.status === 'ready' ? state.reward.value.shops : [];
  // A report already sent is shown as it was sent and cannot be edited until it is confirmed (P05-15).
  const held = state.held.some((item) => item.name === 'complaint');
  const blocked = held || state.busy !== null || !state.form.shopId || !state.form.description.trim();
  return (
    <View style={styles.panel}>
      <Pressable accessibilityRole="button" onPress={flow.back} style={styles.hit}>
        <Text style={[styles.link, ui.align]}>{ui.text('reward.back')}</Text>
      </Pressable>
      <Text accessibilityRole="header" style={[styles.title, ui.align]}>
        {ui.text('complaint.title')}
      </Text>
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
      {!held && (
        <Pressable
          accessibilityRole="button"
          disabled={blocked}
          onPress={() => void flow.fileComplaint()}
          style={[styles.primary, blocked && styles.disabled]}
        >
          <Text style={styles.primaryText}>
            {state.busy ? ui.text('signIn.loading') : ui.text('complaint.submit')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function complaintStatus(complaint: ComplaintView, ui: Ui): string {
  if (complaint.outcome === 'collected') return ui.text('complaint.outcome.collected');
  if (complaint.outcome === 'rejected_final') return ui.text('complaint.outcome.rejected_final');
  return ui.text(`complaint.status.${complaint.status}`);
}

function Complaint({ flow, state, ui }: { flow: CustomerFlow; state: CustomerState; ui: Ui }) {
  if (!state.complaint || state.complaint.status === 'loading')
    return <Loading ui={ui} label="wallet.loading" />;
  if (state.complaint.status === 'error')
    return <Failed ui={ui} error={state.complaint.error} onRetry={() => void flow.refresh()} />;
  const complaint = state.complaint.value;
  return (
    <View style={styles.panel}>
      <Pressable accessibilityRole="button" onPress={flow.back} style={styles.hit}>
        <Text style={[styles.link, ui.align]}>{ui.text('reward.back')}</Text>
      </Pressable>
      <Text accessibilityRole="header" style={[styles.title, ui.align]}>
        {ui.text('complaint.reference', { reference: ui.ltr(complaint.reference) })}
      </Text>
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
      {complaint.canEscalate && (
        <>
          {complaint.escalationAllowedUntil && (
            <Text style={[styles.muted, ui.align]}>
              {ui.text('complaint.escalateUntil', { date: ui.date(complaint.escalationAllowedUntil) })}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={state.busy !== null}
            onPress={() => void flow.escalate()}
            style={styles.primary}
          >
            <Text style={styles.primaryText}>{ui.text('complaint.escalate')}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

function History({ flow, state, ui }: { flow: CustomerFlow; state: CustomerState; ui: Ui }) {
  const { history } = state;
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={[styles.title, ui.align]}>
        {ui.text('history.title')}
      </Text>
      {history.items.length === 0 && !history.loading && !history.error && (
        <Text style={[styles.body, ui.align]}>{ui.text('history.empty')}</Text>
      )}
      {history.items.map((item) => (
        <View key={`${item.kind}-${item.id}`} style={styles.card}>
          <Text style={[styles.cardTitle, ui.align]}>
            {ui.text(`history.${item.kind as 'purchase'}`, {
              shop: item.shop ?? '',
              program: item.program ?? '',
              reference: ui.ltr(item.reference ?? ''),
            })}
          </Text>
          <Text style={[styles.muted, ui.align]}>{ui.date(item.at)}</Text>
          {['return', 'correction', 'return_correction'].includes(item.kind) && item.detail && (
            <Text style={[styles.body, ui.align]}>{ui.text('history.reason', { reason: item.detail })}</Text>
          )}
        </View>
      ))}
      <ListFooter
        ui={ui}
        list={history}
        onMore={() => void flow.moreHistory()}
        onRetry={() => void flow.retryList('history')}
      />
    </View>
  );
}

function Notices({ flow, state, ui }: { flow: CustomerFlow; state: CustomerState; ui: Ui }) {
  const notices = state.notices;
  if (!notices.loaded && notices.loading) return <Loading ui={ui} label="wallet.loading" />;
  // P05-09: Try again reads the notices again (it did nothing before).
  if (!notices.loaded && notices.error)
    return <Failed ui={ui} error={notices.error} onRetry={() => void flow.retryList('notices')} />;
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={[styles.title, ui.align]}>
        {ui.text('notices.title')}
      </Text>
      {notices.items.length === 0 && <Text style={[styles.body, ui.align]}>{ui.text('notices.empty')}</Text>}
      {notices.items.map((notice) => (
        <View key={notice.id} style={styles.card}>
          <Text style={[styles.body, ui.align]}>
            {ui.text(`notice.${notice.kind as 'reward_ready'}`, {
              // The reward's effective deadline, in the program's zone (P05-10).
              date: notice.pickupUntil ? ui.date(notice.pickupUntil, notice.timeZone ?? undefined) : '',
            })}
          </Text>
          <Text style={[styles.muted, ui.align]}>{ui.date(notice.deliveredAt)}</Text>
        </View>
      ))}
      <ListFooter
        ui={ui}
        list={notices}
        onMore={() => void flow.moreNotices()}
        onRetry={() => void flow.retryList('notices')}
      />
    </View>
  );
}

function Account({ flow, state, ui }: { flow: CustomerFlow; state: CustomerState; ui: Ui }) {
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={[styles.title, ui.align]}>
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
      <Text accessibilityRole="header" style={[styles.title, ui.align]}>
        {ui.text('deletion.title')}
      </Text>
      {state.deletion.status === 'loading' && (
        <ActivityIndicator color={roles['action.primary.background']} />
      )}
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
            <Pressable
              accessibilityRole="button"
              disabled={state.busy !== null}
              onPress={() => void flow.requestDeletion()}
              style={[styles.primary, state.busy !== null && styles.disabled]}
            >
              <Text style={styles.primaryText}>{ui.text('deletion.confirm')}</Text>
            </Pressable>
          ) : (
            <Text style={[styles.alert, styles.warning, ui.align]}>{ui.text('deletion.reauth')}</Text>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 12, marginTop: 16 },
  tabs: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  tab: {
    flexGrow: 1,
    minHeight: 44,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: roles['border.control'],
    paddingHorizontal: 8,
  },
  tabSelected: {
    backgroundColor: roles['action.primary.background'],
    borderColor: roles['action.primary.background'],
  },
  tabText: { fontSize: 15, color: roles['text.primary'] },
  tabTextSelected: { color: roles['action.primary.text'], fontWeight: '700' },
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
  subtitle: { fontSize: 17, fontWeight: '700', color: roles['text.primary'] },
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
    backgroundColor: roles['surface.public'],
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
  hit: { minHeight: 44, justifyContent: 'center' },
  link: { color: roles['action.primary.background'], textDecorationLine: 'underline', fontSize: 16 },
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
  },
  choiceSelected: { borderColor: roles['action.primary.background'], borderWidth: 2 },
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
