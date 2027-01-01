import type { ReportRecord } from '@tornaki/domain/reports';
import { StyleSheet, View } from 'react-native';
import { Failed, Loading, Page, type Ui, type ViewProps } from '../customer-page';
import { Fact } from '../profile/Fact';
import { AppText, Banner, Button } from '../ui';
import { space } from '../ui/theme';
import { StaleWarning } from '../wallet/StaleWarning';
import { EscalateQuestion } from './EscalateQuestion';
import {
  decidedBy,
  isMessage,
  momentOf,
  standingBody,
  standingOf,
  standingTitle,
  stepIcon,
  stepTitle,
  zoneText,
} from './report-text';

/**
 * One report: where it stands, its facts, and every step so far (CUS-05-064 to 068). It is one page for all of its
 * states (C7-D05), chosen from what the server answered.
 */
export function ReportScreen(view: ViewProps) {
  const { flow, state, ui } = view;
  const { complaint: shown, screen } = state;
  if (shown?.status === 'error') return <NotShown {...view} code={shown.error.code} />;
  if (shown?.status !== 'ready')
    return (
      <Page {...view}>
        <Loading ui={ui} label="report.loading" />
      </Page>
    );
  const report = shown.value;
  if (screen.kind === 'complaint' && screen.question) return <EscalateQuestion {...view} report={report} />;

  const standing = standingOf(report);
  const body = standingBody(report, ui);
  const at = (iso: string) => momentOf(iso, report, ui);
  // One on its way, or never confirmed, is the only one this page can send.
  const escalating = state.held.some((item) => item.name === 'escalate');
  const reason = standing === 'closed' ? null : report.decisionReason;
  return (
    <Page
      {...view}
      title={standingTitle(report, ui)}
      actions={
        <>
          {report.canEscalate && (!escalating || state.busy === 'escalate') && (
            <Button
              label={ui.text('report.escalate')}
              busy={escalating}
              busyLabel={ui.text('signIn.loading')}
              onPress={flow.askEscalation}
            />
          )}
          {standing === 'closed' && (
            <Button label={ui.text('record.list.title')} onPress={flow.openHistory} />
          )}
          <Button
            variant={report.status === 'upheld' ? 'primary' : 'secondary'}
            label={ui.text('report.reward')}
            onPress={() => void flow.openReportedReward()}
          />
        </>
      }
    >
      {shown.stale && (
        <StaleWarning
          ui={ui}
          error={shown.stale}
          busy={shown.reading === true}
          onRetry={() => void flow.refresh()}
        />
      )}
      <Outcome report={report} done={state.done} ui={ui} />
      {isMessage(standing) ? <Banner tone="info" message={body} /> : <AppText tone="muted">{body}</AppText>}
      <View style={styles.stack}>
        <Fact
          icon="receipt"
          title={ui.text('complaint.reference', { reference: ui.ltr(report.reference) })}
          details={[ui.text('report.filed', { date: at(report.filedAt) })]}
        />
        <Fact icon="gift" title={ui.name(report.reward.programName)} details={[ui.name(report.shop.name)]} />
        {/* A deadline that was met is over: what counts then is the reply. */}
        {standing === 'waiting' && (
          <Fact icon="clock" title={ui.text('report.due')} details={[at(report.firstResponseDueAt)]} />
        )}
        {report.status === 'open' && report.firstRespondedAt !== null && (
          <Fact icon="store" title={ui.text('report.replied')} details={[at(report.firstRespondedAt)]} />
        )}
        {reason !== null && report.decidedAt !== null && (
          <Fact
            icon="list"
            title={ui.text(`report.reason.${decidedBy(report) ?? 'any'}`)}
            details={[ui.name(reason), ui.text('report.decided', { date: at(report.decidedAt) })]}
          />
        )}
      </View>
      <View style={styles.stack}>
        <AppText variant="section" accessibilityRole="header">
          {ui.text('report.steps')}
        </AppText>
        {report.actions.map((action, index) => (
          <Fact
            key={`${index}-${action.at}`}
            icon={stepIcon(action)}
            title={stepTitle(action, ui)}
            details={[at(action.at), ...(action.message === null ? [] : [ui.name(action.message)])]}
          />
        ))}
        <AppText variant="supporting" tone="muted">
          {zoneText(report, ui)}
        </AppText>
      </View>
    </Page>
  );
}

/** What the command that led here did. A report that existed before is never said to have been sent now. */
function Outcome({ report, done, ui }: { report: ReportRecord; done: string | null; ui: Ui }) {
  if (done === 'complaint')
    return (
      <Banner tone="success" message={ui.text('report.sent', { reference: ui.ltr(report.reference) })} />
    );
  if (done === 'onFile')
    return (
      <Banner
        tone="info"
        icon="receipt"
        message={ui.text('report.onFile', { reference: ui.ltr(report.reference) })}
      />
    );
  if (done === 'another') return <Banner tone="warning" alert message={ui.text('report.another')} />;
  if (done === 'existing')
    return (
      <Banner
        tone="warning"
        alert
        message={ui.text('report.existing', { shop: ui.name(report.shop.name) })}
      />
    );
  if (done === 'escalate' && report.handledBy === 'support')
    return <Banner tone="success" message={ui.text('report.escalated')} />;
  return null;
}

/** No report to show: one that is not the customer's, or not there, cannot be tried again. */
function NotShown({ code, ...view }: ViewProps & { code?: string }) {
  const { flow, ui } = view;
  if (code !== 'complaint_not_found')
    return (
      <Page {...view}>
        <Failed ui={ui} error={{ code }} onRetry={() => void flow.refresh()} />
      </Page>
    );
  return (
    <Page
      {...view}
      title={ui.text('notified.gone.report.title')}
      actions={<Button label={ui.text('reward.back')} onPress={flow.back} />}
    >
      <Banner tone="info" message={ui.text('notified.gone.report.body')} />
    </Page>
  );
}

const styles = StyleSheet.create({ stack: { gap: space[2] } });
