import { StyleSheet, Text, View } from 'react-native';
import { roles } from '@tornaki/tokens';
import { Failed, Loading, Page, rewardLine, type ViewProps } from '../customer-page';
import { Button } from '../ui';
import { HandoverQuestion } from './HandoverQuestion';
import { ShortCode } from './ShortCode';

/** One reward: where it stands, its short code, and what the customer can answer or report. */
export function RewardScreen({ flow, state, ui }: ViewProps) {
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
      <HandoverQuestion {...page} asked={reward.handover !== null} />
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

const styles = StyleSheet.create({
  body: { fontSize: 15, color: roles['text.primary'] },
  muted: { fontSize: 14, color: roles['text.muted'] },
  card: {
    borderWidth: 1,
    borderColor: roles['border.decorative'],
    borderRadius: 12,
    padding: 12,
    gap: 6,
    backgroundColor: roles['surface.card'],
  },
  alert: { borderRadius: 8, padding: 12, fontSize: 15 },
  info: { color: roles['status.info.text'], backgroundColor: roles['status.info.background'] },
  success: { color: roles['status.success.text'], backgroundColor: roles['status.success.background'] },
});
