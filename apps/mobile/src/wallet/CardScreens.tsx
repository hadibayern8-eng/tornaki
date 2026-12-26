import { Children, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { CardScreen, Screen } from '../customer-flow';
import type { ViewProps } from '../customer-page';
import { PastScreen } from './PastScreen';
import { ProgramScreen } from './ProgramScreen';
import { ShopsScreen } from './ShopsScreen';
import { WalletScreen } from './WalletScreen';

const SCREENS = { past: PastScreen, program: ProgramScreen, shops: ShopsScreen };

/**
 * The wallet and the screens opened over it (owner decision 66), each kept in place under the next, so
 * Back shows it unchanged, with its pages and where it was scrolled to. Only the one in front can
 * be touched or read out. The flow decides which are shown; `children` is a screen over all of them.
 */
export function CardScreens({
  flow,
  state,
  ui,
  cards,
  children,
}: ViewProps & { cards: CardScreen[]; children?: ReactNode }) {
  const over = Children.toArray(children);
  const behind = (screen: Screen) => ({
    flow,
    ui,
    // A command's failure belongs to the screen in front.
    state: { ...state, tab: 'wallet' as const, screen, error: null, uncertain: null },
  });
  const layers = [
    { key: 'wallet', view: <WalletScreen {...behind({ kind: 'tabs' })} /> },
    ...cards.map((screen) => {
      const Card = SCREENS[screen.kind];
      return { key: screen.kind, view: <Card {...behind(screen)} /> };
    }),
    ...(over.length > 0 ? [{ key: 'over', view: over }] : []),
  ];
  return (
    <View style={styles.fill}>
      {layers.map(({ key, view }, index) => {
        const front = index === layers.length - 1;
        return (
          <View
            key={key}
            style={StyleSheet.absoluteFill}
            pointerEvents={front ? 'auto' : 'none'}
            accessibilityElementsHidden={!front}
            importantForAccessibility={front ? 'auto' : 'no-hide-descendants'}
          >
            {view}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
