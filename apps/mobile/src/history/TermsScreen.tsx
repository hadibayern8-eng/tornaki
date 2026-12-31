import type { OriginalTerms } from '@tornaki/domain/history';
import { StyleSheet, View } from 'react-native';
import type { Ui } from '../customer-page';
import { AppText, Button } from '../ui';
import { space } from '../ui/theme';
import { digits, publishedTerms } from '../wallet/program-text';
import { shopsLine } from '../wallet/ProgramScreen';
import { RecordPage, type PurchaseViewProps } from './RecordPage';

/** The published terms in the version the purchase counted under, and the shops that took part. */
function linesOf(terms: OriginalTerms, ui: Ui): string[] {
  const shops = terms.shops.map((name) => ({ id: name, name }));
  const named = shopsLine({ shops, shopCount: terms.shopCount }, ui, shops.length);
  return [
    ...publishedTerms(terms, ui),
    ...(shops.length > 0 ? [ui.text('record.terms.shops', { shops: named })] : []),
  ];
}

/** The terms of the time, apart from today's (CUS-05-091). */
export function TermsScreen(props: PurchaseViewProps) {
  const { purchase, flow, ui } = props;
  return (
    <RecordPage
      {...props}
      title={ui.text('record.terms')}
      actions={<Button label={ui.text('record.toReceipt')} onPress={flow.history.openPurchase} />}
    >
      <AppText tone="muted">{ui.text('record.terms.body')}</AppText>
      {purchase.programs.map(({ programId, name, version, terms }) => (
        <View key={programId} style={styles.group}>
          <AppText variant="row" tone="brand" accessibilityRole="header">
            {ui.name(name)}
          </AppText>
          <AppText variant="supporting" tone="muted">
            {ui.text('record.version', { version: digits(ui, version) })}
          </AppText>
          {(terms ? linesOf(terms, ui) : [ui.text('record.terms.missing')]).map((line) => (
            <AppText key={line} tone="muted">
              {line}
            </AppText>
          ))}
        </View>
      ))}
    </RecordPage>
  );
}

const styles = StyleSheet.create({ group: { gap: space[2] } });
