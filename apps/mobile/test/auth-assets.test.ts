import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

/**
 * The artwork of the sign-in page (owner decision 71). Three of the supplied files were blank, which no build
 * and no component test notices: each density is therefore opened here. How they look was checked by eye.
 */
const FOLDER = new URL('../assets/auth/', import.meta.url);

async function png(name: string) {
  const file = await readFile(new URL(`${name}.png`, FOLDER));
  const data: Buffer[] = [];
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at);
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(file.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  return {
    width: file.readUInt32BE(16),
    height: file.readUInt32BE(20),
    values: new Set(inflateSync(Buffer.concat(data))).size,
  };
}

describe('the sign-in artwork', () => {
  it.each([
    ['google', 23, 24],
    ['apple', 20, 24],
    ['facebook', 24, 24],
    ['lb', 40, 30],
    ['ae', 40, 30],
  ])('%s has a picture in it at each density, in one shape', async (name, width, height) => {
    for (const [scale, suffix] of [
      [1, ''],
      [2, '@2x'],
      [3, '@3x'],
    ] as const) {
      const image = await png(`${name}${suffix}`);
      expect(image.height).toBe(height * scale);
      expect(Math.abs(image.width - width * scale)).toBeLessThan(scale);
      // An image that is blank everywhere holds one or two different values.
      expect(image.values).toBeGreaterThan(5);
    }
  });
});
