import type { PurchaseRecord } from '@tornaki/domain/history';
import { AppText, Banner, Button, ListRow } from '../ui';
import { Fact } from '../profile/Fact';
import {
  changeTitle,
  amountText,
  programLines,
  purchaseLead,
  purchaseTimes,
  recordTitle,
} from './history-text';
import { RecordPage, type PurchaseViewProps } from './RecordPage';

/** The names and references a purchase goes by, with its shop as it was called then and is called now. */
function receiptOf(purchase: PurchaseRecord, { ui }: PurchaseViewProps) {
  const { receiptReference, reference, shopName, currentShopName } = purchase;
  const names = [
    ...(receiptReference === null
      ? []
      : [ui.text('record.receipt', { reference: ui.ltr(receiptReference) })]),
    ...(reference === null ? [] : [ui.text('record.reference', { reference: ui.ltr(reference) })]),
  ];
  const renamed = shopName !== null && shopName !== currentShopName;
  const shop = [
    ui.name(shopName ?? currentShopName),
    ...(renamed ? [ui.text('record.renamed', { name: ui.name(currentShopName) })] : []),
  ];
  return { title: names[0] ?? ui.text('record.purchase'), details: [...names.slice(1), ...shop] };
}

/** One purchase: where it stands, when, what was entered, and what it counted for (CUS-05-058). */
export function PurchaseScreen(props: PurchaseViewProps) {
  const { purchase, flow, ui } = props;
  const { state, amount, offer, programs, changes } = purchase;
  const receipt = receiptOf(purchase, props);
  const kind = purchase.kind === 'sale' ? 'purchase' : 'outage_purchase';
  const lead = purchaseLead(purchase, ui);
  return (
    <RecordPage
      {...props}
      title={recordTitle({ kind, fullReturn: null }, ui)}
      actions={
        <>
          {changes.length > 0 && (
            <Button label={ui.text('record.changes')} onPress={flow.history.openChanges} />
          )}
          {programs.length > 0 && (
            <Button variant="secondary" label={ui.text('record.terms')} onPress={flow.history.openTerms} />
          )}
        </>
      }
    >
      {state === 'complete' ? (
        <AppText tone="muted">{lead}</AppText>
      ) : (
        <Banner tone={state === 'waiting' ? 'info' : 'warning'} message={lead} />
      )}
      <Fact
        icon="receipt"
        title={receipt.title}
        details={[...receipt.details, ui.text(`record.state.${state}`)]}
      />
      <Fact icon="clock" title={ui.text('record.times')} details={purchaseTimes(purchase, ui)} />
      {amount && <Fact icon="wallet" title={ui.text('record.amount')} details={[amountText(amount, ui)]} />}
      {offer && (
        <Fact
          icon="gift"
          title={ui.name(offer.title)}
          details={[
            ui.text('record.offer', {
              amount: amountText({ minor: offer.valueMinor, currency: offer.currency }, ui),
            }),
          ]}
        />
      )}
      {programs.map((program) => (
        <Fact
          key={program.programId}
          icon={program.status === 'credited' ? 'check' : 'clock'}
          tone={program.status === 'credited' ? 'success' : undefined}
          title={ui.name(program.name)}
          details={programLines(program, ui)}
        />
      ))}
    </RecordPage>
  );
}

/** All changes of a purchase that has several, oldest first. */
export function ChangesScreen(props: PurchaseViewProps) {
  const { purchase, flow, ui } = props;
  return (
    <RecordPage
      {...props}
      title={ui.text('record.changes.title')}
      actions={<Button label={ui.text('record.toReceipt')} onPress={flow.history.openPurchase} />}
    >
      {purchase.changes.map((change) => (
        <ListRow
          key={change.id}
          icon="receipt"
          title={changeTitle(change, ui)}
          supporting={ui.moment(change.recordedAt, purchase.timeZone)}
          onPress={() => flow.history.openChange(change.id)}
        />
      ))}
    </RecordPage>
  );
}
