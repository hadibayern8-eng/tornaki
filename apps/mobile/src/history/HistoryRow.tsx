import type { HistoryRecord } from '@tornaki/domain/history';
import type { Ui } from '../customer-page';
import { Fact } from '../profile/Fact';
import { ListRow } from '../ui';
import { canOpen, recordLines, recordTitle } from './history-text';

/** One record of the history; one that leads nowhere has no arrow and does nothing on a tap. */
export function HistoryRow({ record, ui, onOpen }: { record: HistoryRecord; ui: Ui; onOpen: () => void }) {
  const title = recordTitle(record, ui);
  const lines = recordLines(record, ui).filter((line) => line !== '');
  const { state } = record;
  const status = state === null ? undefined : ui.text(`record.state.${state}`);
  if (!canOpen(record))
    return <Fact icon="receipt" title={title} details={status ? [...lines, status] : lines} />;
  return (
    <ListRow
      icon="receipt"
      title={title}
      supporting={lines.join('\n')}
      status={status}
      attention={state === 'waiting' || state === 'cancelled'}
      onPress={onOpen}
    />
  );
}
