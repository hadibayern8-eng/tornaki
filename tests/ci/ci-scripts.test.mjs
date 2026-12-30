import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { anchorsOf, brokenLinks, linksOf } from '../../scripts/ci/check-doc-links.mjs';
import { JOBS } from '../../scripts/ci/ci-policy.mjs';

/** The scripts as the workflow starts them: a real Git repository, and GitHub's API played by the test. */
const SCRIPTS = join(import.meta.dirname, '../../scripts/ci');
const run = promisify(execFile);

let folder;
let api;
let answer;
const commits = {};

const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
    cwd: join(folder, 'repo'),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();

function write(path, text) {
  const file = join(folder, 'repo', path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function commit(name) {
  git('add', '--all');
  git('-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', 'commit', '--quiet', '-m', name);
  commits[name] = git('rev-parse', 'HEAD');
}

const succeeded = (...names) => ({
  workflow_runs: names.map((name) => ({
    head_sha: commits[name],
    conclusion: 'success',
    head_branch: 'main',
    event: 'push',
    path: '.github/workflows/ci.yml',
    head_repository: { full_name: 'owner/shop' },
  })),
});

/** Checks a commit out and classifies it; `runs` is what the API answers. */
async function classified(name, runs, { event = 'push', cwd = join(folder, 'repo') } = {}) {
  answer = runs;
  if (cwd === join(folder, 'repo')) git('checkout', '--quiet', commits[name]);
  const output = join(folder, 'output');
  writeFileSync(output, '');
  await run(process.execPath, [join(SCRIPTS, 'classify-changes.mjs')], {
    cwd,
    env: {
      ...process.env,
      GITHUB_API_URL: `http://127.0.0.1:${api.address().port}`,
      GITHUB_EVENT_NAME: event,
      GITHUB_OUTPUT: output,
      GITHUB_REPOSITORY: 'owner/shop',
      GITHUB_STEP_SUMMARY: '',
      GITHUB_TOKEN: 'synthetic',
    },
  });
  return Object.fromEntries(
    readFileSync(output, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split('=')),
  );
}

const jobs = (value) => ({ integration: value, browser: value, build: value, 'local-stack': value });
const FULL = { category: 'full', ...jobs('true') };
const DOCUMENTATION = { category: 'documentation', ...jobs('false') };

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'tornaki-ci-'));
  mkdirSync(join(folder, 'repo'));
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'core.autocrlf', 'false');
  write('docs/a.md', 'one\n'.repeat(20));
  write('docs/evidence/a.png', 'picture');
  write('apps/api/src/a.ts', 'export const a = 1;\n'.repeat(20));
  commit('green');
  write('docs/a.md', 'two\n');
  commit('document');
  write('docs/b.md', 'three\n');
  commit('second document');
  write('apps/api/src/a.ts', 'export const a = 2;\n');
  commit('implementation');
  write('docs/a.md', 'four\n');
  commit('document after it');
  git('checkout', '--quiet', commits.green);
  renameSync(join(folder, 'repo/apps/api/src/a.ts'), join(folder, 'repo/docs/a-source.md'));
  commit('implementation renamed to a document');
  git('checkout', '--quiet', commits.green);
  renameSync(join(folder, 'repo/docs/a.md'), join(folder, 'repo/docs/renamed.md'));
  commit('document renamed');

  api = createServer((_, response) => {
    response.statusCode = answer ? 200 : 500;
    response.end(JSON.stringify(answer ?? {}));
  });
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
}, 60_000);

afterAll(async () => {
  await new Promise((resolve) => api.close(resolve));
  rmSync(folder, { recursive: true, force: true });
});

describe('classify-changes', { timeout: 60_000 }, () => {
  it('reduces documents alone, over several commits and renames', async () => {
    expect(await classified('document', succeeded('green'))).toEqual(DOCUMENTATION);
    expect(await classified('second document', succeeded('green'))).toEqual(DOCUMENTATION);
    expect(await classified('document renamed', succeeded('green'))).toEqual(DOCUMENTATION);
    expect(await classified('document', succeeded('green'), { event: 'pull_request' })).toEqual(
      DOCUMENTATION,
    );
  });

  it('keeps the full regression while an implementation has not succeeded', async () => {
    expect(await classified('implementation', succeeded('second document'))).toEqual(FULL);
    // The implementation failed or was cancelled: its run is not among the successful ones.
    expect(await classified('document after it', succeeded('second document', 'green'))).toEqual(FULL);
    expect(await classified('document after it', succeeded('implementation'))).toEqual(DOCUMENTATION);
  });

  it('counts the old path of a renamed file', async () => {
    expect(await classified('implementation renamed to a document', succeeded('green'))).toEqual(FULL);
  });

  it('chooses the full regression when started by hand', async () => {
    expect(await classified('document', succeeded('green'), { event: 'workflow_dispatch' })).toEqual(FULL);
  });

  it('chooses the full regression whenever the comparison is not certain', async () => {
    expect(await classified('document', { workflow_runs: [] })).toEqual(FULL);
    expect(await classified('document', undefined)).toEqual(FULL);
    expect(await classified('document', {})).toEqual(FULL);
    expect(await classified('document', succeeded('green'), { event: 'schedule' })).toEqual(FULL);
    // Successful, but no ancestor of this commit: a force push replaced it.
    expect(await classified('document renamed', succeeded('document'))).toEqual(FULL);
    // The commit is not in this history at all.
    commits.gone = '0123456789012345678901234567890123456789';
    expect(await classified('document', succeeded('gone'))).toEqual(FULL);
  });

  it('chooses the full regression in a shallow checkout', async () => {
    git('checkout', '--quiet', commits.document);
    const shallow = join(folder, 'shallow');
    const source = `file://${join(folder, 'repo')
      .replaceAll('\\', '/')
      .replace(/^(?!\/)/, '/')}`;
    execFileSync('git', ['clone', '--quiet', '--depth=1', source, shallow], { stdio: 'ignore' });
    expect(await classified('document', succeeded('green'), { cwd: shallow })).toEqual(FULL);
  });
});

describe('check-ci-result', { timeout: 60_000 }, () => {
  const check = (needs) =>
    run(process.execPath, [join(SCRIPTS, 'check-ci-result.mjs')], {
      cwd: join(folder, 'repo'),
      env: { ...process.env, GITHUB_EVENT_NAME: 'push', NEEDS: needs },
    });
  const needs = (results) =>
    JSON.stringify(
      Object.fromEntries(
        JOBS.map((job) => [
          job,
          {
            result: results[job] ?? 'skipped',
            outputs: job === 'classify' ? { category: 'documentation' } : {},
          },
        ]),
      ),
    );
  const ALWAYS = { classify: 'success', checks: 'success', security: 'success' };

  it('ends well only for a passed run', async () => {
    expect((await check(needs(ALWAYS))).stdout).toContain('CI result: passed');
    await expect(check(needs({ ...ALWAYS, security: 'failure' }))).rejects.toMatchObject({ code: 1 });
    await expect(check('{}')).rejects.toMatchObject({ code: 1 });
    await expect(check('')).rejects.toMatchObject({ code: 1 });
  });
});

describe('documentation links', () => {
  const broken = (files) => brokenLinks(Object.keys(files), (file) => files[file]);

  it('finds a missing file, a wrong letter case and a missing heading', () => {
    const files = {
      'README.md':
        '[a](docs/a.md) [b](docs/A.md) [c](docs/gone.md#x "t") [d](docs/a.md#two--one) [e](docs/a.md#no)',
      'docs/a.md': '# One\n## Two · One\n[up](../README.md) [here](#one) [folder](../docs/) ![p](p.png)',
    };
    expect(broken(files)).toEqual([
      'README.md: docs/A.md (no such file)',
      'README.md: docs/gone.md#x (no such file)',
      'README.md: docs/a.md#no (no such heading)',
      'docs/a.md: p.png (no such file)',
    ]);
  });

  it('reads headings and links as GitHub does, and nothing inside code', () => {
    expect([...anchorsOf('# A `b` c\n# A b c\n```\n# no\n```\n### [T](x.md), "é"\n<a id="z"></a>')]).toEqual([
      'a-b-c',
      'a-b-c-1',
      't-é',
      'z',
    ]);
    expect(
      linksOf('[a](b.md) `[c](d.md)` [e](<f g.md>) [h](i(j).md)\n```\n[k](l.md)\n```\n[m]: n.md'),
    ).toEqual(['b.md', 'f g.md', 'i(j).md', 'n.md']);
  });
});
