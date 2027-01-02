import { StyleSheet, View } from 'react-native';
import type { ProgramCardView, ProgramDetail } from '../customer-flow';
import type { Ui } from '../customer-ui';
import { AppText, Banner } from '../ui';
import { space } from '../ui/theme';
import { ProgramCard } from '../wallet/ProgramCard';
import { creditText, noticesOf } from '../wallet/program-text';
import type { Earning } from './home-reader';

/** Whether a purchase can count now, by what the server said last of this very card. */
function canEarn({ earningOpen, startsAt, serverTime }: ProgramDetail): boolean {
  return earningOpen && Date.parse(startsAt) <= Date.parse(serverTime);
}

/**
 * The card nearest to its reward (owner decision 87, C8-D02). It is called the next one only when every card is known
 * and this one can earn; how much is left is said under the same condition. Without an answer about earning, the
 * recorded progress stays and nothing is promised.
 */
export function NextCard({
  card,
  complete,
  earning,
  ui,
  onOpen,
}: {
  card: ProgramCardView;
  complete: boolean;
  earning: Earning | null;
  ui: Ui;
  onOpen: (programId: string) => void;
}) {
  const own = earning?.programId === card.id ? earning : null;
  const detail = own?.status === 'known' ? own.detail : null;
  const open = detail !== null && canEarn(detail);
  const lead =
    open && card.earning
      ? ui.text('home.left', {
          credit: creditText(ui, card.earning.mechanic, card.threshold - card.balance),
          reward: ui.name(card.reward),
        })
      : undefined;
  return (
    <View style={styles.group}>
      <AppText tone="muted" accessibilityRole="header">
        {ui.text(open && complete ? 'home.next' : 'home.progress')}
      </AppText>
      <ProgramCard program={card} ui={ui} lead={lead} onPress={() => onOpen(card.id)} />
      {detail &&
        noticesOf(
          { ...detail, program: { ...detail.program, ...card, earning: detail.program.earning } },
          ui,
        ).map(({ title, tone, message }) => (
          <View key={title} style={styles.notice}>
            <AppText variant="row" accessibilityRole="header">
              {title}
            </AppText>
            {/* Red is for what failed: a pause of the program is news. */}
            <Banner tone={tone === 'error' ? 'info' : tone} message={message} alert={false} />
          </View>
        ))}
      {own?.status === 'unknown' && (
        <AppText variant="supporting" tone="muted">
          {ui.text('home.earning.unknown')}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ group: { gap: space[3] }, notice: { gap: space[2] } });
