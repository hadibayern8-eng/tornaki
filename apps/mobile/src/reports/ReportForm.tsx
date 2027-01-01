import { StyleSheet, View } from 'react-native';
import { REPORT_TEXT_LIMIT, reportTextLength } from '@tornaki/domain/reports';
import { reportChanged, reportReady } from '../customer-flow';
import { Page, rewardLine, type ViewProps } from '../customer-page';
import { useLeaveGuard } from '../leave-guard';
import { Fact } from '../profile/Fact';
import { AppText, Banner, Button, ListRow, TextField } from '../ui';
import { space } from '../ui/theme';

/**
 * A refused pickup, in the customer's words (CUS-05-063). The server records when it was sent, so no time is asked
 * for (C7-D06). With several shops none is chosen beforehand (C7-R02). A text that is too long is kept as written, and
 * is never cut: it cannot be sent before it fits.
 */
export function ReportForm(view: ViewProps) {
  const { flow, state, ui } = view;
  const { form } = state;
  const reward = state.reward?.status === 'ready' ? state.reward.value : null;
  const shops = reward?.shops ?? [];
  const sent = state.held.find((item) => item.name === 'complaint');
  // A report already sent is shown as it was sent and cannot be edited until it is confirmed (P05-15).
  const held = sent !== undefined;
  const doubted = sent !== undefined && (!sent.sending || sent.resending === true);
  const { guard, dialog } = useLeaveGuard(ui.locale, !held && reportChanged(state));
  const left = REPORT_TEXT_LIMIT - reportTextLength(form.description);
  return (
    <>
      <Page
        {...view}
        onBack={guard(flow.back)}
        title={ui.text('report.form.title')}
        actions={
          (!held || sent.sending) && (
            <Button
              label={ui.text('report.form.send')}
              busy={state.busy === 'complaint'}
              busyLabel={ui.text('signIn.loading')}
              disabled={!held && !reportReady(state)}
              onPress={() => void flow.fileComplaint()}
            />
          )
        }
      >
        {doubted && <Banner tone="info" message={ui.text('report.form.held')} />}
        <AppText tone="muted">{ui.text('report.form.lead')}</AppText>
        {reward && (
          <Fact icon="gift" title={ui.name(reward.programName)} details={[ui.name(rewardLine(reward, ui))]} />
        )}
        <View style={styles.stack}>
          <AppText variant="section" accessibilityRole="header">
            {ui.text('report.form.shop')}
          </AppText>
          {shops.length === 0 && <Banner tone="info" icon="store" message={ui.text('report.form.noShop')} />}
          {shops.map((shop) => (
            <ListRow
              key={shop.id}
              title={ui.name(shop.name)}
              selected={form.shopId === shop.id}
              disabled={held}
              onPress={() => flow.setForm({ shopId: shop.id })}
            />
          ))}
        </View>
        <View style={styles.stack}>
          <TextField
            label={ui.text('report.form.text')}
            value={form.description}
            disabled={held}
            multiline
            hint={ui.text('report.form.left', { left: Math.max(left, 0), limit: REPORT_TEXT_LIMIT })}
            error={left < 0 ? ui.text('report.form.over', { over: -left }) : undefined}
            onChangeText={(description) => flow.setForm({ description })}
          />
          <AppText variant="supporting" tone="muted">
            {ui.text('report.form.rule')}
          </AppText>
        </View>
      </Page>
      {dialog}
    </>
  );
}

const styles = StyleSheet.create({ stack: { gap: space[2] } });
