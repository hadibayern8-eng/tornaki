import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useLocale } from '../ui';
import { ICON_PATHS } from '../ui/icon-paths';
import { color, space } from '../ui/theme';

/** Astra draws ten stamps in one row; a longer card has a bar, whatever its length. */
const MOST_STAMPS = 10;
const STAMP = { diameter: 24, pitch: 31, star: 12, dash: '3 2' };
const BAR = 8;

/**
 * How far a card is: one stamp per step on a short stamp card, a bar on every other. It fills from the
 * start of the line, which is the right in Arabic. The words beside it say the same.
 */
export function Progress({
  balance,
  threshold,
  stamps,
}: {
  balance: number;
  threshold: number;
  stamps: boolean;
}) {
  if (stamps && threshold <= MOST_STAMPS) return <Stamps balance={balance} threshold={threshold} />;
  const filled = Math.min(1, Math.max(0, balance / threshold));
  return (
    <View style={styles.track} testID="progress-bar">
      <View style={[styles.fill, { width: `${filled * 100}%` }]} />
    </View>
  );
}

function Stamps({ balance, threshold }: { balance: number; threshold: number }) {
  const rtl = useLocale() === 'ar';
  const { diameter, pitch, star, dash } = STAMP;
  const width = (threshold - 1) * pitch + diameter;
  const middle = diameter / 2;
  return (
    <View style={styles.stamps} testID="progress-stamps">
      {/* One drawing for the row: it shrinks as a whole where the screen is narrow. */}
      <Svg
        viewBox={`0 0 ${width} ${diameter}`}
        style={{ width, flexShrink: 1, aspectRatio: width / diameter }}
      >
        {Array.from({ length: threshold }, (_, step) => {
          const x = middle + (rtl ? threshold - 1 - step : step) * pitch;
          if (step >= balance)
            return (
              <Circle
                key={step}
                testID="stamp-empty"
                cx={x}
                cy={middle}
                r={middle - 0.5}
                fill={color['surface.card']}
                stroke={color['border.control']}
                strokeDasharray={dash}
              />
            );
          return [
            <Circle
              key={`${step}`}
              testID="stamp-filled"
              cx={x}
              cy={middle}
              r={middle}
              fill={color['action.primary.background']}
            />,
            <Path
              key={`${step}-star`}
              d={ICON_PATHS.star}
              transform={`translate(${x - star / 2} ${middle - star / 2}) scale(${star / 24})`}
              fill={color['action.primary.text']}
            />,
          ];
        })}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  stamps: { flexDirection: 'row', paddingHorizontal: space[2], paddingVertical: space[1] },
  track: {
    height: BAR,
    borderRadius: BAR / 2,
    backgroundColor: color['control.disabled'],
    overflow: 'hidden',
  },
  fill: { height: BAR, borderRadius: BAR / 2, backgroundColor: color['action.primary.background'] },
});
