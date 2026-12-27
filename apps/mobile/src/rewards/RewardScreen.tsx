import { StyleSheet, View } from 'react-native';
import type { RewardDetail } from '../customer-flow';
import { Failed, Loading, Page, rewardLine, type Ui, type ViewProps } from '../customer-page';
import type { ErrorInfo } from '../error-info';
import { AppText, Banner, Button, ListRow, ScreenMessage } from '../ui';
import { color, space } from '../ui/theme';
import { shopsLine } from '../wallet/ProgramScreen';
import { CodeTicket, useCodeRunning, type ShownCode } from './CodeTicket';
import { HandoverAnswers, HandoverQuestion } from './HandoverQuestion';
import { completedText, dateOf, pausedText, situationOf, type Situation } from './reward-text';
import { RewardTicket } from './RewardTicket';

const TITLES = {
  ready: 'pickup.ready.title',
  extended: 'pickup.extended.title',
  honored: 'pickup.honored.title',
  paused: 'pickup.paused.title',
  handover: 'reward.handover.title',
  expired: 'pickup.expired.title',
  collected: 'pickup.collected.title',
} as const satisfies Record<Situation, string>;

/** Drawn with an editorial heading; the others have a plain one. */
const EDITORIAL: ReadonlySet<Situation> = new Set(['ready', 'extended', 'collected']);

/** One reward: where it stands, its code, and what the customer can answer or report (CUS-05-050 to 061). */
export function RewardScreen(props: ViewProps) {
  const { flow, state, ui } = props;
  const loaded = state.reward?.status === 'ready' ? state.reward : null;
  const reward = loaded?.value ?? null;
  const situation = reward && situationOf(reward, state.held);
  // Never another reward's code, nor one of a reward that cannot be collected with it now.
  const collectable = situation === 'ready' || situation === 'extended' || situation === 'honored';
  const code = collectable && state.code?.rewardId === reward?.id ? state.code : null;
  const shown = code && 'code' in code ? code : null;
  const running = useCodeRunning(shown, reward);

  if (state.reward?.status === 'error') return <NotShown {...props} error={state.reward.error} />;
  if (!loaded || !reward || !situation)
    return (
      <Page {...props}>
        <Loading ui={ui} label="pickup.loading" />
      </Page>
    );

  const recovered = code !== null && 'recovered' in code;
  // A new code may exist, until a definite answer: also while the request is on its way again.
  const doubtful = state.held.some((item) => item.name === 'code' && (!item.sending || item.resending));
  const fromNotice = situation === 'ready' && state.screen.kind === 'reward' && state.screen.notice === true;
  const review = reward.cases.find((item) => item.kind === 'post_collection_return');
  const refusable =
    (reward.state === 'available' || reward.state === 'paused') &&
    reward.complaint?.status !== 'open' &&
    reward.complaint?.status !== 'rejected';
  const title = shown
    ? running
      ? situation === 'extended'
        ? 'pickup.code.personal'
        : 'pickup.code.title'
      : 'pickup.code.expired.title'
    : fromNotice
      ? 'pickup.notice.title'
      : TITLES[situation];
  const editorial = shown ? running : EDITORIAL.has(situation) && !fromNotice;

  return (
    <Page
      {...props}
      title={ui.text(title)}
      heading={editorial ? 'display' : undefined}
      problem={state.error?.code === 'reward_reserved' ? ui.text('pickup.reserved') : undefined}
      actions={
        <>
          {collectable && (
            <Button
              variant={running ? 'secondary' : 'primary'}
              label={ui.text(
                recovered ? 'reward.code.new' : shown ? 'reward.code.refresh' : 'pickup.code.show',
              )}
              busy={state.busy === 'code'}
              busyLabel={ui.text('signIn.loading')}
              onPress={() => void flow.showCode()}
            />
          )}
          {situation === 'handover' && !state.held.some((item) => item.name === 'handover') && (
            <HandoverAnswers {...props} />
          )}
          {situation === 'paused' && (
            <Button label={ui.text('pickup.terms')} onPress={() => void flow.openTerms()} />
          )}
          {(situation === 'expired' || situation === 'collected') && (
            <Button
              label={ui.text(situation === 'expired' ? 'pickup.expired.history' : 'past.history')}
              onPress={flow.openHistory}
            />
          )}
          {refusable && (
            <Button variant="secondary" label={ui.text('pickup.refusal')} onPress={flow.openComplaintForm} />
          )}
        </>
      }
    >
      {state.done === 'handover' && reward.state === 'available' && (
        <Banner tone="success" message={ui.text('reward.handover.released')} />
      )}
      {situation === 'handover' ? (
        <HandoverQuestion {...props} reward={reward} />
      ) : (
        <Lead {...{ reward, situation, shown, running, fromNotice, ui }} />
      )}
      {recovered && <Banner tone="info" message={ui.text('reward.code.recovered')} />}
      {shown ? (
        <CodeTicket shown={shown} reward={reward} ui={ui} />
      ) : (
        <Standing reward={reward} situation={situation} ui={ui} />
      )}
      {shown && running && doubtful && (
        <Banner tone="warning" alert message={ui.text('pickup.code.replacing')} />
      )}
      {loaded.stale && (
        <Stale
          ui={ui}
          error={loaded.stale}
          busy={loaded.reading === true}
          onRetry={() => void flow.refresh()}
        />
      )}
      {shown && running && <AppText tone="muted">{ui.text('pickup.code.next')}</AppText>}
      {review && (
        <Banner
          tone="info"
          message={
            review.status === 'open'
              ? ui.text('reward.review.open')
              : ui.text(`reward.review.${(review.outcome ?? 'other') as 'other'}`, {
                  reason: review.reason ?? '',
                })
          }
        />
      )}
      {(reward.state === 'available' || reward.state === 'paused') && reward.shops.length > 0 && (
        <ListRow
          icon="pin"
          title={ui.text('pickup.shops')}
          supporting={shopsLine({ shops: reward.shops, shopCount: reward.shops.length }, ui)}
          onPress={flow.openPickup}
        />
      )}
      {situation !== 'paused' && (
        <ListRow
          icon="book"
          title={ui.text('program.terms')}
          supporting={reward.programName}
          onPress={() => void flow.openTerms()}
        />
      )}
      {reward.complaint && (
        <ListRow
          icon="receipt"
          title={ui.text('pickup.complaint')}
          supporting={ui.text('complaint.reference', { reference: ui.ltr(reward.complaint.reference) })}
          onPress={() => void flow.openComplaint(reward.complaint?.id as string)}
        />
      )}
    </Page>
  );
}

/** Under the title: what this state means for the customer. */
function Lead({
  reward,
  situation,
  shown,
  running,
  fromNotice,
  ui,
}: {
  reward: RewardDetail;
  situation: Exclude<Situation, 'handover'>;
  shown: ShownCode | null;
  running: boolean;
  fromNotice: boolean;
  ui: Ui;
}) {
  if (situation === 'paused') return <Banner tone="info" message={pausedText(reward, ui)} />;
  if (situation === 'expired') return <Banner tone="error" message={ui.text('pickup.expired.body')} />;
  if (fromNotice && !shown)
    return (
      // As drawn, in the tone of the notice; it is no failure, so it is not read out as one.
      <Banner
        tone="error"
        alert={false}
        message={ui.text('pickup.notice.body', dateOf(reward.deadline, reward, ui))}
      />
    );
  return <AppText tone="muted">{leadText()}</AppText>;

  function leadText(): string {
    if (shown && !running) return ui.text('pickup.code.expired.body');
    if (shown)
      return reward.brand === undefined
        ? ui.text('pickup.code.any')
        : ui.text('pickup.code.body', { brand: ui.name(reward.brand) });
    if (situation === 'collected') {
      const when = dateOf(reward.collectedAt ?? reward.deadline, reward, ui);
      return reward.collectedShop
        ? ui.text('pickup.collected.body', { ...when, shop: ui.name(reward.collectedShop) })
        : ui.text('pickup.collected.any', when);
    }
    return ui.text(`pickup.${situation as 'ready' | 'extended' | 'honored'}.body`);
  }
}

/** The reward itself: on its ticket, or in plain lines while there is nothing to collect. */
function Standing({ reward, situation, ui }: { reward: RewardDetail; situation: Situation; ui: Ui }) {
  if (situation === 'paused' || situation === 'expired')
    return (
      <View>
        <AppText variant="row">{rewardLine(reward, ui)}</AppText>
        <AppText variant="supporting" tone="muted">
          {reward.brand ?? reward.programName}
        </AppText>
        {situation === 'expired' && (
          <AppText variant="supporting" tone="muted">
            {ui.text('pickup.expired.date', dateOf(reward.deadline, reward, ui))}
          </AppText>
        )}
      </View>
    );
  const collected = situation === 'collected';
  return (
    <RewardTicket reward={reward} ui={ui} collected={collected}>
      <AppText variant="section" center style={styles.text}>
        {completedText(reward, ui)}
      </AppText>
      <AppText variant="ticketLabel" center style={styles.text}>
        {collected
          ? ui.text('pickup.collected.day', {
              date: ui.day(reward.collectedAt ?? reward.deadline, reward.timeZone),
            })
          : ui.text('pickup.until', dateOf(reward.deadline, reward, ui))}
      </AppText>
    </RewardTicket>
  );
}

/**
 * The reward could not be read again (C2-D03): what is shown stays, and so does a code until its own end.
 * Under the ticket, so that the code stays in view with it.
 */
function Stale({
  ui,
  error,
  busy,
  onRetry,
}: {
  ui: Ui;
  error: ErrorInfo;
  busy: boolean;
  onRetry: () => void;
}) {
  return (
    <ScreenMessage about={error}>
      <View style={styles.stack}>
        <Banner
          tone="warning"
          alert
          message={ui.text(error.code === 'network' ? 'pickup.stale.offline' : 'pickup.stale.error')}
        />
        <Button
          variant="secondary"
          label={ui.text('signIn.retry')}
          busy={busy}
          busyLabel={ui.text('pickup.loading')}
          onPress={onRetry}
        />
      </View>
    </ScreenMessage>
  );
}

/** No reward to show: one that is gone cannot be tried again. */
function NotShown({ error, ...props }: ViewProps & { error: ErrorInfo }) {
  const { flow, ui } = props;
  if (error.code !== 'reward_not_found')
    return (
      <Page {...props}>
        <Failed ui={ui} error={error} onRetry={() => void flow.refresh()} />
      </Page>
    );
  return (
    <Page
      {...props}
      title={ui.text('pickup.gone.title')}
      actions={<Button label={ui.text('reward.back')} onPress={flow.back} />}
    >
      <Banner tone="info" message={ui.text('pickup.gone.body')} />
    </Page>
  );
}

const styles = StyleSheet.create({
  text: { color: color['reward.earned.text'] },
  stack: { gap: space[2] },
});
