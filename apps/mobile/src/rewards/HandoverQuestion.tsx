import { StyleSheet, Text, View } from 'react-native';
import { roles } from '@tornaki/tokens';
import type { ViewProps } from '../customer-page';
import { Button } from '../ui';

/** A cashier reported handing the reward over without a confirmation: the customer says what happened. */
export function HandoverQuestion({ flow, state, ui, asked }: ViewProps & { asked: boolean }) {
  const heldAnswer = state.held.find((item) => item.name === 'handover');
  if (heldAnswer)
    return (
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
    );
  if (!asked) return null;
  return (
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
  );
}

const styles = StyleSheet.create({
  subtitle: { fontSize: 17, fontWeight: '700', color: roles['text.primary'] },
  body: { fontSize: 15, color: roles['text.primary'] },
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
});
