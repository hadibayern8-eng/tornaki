import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Locale } from '@tornaki/i18n';
import { roles } from '@tornaki/tokens';
import { SignedInAs, SignOut } from './AppScreen';
import type { CheckoutCall } from './checkout-flow';
import { clock, secondsLeft } from './collection-flow';
import { cardScreens, createCustomerFlow, reportChanged, type ComplaintView } from './customer-flow';
import {
  Failed,
  ListFooter,
  Loading,
  Page,
  customerUi,
  rewardLine,
  type Ui,
  type ViewProps,
} from './customer-page';
import { appNotifications } from './device-setup';
import { useLeaveGuard } from './leave-guard';
import { createPreferencesFlow } from './preferences-flow';
import { PreferencesScreen } from './PreferencesScreen';
import { Button, ListRow } from './ui';
import { CardScreens } from './wallet/CardScreens';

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
  const ui = customerUi(locale);
  const view = { flow, state, ui };
  const { screen, tab } = state;
  const cards = cardScreens(screen);

  // The wallet's own screens stay under what is shown over them, so Back finds each as it was left.
  if (cards.length > 0 || (screen.kind === 'tabs' && tab === 'wallet'))
    return (
      <CardScreens {...view} cards={cards}>
        {screen.kind === 'reward' && <Reward {...view} />}
        {screen.kind === 'complaintForm' && <ComplaintForm {...view} />}
        {screen.kind === 'complaint' && <Complaint {...view} />}
      </CardScreens>
    );
  if (screen.kind === 'reward') return <Reward {...view} />;
  if (screen.kind === 'complaintForm') return <ComplaintForm {...view} />;
  if (screen.kind === 'complaint') return <Complaint {...view} />;
  if (tab === 'history') return <History {...view} />;
  if (tab === 'notices') return <Notices {...view} />;
  if (tab === 'account') return <Account {...view} />;
  return (
    <PreferencesScreen
      locale={locale}
      flow={preferences}
      notifications={appNotifications}
      onBack={flow.back}
    />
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
    backgroundColor: roles['surface.card'],
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: roles['action.primary.background'] },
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
