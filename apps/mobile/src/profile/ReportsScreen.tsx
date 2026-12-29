import { Pressable, StyleSheet } from 'react-native';
import type { ComplaintView } from '../customer-flow';
import { ListFooter, Page, type Ui, type ViewProps } from '../customer-page';
import { AppText } from '../ui';
import { color, radius, size, space } from '../ui/theme';

export function complaintStatus(complaint: ComplaintView, ui: Ui): string {
  if (complaint.outcome === 'collected') return ui.text('complaint.outcome.collected');
  if (complaint.outcome === 'rejected_final') return ui.text('complaint.outcome.rejected_final');
  return ui.text(`complaint.status.${complaint.status}`);
}

/** The customer's reports, newest first, each opening its page. Its design belongs to Stage C7. */
export function ReportsScreen({ flow, state, ui }: ViewProps) {
  const { complaints } = state;
  return (
    <Page
      flow={flow}
      state={state}
      ui={ui}
      title={ui.text('complaint.list')}
      rows={{
        data: complaints.items,
        keyOf: (complaint) => complaint.id,
        render: (complaint) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => void flow.openComplaint(complaint.id)}
            style={({ pressed }) => [styles.report, pressed && styles.pressed]}
          >
            <AppText variant="row" tone="brand">
              {ui.text('complaint.reference', { reference: ui.ltr(complaint.reference) })}
            </AppText>
            <AppText variant="supporting" tone="muted">
              {complaintStatus(complaint, ui)}
            </AppText>
          </Pressable>
        ),
        footer: (
          <ListFooter
            ui={ui}
            list={complaints}
            onMore={() => void flow.moreComplaints()}
            onRetry={() => void flow.retryList('complaints')}
          />
        ),
      }}
    >
      {complaints.loaded && complaints.items.length === 0 && <AppText>{ui.text('complaint.none')}</AppText>}
    </Page>
  );
}

const styles = StyleSheet.create({
  report: {
    gap: space[1],
    minHeight: size.row,
    justifyContent: 'center',
    paddingVertical: space[2],
    paddingHorizontal: space[4],
    borderRadius: radius.medium,
    borderWidth: size.border,
    borderColor: color['border.decorative'],
    backgroundColor: color['surface.card'],
  },
  pressed: { backgroundColor: color['action.secondary.hover'] },
});
