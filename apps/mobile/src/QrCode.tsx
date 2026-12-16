import { useMemo } from 'react';
import { View } from 'react-native';
import { palette } from '@tornaki/tokens';
import { QUIET_ZONE, qrMatrix } from './qr-matrix';

/**
 * A purchase QR drawn with plain views: Black modules on White (docs/ux/colors.md, issued one-time QR), a four-module quiet zone, a fixed
 * left-to-right layout (never mirrored in Arabic), no overlay. `label` is its accessible name.
 */
export function QrCode({ value, size, label }: { value: string; size: number; label: string }) {
  const matrix = useMemo(() => qrMatrix(value), [value]);
  const cell = Math.max(2, Math.floor(size / (matrix.size + QUIET_ZONE * 2)));
  const side = cell * (matrix.size + QUIET_ZONE * 2);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      testID="purchase-qr"
      style={{
        width: side,
        height: side,
        backgroundColor: palette.White,
        padding: cell * QUIET_ZONE,
        direction: 'ltr',
      }}
    >
      {matrix.rows.map((runs, row) => (
        <View key={row} style={{ height: cell, flexDirection: 'row', direction: 'ltr' }}>
          {runs.map(([start, length], index) => {
            const previousEnd =
              index === 0
                ? 0
                : (runs[index - 1] as [number, number])[0] + (runs[index - 1] as [number, number])[1];
            return (
              <View
                key={start}
                style={{
                  marginLeft: (start - previousEnd) * cell,
                  width: length * cell,
                  height: cell,
                  backgroundColor: palette.Black,
                }}
              />
            );
          })}
        </View>
      ))}
    </View>
  );
}
