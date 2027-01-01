import { Children, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { CardScreen, Screen, Tab } from '../customer-flow';
import type { ViewProps } from '../customer-page';
import { NoticesScreen } from '../notices/NoticesScreen';
import { ReportsScreen } from '../reports/ReportsScreen';
import { PastScreen } from './PastScreen';
import { ProgramScreen } from './ProgramScreen';
import { ShopsScreen } from './ShopsScreen';
import { WalletScreen } from './WalletScreen';

const SCREENS = { past: PastScreen, program: ProgramScreen, shops: ShopsScreen };
/** The screens that stay in place under what is opened from them. */
const BASES = { wallet: WalletScreen, notices: NoticesScreen, reports: ReportsScreen };
type BaseTab = keyof typeof BASES;
export const isBase = (tab: Tab): tab is BaseTab => tab in BASES;

/** A screen of the pile, known by its key while others come and go over it. */
export interface Layer {
  key: string;
  view: ReactNode;
}

/**
 * The wallet and the screens opened over it (owner decision 66), or the notices (owner decision 68) or the
 * reports (owner decision 85) with what one of them opened, each kept in place under the next, so
 * Back shows it unchanged, with its pages and where it was scrolled to. Only the one in front can
 * be touched or read out. The flow decides which are shown; `children` is a screen over all of them.
 * The history lies over the place it was opened from (`history`, owner decision 82), and under the cards opened
 * out of it (`above`).
 */
export function CardScreens({
  flow,
  state,
  ui,
  base = 'wallet',
  cards,
  history = [],
  above = [],
  children,
}: ViewProps & {
  /** Null: nothing is kept under the history. */
  base?: BaseTab | null;
  cards: CardScreen[];
  history?: Layer[];
  above?: CardScreen[];
  children?: ReactNode;
}) {
  const over = Children.toArray(children);
  const tab: Tab = base ?? 'history';
  const behind = (screen: Screen) => ({
    flow,
    ui,
    // A command's failure belongs to the screen in front.
    state: { ...state, tab, screen, error: null, uncertain: null },
  });
  const Base = BASES[base ?? 'wallet'];
  const cardLayer = (screen: CardScreen, prefix = '') => {
    const Card = SCREENS[screen.kind];
    return { key: `${prefix}${screen.kind}`, view: <Card {...behind(screen)} /> };
  };
  const layers: Layer[] = [
    ...(base ? [{ key: base, view: <Base {...behind({ kind: 'tabs' })} /> }] : []),
    ...cards.map((screen) => cardLayer(screen)),
    ...history,
    ...above.map((screen) => cardLayer(screen, 'above-')),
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
