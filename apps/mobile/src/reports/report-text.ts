import type { ReportAction, ReportRecord } from '@tornaki/domain/reports';
import type { MessageKey } from '@tornaki/i18n';
import type { Ui } from '../customer-ui';
import type { IconName } from '../ui/icon-paths';

/**
 * What a report's page and its row say (owner decision 85, Stage C7.2), from the facts the API sent. Who handles a
 * report and what the customer may do is the server's; only the words around it are chosen here.
 */
export type Standing =
  | 'waiting'
  | 'replied'
  | 'missed'
  | 'support'
  | 'transfer'
  | 'rejected'
  | 'final'
  | 'upheld'
  | 'arranged'
  | 'closed';

const SUPPORT_CAUSES = {
  first_response_missed: 'missed',
  customer: 'support',
  subscription_expired: 'transfer',
} as const satisfies Record<string, Standing>;

export function standingOf(report: ReportRecord): Standing {
  const { status, outcome, escalation, firstRespondedAt, reward, actions } = report;
  if (status === 'rejected') return 'rejected';
  if (status === 'closed') return outcome === 'collected' ? 'closed' : 'final';
  if (status === 'upheld') {
    // Its deadline is set, and told, only with the pickup notice.
    const arranged = actions.some(({ kind }) => kind === 'pickup_available');
    return arranged && reward.state === 'available' ? 'arranged' : 'upheld';
  }
  if (escalation) return SUPPORT_CAUSES[escalation.cause];
  return firstRespondedAt === null ? 'waiting' : 'replied';
}

export const standingTitle = (report: ReportRecord, ui: Ui): string =>
  ui.text(`report.${standingOf(report)}.title`);

/** A moment of this report: in its program's zone, or in the phone's when that is not known here. */
export const momentOf = (iso: string, { reward }: ReportRecord, ui: Ui): string =>
  reward.timeZone === null ? ui.date(iso) : ui.moment(iso, reward.timeZone);

/** Which zone the times of its page are in. */
export const zoneText = ({ reward }: ReportRecord, ui: Ui): string =>
  reward.timeZone === null
    ? ui.text('report.phoneZone')
    : ui.text('report.zone', { zone: ui.zone(reward.timeZone) });

/** What its standing means for the customer, under the title. */
export function standingBody(report: ReportRecord, ui: Ui): string {
  const standing = standingOf(report);
  const { reward, appealEnded, escalationAllowedUntil: until } = report;
  if (standing === 'rejected') {
    if (appealEnded) return ui.text('report.rejected.ended');
    return until === null
      ? ui.text('report.rejected.body')
      : ui.text('report.rejected.until', { date: momentOf(until, report, ui) });
  }
  if (standing === 'upheld')
    return ui.text(reward.state === 'available' ? 'report.upheld.soon' : `report.upheld.${reward.state}`);
  if (standing === 'arranged')
    return ui.text('report.arranged.body', { date: momentOf(reward.deadline, report, ui) });
  return ui.text(`report.${standing}.body`);
}

/** Drawn as a message, and not as plain words (CUS-05-064 overdue, 065 ongoing, 066 closed and rejected). */
export const isMessage = (standing: Standing): boolean =>
  ['missed', 'replied', 'rejected', 'final', 'closed'].includes(standing);

/** Who decided it, as its steps tell; null when they do not say. */
export function decidedBy({ actions }: ReportRecord): 'manager' | 'support' | null {
  const by = actions.findLast(({ kind }) => kind === 'rejected' || kind === 'upheld')?.by;
  return by === 'manager' || by === 'support' ? by : null;
}

/** The lines of its row: shop and reference, and when it was filed. */
export function rowLines(report: ReportRecord, ui: Ui): string {
  const filed = momentOf(report.filedAt, report, ui);
  return [
    [ui.name(report.shop.name), ui.text('complaint.reference', { reference: ui.ltr(report.reference) })].join(
      ' · ',
    ),
    ui.text('report.filed', {
      date: report.reward.timeZone === null ? ui.text('notified.phoneTime', { date: filed }) : filed,
    }),
  ].join('\n');
}

/** One step of its history. */
export function stepTitle({ kind, by }: ReportAction, ui: Ui): string {
  const own = (kind === 'upheld' || kind === 'rejected') && (by === 'manager' || by === 'support');
  return ui.text((own ? `report.step.${kind}.${by}` : `complaint.action.${kind}`) as MessageKey);
}

/** Who acted, at a glance; the words say it too. */
const ICONS: Record<ReportAction['by'], IconName> = {
  customer: 'profile',
  manager: 'store',
  support: 'star',
  system: 'clock',
};
export const stepIcon = ({ by }: ReportAction): IconName => ICONS[by];
