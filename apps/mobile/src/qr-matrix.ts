import qrcode from 'qrcode-generator';

/**
 * The purchase QR's module matrix (owner decision 41, D2: qrcode-generator, MIT, pure JavaScript,
 * so it runs in Expo Go with no native module). Error correction M keeps the code small for a short
 * claim URL while tolerating some glare; the payload is the URL exactly, encoded as bytes. The
 * screen draws each row's dark runs as plain views with a four-module quiet zone, never mirrored
 * in Arabic and never covered by a logo.
 */
export interface QrMatrix {
  /** Modules per side, without the quiet zone. */
  size: number;
  /** Per row, the dark runs as [first column, length]. */
  rows: [number, number][][];
}

export const QUIET_ZONE = 4;

export function qrMatrix(text: string): QrMatrix {
  const code = qrcode(0, 'M');
  code.addData(text, 'Byte');
  code.make();
  const size = code.getModuleCount();
  const rows: [number, number][][] = [];
  for (let row = 0; row < size; row += 1) {
    const runs: [number, number][] = [];
    let start = -1;
    for (let column = 0; column <= size; column += 1) {
      const dark = column < size && code.isDark(row, column);
      if (dark && start < 0) start = column;
      if (!dark && start >= 0) {
        runs.push([start, column - start]);
        start = -1;
      }
    }
    rows.push(runs);
  }
  return { size, rows };
}

/** The matrix as text (`#` dark, `.` light), for tests and diagnostics. */
export function qrText(matrix: QrMatrix): string {
  return matrix.rows
    .map((runs) => {
      const cells = Array.from({ length: matrix.size }, () => '.');
      for (const [start, length] of runs)
        for (let index = start; index < start + length; index += 1) cells[index] = '#';
      return cells.join('');
    })
    .join('\n');
}
