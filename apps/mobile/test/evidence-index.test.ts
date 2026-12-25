import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The design evidence indexes (docs/ux/audits/<decision>/evidence/index.csv) name files as Git does:
 * from the repository root, with forward slashes and the exact letter case, so that they resolve on
 * every system (owner decision 64A, MDA-054). A new decision's index is checked without a change here.
 */
const ROOT = join(import.meta.dirname, '../../..');
const AUDITS = 'docs/ux/audits';
/** Columns that hold a path, or nothing. */
const PATH_COLUMNS = ['File', 'Effective reference', 'Board'];

const tracked = new Set(
  execFileSync('git', ['ls-files', '-z', 'docs/ux'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  }).split('\0'),
);

/** RFC 4180: a quoted field may hold commas, line breaks and doubled quotes. */
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [[]];
  const fields = text.replace(/^\uFEFF/, '').matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g);
  for (const [, quoted, plain = '', end] of fields) {
    rows.at(-1)?.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    if (end === '') break;
    if (end !== ',') rows.push([]);
  }
  const [header = [], ...body] = rows.filter((row) => row.length > 1);
  for (const row of body) expect(row, row[0]).toHaveLength(header.length);
  return body.map((row) => Object.fromEntries(header.map((name, at) => [name, row[at] ?? ''])));
}

/** From decision 64 on. The closed decision 63 index is history: two of its file cells carry a note. */
const indexes = readdirSync(join(ROOT, AUDITS))
  .filter((decision) => decision !== 'decision-63')
  .map((decision) => `${AUDITS}/${decision}/evidence/index.csv`)
  .filter((file) => tracked.has(file));
const read = (index: string) => parseCsv(readFileSync(join(ROOT, index), 'utf8'));

describe('evidence indexes', () => {
  it('are found, and quoted fields are read', () => {
    expect(indexes.length).toBeGreaterThanOrEqual(1);
    expect(parseCsv('\uFEFFA,B\n"x, ""y""",\n1,2\n')).toEqual([
      { A: 'x, "y"', B: '' },
      { A: '1', B: '2' },
    ]);
  });

  it.each(indexes)('%s names only files that Git tracks, each picture once', (index) => {
    const rows = read(index);
    expect(rows.length).toBeGreaterThan(0);
    const paths = rows.flatMap((row) => PATH_COLUMNS.map((column) => row[column] ?? ''));
    expect(paths.filter((path) => path !== '' && !tracked.has(path))).toEqual([]);
    for (const column of ['File', 'Capture']) {
      const values = rows.map((row) => row[column] ?? '');
      expect(values.filter((value, at) => value === '' || values.indexOf(value) !== at)).toEqual([]);
    }
  });

  it.each(indexes)('%s lists every screenshot beside it', (index) => {
    const folder = index.replace('index.csv', '');
    const listed = new Set(read(index).map((row) => row.File));
    const pictures = [...tracked].filter(
      (file) => file.startsWith(folder) && file.endsWith('.png') && !file.startsWith(`${folder}comparisons/`),
    );
    expect(pictures.filter((file) => !listed.has(file))).toEqual([]);
  });
});
