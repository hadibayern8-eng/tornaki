import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  cssVariables,
  mobileRadii,
  mobileRoles,
  mobileSizes,
  mobileSpacing,
  mobileType,
  palette,
  roles,
  spacing,
  typography,
} from '../src/index.js';

/** Read "| Token | `#HEX` |" rows, including "A / B | `#1` / `#2`" pairs, from colors.md section 1. */
async function documentedPalette(): Promise<Record<string, string>> {
  const doc = await readFile(new URL('../../../docs/ux/colors.md', import.meta.url), 'utf8');
  const section = doc.split('## 1. Shared tokens')[1]?.split('## 2.')[0] ?? '';
  const result: Record<string, string> = {};
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim());
    const names = cells[1]?.split('/').map((name) => name.trim()) ?? [];
    const hexes = [...(cells[2] ?? '').matchAll(/`(#[0-9A-F]{6})`/g)].map((match) => match[1]);
    if (hexes.length && names.length === hexes.length) {
      names.forEach((name, index) => (result[name] = hexes[index] ?? ''));
    }
  }
  return result;
}

describe('color tokens', () => {
  it('match docs/ux/colors.md exactly', async () => {
    expect(palette).toEqual(await documentedPalette());
  });

  it('map every semantic role to a palette value', () => {
    const values = new Set<string>(Object.values(palette));
    for (const hex of Object.values(roles)) expect(values.has(hex)).toBe(true);
  });

  it('emit CSS custom properties', () => {
    expect(cssVariables()).toContain('--color-action-primary-background: #492341;');
  });

  it('keep the self-hosted public fonts separate from the dashboard and app stacks', () => {
    const css = cssVariables();
    expect(css).toContain("--font-public-display: 'Libre Baskerville', 'Noto Naskh Arabic'");
    expect(css).toContain("--font-public-text: Inter, 'Noto Sans Arabic'");
    expect(css).toContain("--font-public-mono: 'IBM Plex Mono', 'Noto Sans Arabic'");
    // The shared stacks used by the dashboard and mobile app do not name the public web fonts.
    expect(css).not.toMatch(/--font-(display|text|mono): [^;]*(Libre Baskerville|Inter|IBM Plex)/);
  });
});

/** Relative luminance contrast (WCAG 2). */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r = 0, g = 0, bl = 0] = [1, 3, 5].map((at) => {
      const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe('mobile tokens (owner decision 64)', () => {
  it('restate the approved spacing and radii as numbers', () => {
    expect(mobileSpacing).toEqual(
      Object.fromEntries(Object.entries(spacing).map(([step, rem]) => [step, parseFloat(rem) * 16])),
    );
    for (const name of ['small', 'medium', 'large'] as const)
      expect(`${mobileRadii[name]}px`).toBe(typography[`radius.${name}`]);
  });

  it('use only approved palette colors, and never redefine a shared role', () => {
    const values = new Set<string>(Object.values(palette));
    for (const [name, hex] of Object.entries(mobileRoles)) {
      expect(values.has(hex)).toBe(true);
      expect(name in roles).toBe(false);
    }
  });

  it('match the measurements approved as starting values', async () => {
    const read = async (file: string) =>
      JSON.parse(
        await readFile(
          new URL(`../../../docs/ux/mobile/final-design/01-Design-System/tokens/${file}`, import.meta.url),
          'utf8',
        ),
      );
    const proposed = (await read('proposed.json')) as {
      buttonMin: number;
      fieldMin: number;
      maxContent: number;
    };
    expect(mobileSizes.button).toBe(proposed.buttonMin);
    expect(mobileSizes.maxContent).toBe(proposed.maxContent);
    // The frames draw 82, two above the proposed minimum.
    expect(mobileSizes.field).toBeGreaterThanOrEqual(proposed.fieldMin);
    type Proposed = { size: number; arSize: number; enLine: number; arLine: number; weight: number };
    const type = (await read('typography.json')) as Record<string, Proposed>;
    for (const [name, wanted] of Object.entries(type)) {
      // Component C15 draws a field's value at 19 bold; typography.json says 18 regular.
      if (name === 'input') continue;
      const role = mobileType[name as keyof typeof mobileType];
      expect({ name, ...role.size, enLine: role.line.en, arLine: role.line.ar, weight: role.weight }).toEqual(
        {
          name,
          en: wanted.size,
          ar: wanted.arSize,
          enLine: wanted.enLine,
          arLine: wanted.arLine,
          weight: wanted.weight,
        },
      );
    }
  });

  it('give Arabic at least as much line height as English, and room above the text size', () => {
    for (const { size, line } of Object.values(mobileType)) {
      expect(line.ar).toBeGreaterThanOrEqual(line.en);
      expect(line.en).toBeGreaterThan(size.en);
    }
  });

  it('keep every button readable, disabled included', () => {
    const pairs = [
      [roles['action.primary.text'], roles['action.primary.background']],
      [roles['action.primary.text'], roles['action.primary.pressed']],
      [roles['action.secondary.border'], roles['surface.card']],
      [roles['action.secondary.border'], roles['action.secondary.hover']],
      [mobileRoles['action.danger.text'], mobileRoles['action.danger.background']],
      [mobileRoles['action.danger.text'], mobileRoles['action.danger.pressed']],
      [roles['control.disabled.text'], roles['control.disabled']],
    ] as const;
    for (const [text, background] of pairs) expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
  });

  it('do not reach the website: no mobile role becomes a CSS variable', () => {
    const css = cssVariables();
    for (const name of Object.keys(mobileRoles)) expect(css).not.toContain(name.replaceAll('.', '-'));
  });
});
