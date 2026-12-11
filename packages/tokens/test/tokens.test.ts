import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { cssVariables, palette, roles } from '../src/index.js';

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
