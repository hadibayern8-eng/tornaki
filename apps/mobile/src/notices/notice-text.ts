import { noticeTarget, type NoticeRecord } from '@tornaki/domain/notices';
import { localDateOf } from '@tornaki/domain/programs';
import type { MessageKey } from '@tornaki/i18n';
import type { Ui } from '../customer-ui';
import type { IconName } from '../ui/icon-paths';

/**
 * What a notice says (owner decision 84, C7-D02), from the facts the API sent. A cause or an extent that is not
 * known is not told, and only a notice that opens something says to open it (84A).
 */
export function noticeTitle(notice: NoticeRecord, ui: Ui): string {
  const { kind, change, shop, pickupUntil, timeZone } = notice;
  if (kind === 'return_recorded') {
    if (!change || shop === null) return ui.text('notified.change');
    const extent = {
      true: 'notified.return.full',
      false: 'notified.return.partial',
      null: 'notified.return',
    };
    const key = change.kind === 'return' ? extent[`${change.fullReturn}`] : `notified.${change.kind}`;
    return ui.text(key as MessageKey, { shop: ui.name(shop) });
  }
  if ((kind === 'handover_reported' || kind === 'complaint_rejected') && !noticeTarget(notice))
    return ui.text(`notified.${kind}.plain`);
  if (kind !== 'pickup_available') return ui.text(`notified.${kind}`);
  // The reward's effective deadline now, in the program's zone (P05-10).
  return pickupUntil === null || timeZone === null
    ? ui.text('notified.pickup_available.any')
    : ui.text('notified.pickup_available', { date: ui.moment(pickupUntil, timeZone) });
}

/**
 * The lines below it: the report and the program it is about, and when the notice came, in the zone of its shop or
 * program. A change recorded on an earlier day has that time as well.
 */
export function noticeLines(notice: NoticeRecord, ui: Ui): string[] {
  const { complaintId, complaintReference, program, change, deliveredAt, timeZone } = notice;
  const report =
    complaintId === null || complaintReference === null
      ? []
      : [ui.text('notified.report', { reference: ui.ltr(complaintReference) })];
  const came =
    timeZone === null
      ? ui.text('notified.phoneTime', { date: ui.date(deliveredAt) })
      : ui.moment(deliveredAt, timeZone);
  const lines = [[...report, ...(program === null ? [] : [ui.name(program)]), came].join(' · ')];
  if (!change || timeZone === null) return lines;
  const day = (iso: string) => localDateOf(new Date(iso), timeZone);
  if (day(change.recordedAt) !== day(deliveredAt))
    lines.push(ui.text('record.time.recorded', { date: ui.moment(change.recordedAt, timeZone) }));
  return lines;
}

/** What it is about, at a glance. */
export function noticeIcon({ kind }: NoticeRecord): IconName {
  if (kind === 'return_recorded') return 'receipt';
  if (kind === 'other') return 'bell';
  if (kind === 'deletion_received') return 'profile';
  return kind.startsWith('complaint') ? 'list' : 'gift';
}
