import { isSameReport, readReportsPage, type ReportRecord } from '@tornaki/domain/reports';
import type { CheckoutCall } from '../checkout-flow';
import { createPagedList } from '../paged-list';

/**
 * The customer's reports of a refused pickup (owner decision 85, Stage C7.2). This is the only owner of the list.
 * The report and the form in front, sending and escalating belong to customer-flow.ts, with every other command.
 */
export type ReportsFlow = ReturnType<typeof createReportsFlow>;

/** Nothing can change any more about where it stands; the others are read again with the list. */
const isSettled = ({ status }: ReportRecord) => status === 'upheld' || status === 'closed';

export function createReportsFlow({ call }: { call: CheckoutCall }) {
  const list = createPagedList<ReportRecord>({
    call,
    path: '/v1/me/complaints',
    field: 'complaints',
    read: (answer) => {
      const page = readReportsPage(answer);
      return page?.records.every(agrees) ? page : null;
    },
    at: ({ filedAt }) => filedAt,
    isSettled,
  });

  /** Whether a report read now can be the one the list shows under its ID. */
  function agrees(report: ReportRecord): boolean {
    const shown = list.getState().items.find(({ id }) => id === report.id);
    return !shown || isSameReport(shown, report);
  }
  return { ...list, agrees };
}
