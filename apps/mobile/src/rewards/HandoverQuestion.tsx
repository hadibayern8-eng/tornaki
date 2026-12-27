import type { RewardDetail } from '../customer-flow';
import type { ViewProps } from '../customer-page';
import { AppText, Banner, Button } from '../ui';

/** A cashier reported handing the reward over without a confirmation: the customer says what happened. */
export function HandoverQuestion({ state, ui, reward }: ViewProps & { reward: RewardDetail }) {
  const held = state.held.find((item) => item.name === 'handover');
  if (held) {
    const answer =
      held.answer === 'not_received' ? 'reward.handover.notReceived' : 'reward.handover.received';
    return <Banner tone="info" message={ui.text('reward.handover.held', { answer: ui.text(answer) })} />;
  }
  const { handover } = reward;
  return (
    <>
      <AppText tone="muted">{ui.text('reward.handover.body')}</AppText>
      {handover?.shop && (
        <AppText variant="supporting" tone="muted">
          {ui.text('pickup.handover.reported', {
            shop: ui.name(handover.shop),
            date: ui.moment(handover.reportedAt, reward.timeZone),
          })}
        </AppText>
      )}
    </>
  );
}

/** The two answers, while none was sent. */
export function HandoverAnswers({ flow, state, ui }: ViewProps) {
  const disabled = state.busy === 'handover';
  return (
    <>
      <Button
        label={ui.text('reward.handover.received')}
        disabled={disabled}
        onPress={() => void flow.answerHandover('received')}
      />
      <Button
        variant="secondary"
        label={ui.text('reward.handover.notReceived')}
        disabled={disabled}
        onPress={() => void flow.answerHandover('not_received')}
      />
    </>
  );
}
