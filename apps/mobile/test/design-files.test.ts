import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ICON_PATHS } from '../src/ui/icon-paths';

/** The design files the app carries are the approved ones, unchanged (owner decision 64). */
const MOBILE = join(import.meta.dirname, '..');
const ICONS = join(MOBILE, '../../docs/ux/mobile/final-design/01-Design-System/icons');

describe('design files', () => {
  it('the icons are the 22 approved drawings, path for path', () => {
    const approved = Object.fromEntries(
      readdirSync(ICONS).map((file) => [
        file.replace('.svg', ''),
        / d="([^"]+)"/.exec(readFileSync(join(ICONS, file), 'utf8'))?.[1],
      ]),
    );
    expect(Object.keys(approved)).toHaveLength(22);
    expect(ICON_PATHS).toEqual(approved);
  });

  // The recorded sources and checksums: docs/decisions/0012, Mobile font binaries.
  it.each([
    ['LibreBaskerville-Bold.ttf', '62e23c5e6bf1e68fc0ef4ddeeab894ac21c808027f6cb6730cda2055a159ae03'],
    ['NotoNaskhArabic-Bold.ttf', 'd328b92b6bb762fd61d6438dddb7b00dd0663115afb292a358101808efe117b2'],
    ['OFL-libre-baskerville.txt', '28f6979946897ff9d8771ce4949e6c51fbfee99c29f31a93ffa575171ac37622'],
    ['OFL-noto-naskh-arabic.txt', 'a7a5a25eb188bf1cd96982030d53e23c33485c69b1044a562254226857ee13af'],
  ])('%s is exactly as published', (file, sha256) => {
    const bytes = readFileSync(join(MOBILE, 'assets/fonts', file));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256);
  });
});

describe('shared components', () => {
  it('are never placed by a physical left or right, so Arabic mirrors them', () => {
    const physical = /\b(margin|padding|border)(Left|Right)|\b(left|right):/;
    const found = ['src/ui', 'src/sign-in'].flatMap((dir) =>
      readdirSync(join(MOBILE, dir)).filter((file) =>
        physical.test(readFileSync(join(MOBILE, dir, file), 'utf8')),
      ),
    );
    expect(found).toEqual([]);
  });

  it('take every color from the tokens', () => {
    const literal = /#[0-9a-f]{3,8}\b|\brgba?\(/i;
    const found = ['src/ui', 'src/sign-in'].flatMap((dir) =>
      readdirSync(join(MOBILE, dir)).filter((file) =>
        literal.test(readFileSync(join(MOBILE, dir, file), 'utf8')),
      ),
    );
    expect(found).toEqual([]);
  });
});
