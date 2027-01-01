import type { ReportRecord } from '@tornaki/domain/reports';
import { Page, type ViewProps } from '../customer-page';
import { Fact } from '../profile/Fact';
import { AppText, Button, DeliberateButton } from '../ui';

/**
 * The only page that escalates a report, and only on its own button (owner decision 85, C7-D04). Astra has no drawing
 * of it; it follows the question before a sign-out. The button may stand where the one before it was pressed, so a
 * gesture that began before does nothing. Cancel and Back send nothing.
 */
export function EscalateQuestion({ report, ...view }: ViewProps & { report: ReportRecord }) {
  const { flow, state, ui } = view;
  const sending = state.busy === 'escalate';
  return (
    <Page
      {...view}
      title={ui.text('report.question.title')}
      actions={
        <>
          <DeliberateButton
            label={ui.text('report.question.confirm')}
            busy={sending}
            busyLabel={ui.text('signIn.loading')}
            onPress={() => void flow.escalate()}
          />
          <Button
            variant="secondary"
            label={ui.text('common.cancel')}
            disabled={sending}
            onPress={flow.back}
          />
        </>
      }
    >
      <AppText>
        {ui.text(report.status === 'rejected' ? 'report.question.rejected' : 'report.question.open')}
      </AppText>
      <AppText>{ui.text('report.question.once')}</AppText>
      <Fact
        icon="receipt"
        title={ui.text('complaint.reference', { reference: ui.ltr(report.reference) })}
        details={[`${ui.name(report.reward.programName)} · ${ui.name(report.shop.name)}`]}
      />
    </Page>
  );
}
