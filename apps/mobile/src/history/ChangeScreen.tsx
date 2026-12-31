import { AppText, Button, ListRow } from '../ui';
import { Fact } from '../profile/Fact';
import { changeLines, changeTitle, recordTitle } from './history-text';
import { RecordPage, type PurchaseViewProps } from './RecordPage';

/**
 * One return, correction or corrected return (CUS-05-059 and 062): what was affected, what it did to the balance
 * and the reward in each program, and why. Money given back is between the customer and the shop: none is told.
 */
export function ChangeScreen({ changeId, ...props }: PurchaseViewProps & { changeId: string }) {
  const { purchase, flow, ui } = props;
  const change = purchase.changes.find(({ id }) => id === changeId);
  if (!change) return null;
  const programs = new Map(purchase.programs.map((program) => [program.programId, program]));
  const title = changeTitle(change, ui);
  const kind = recordTitle(change, ui);
  const at = (iso: string) => ui.moment(iso, purchase.timeZone);
  const corrects = purchase.changes.find(({ id }) => id === change.corrects);
  const corrected = purchase.changes.find((other) => other.corrects === change.id);
  const reward = change.lines.find(({ rewardId }) => rewardId !== null)?.rewardId;
  const reference = purchase.receiptReference ?? purchase.reference;
  return (
    <RecordPage
      {...props}
      title={title}
      actions={
        <>
          {reward && (
            <Button label={ui.text('record.reward')} onPress={() => void flow.openChangedReward(reward)} />
          )}
          <Button
            variant={reward ? 'secondary' : 'primary'}
            label={ui.text('record.list.title')}
            onPress={flow.history.showList}
          />
        </>
      }
    >
      {title !== kind && <AppText tone="muted">{kind}</AppText>}
      {change.lines.map((line) => {
        const program = programs.get(line.programId);
        return (
          <Fact
            key={line.programId}
            icon="light"
            title={ui.name(program?.name ?? '')}
            details={changeLines(change, line, program?.terms?.earning ?? null, ui)}
          />
        );
      })}
      <Fact icon="list" title={ui.text('record.reason')} details={[ui.name(change.reason)]} />
      <Fact
        icon="clock"
        title={ui.text('record.time.recorded', { date: at(change.recordedAt) })}
        details={[ui.text('record.times.zone', { zone: ui.zone(purchase.timeZone) })]}
      />
      <ListRow
        icon="receipt"
        title={ui.text(purchase.kind === 'sale' ? 'record.purchase' : 'record.outage_purchase')}
        supporting={[
          ...(reference === null ? [] : [ui.ltr(reference)]),
          ui.name(purchase.shopName ?? purchase.currentShopName),
          at(purchase.purchasedAt),
        ].join(' · ')}
        onPress={flow.history.openPurchase}
      />
      {corrects && (
        <ListRow
          icon="receipt"
          title={ui.text('record.corrects')}
          supporting={at(corrects.recordedAt)}
          onPress={() => flow.history.openChange(corrects.id)}
        />
      )}
      {corrected && (
        <ListRow
          icon="receipt"
          title={ui.text('record.corrected')}
          supporting={at(corrected.recordedAt)}
          onPress={() => flow.history.openChange(corrected.id)}
        />
      )}
    </RecordPage>
  );
}
