import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  categoryOf,
  classify,
  JOBS,
  MOBILE_PRESENTATION,
  OPTIONAL_JOBS,
  parseNameStatus,
  requiredJobs,
  resultProblems,
  SHARDS,
  trustedBase,
  WEB_PRESENTATION,
} from '../../scripts/ci/ci-policy.mjs';

/** The rules of owner decision 75B: which jobs a change needs, and when a run counts as passed. */
const ROOT = join(import.meta.dirname, '../..');
const changes = (...lines) => lines.map((line) => ({ status: line.slice(0, 1), path: line.slice(2) }));
const category = (...lines) => classify(changes(...lines)).category;

const BANNER = 'M apps/mobile/src/ui/Banner.tsx';
const LANDING = 'M apps/web/components/landing/landing.css';
const STATUS = 'M docs/delivery/status.md';

describe('the category of a change', () => {
  it.each([
    ['documentation', [STATUS, 'M CLAUDE.md', 'A docs/x/new.md', 'D docs/x/old.md']],
    ['documentation', ['A docs/ux/audits/decision-99/evidence/android/a.png', 'M docs/ux/a/index.csv']],
    ['mobile-presentation', [BANNER, 'A apps/mobile/assets/brand/launch-primary.png']],
    ['web-presentation', [LANDING, 'M apps/web/app/[locale]/base.css', 'A apps/web/public/images/a/b.webp']],
  ])('%s: %j', (expected, lines) => {
    expect(category(...lines)).toBe(expected);
  });

  it.each([
    ['shared package', 'M packages/domain/src/rewards/answers.ts'],
    ['shared tokens', 'M packages/tokens/src/index.ts'],
    ['shared words', 'M packages/i18n/src/checkout.ts'],
    ['API', 'M apps/api/src/main.ts'],
    ['worker', 'M apps/worker/src/checkout.ts'],
    ['migration', 'A db/migrations/0020_next.sql'],
    ['seed', 'M db/seeds/0004_synthetic_checkout_staff.sql'],
    ['authentication on the server', 'M apps/api/src/identity/deletion-proof.service.ts'],
    ['session in the app', 'M apps/mobile/src/session.ts'],
    ['session on the website', 'M apps/web/lib/session-client.ts'],
    ['financial logic', 'M packages/billing/src/effective.ts'],
    ['prices on the landing page', 'M apps/web/components/landing/pricing.tsx'],
    ['deletion page', 'M apps/mobile/src/deletion/SubmitRequestPage.tsx'],
    ['network in the app', 'M apps/mobile/src/transport.ts'],
    ['button that guards a press', 'M apps/mobile/src/ui/DeliberateButton.tsx'],
    ['purchase code', 'M apps/mobile/src/QrCode.tsx'],
    ['lockfile', 'M pnpm-lock.yaml'],
    ['dependency', 'M apps/mobile/package.json'],
    ['configuration', 'M docker-compose.yml'],
    ['CI workflow', 'M .github/workflows/ci.yml'],
    ['CI script', 'M scripts/ci/ci-policy.mjs'],
    ['unit test', 'M apps/mobile/test/component/ui.test.tsx'],
    ['browser test', 'M apps/web/e2e/landing.spec.ts'],
    ['Maestro journey', 'M apps/mobile/e2e/smoke.yaml'],
    ['secret-scan exception', 'M .gitleaksignore'],
    ['agent instructions of a package', 'A apps/web/AGENTS.md'],
    ['script among the documents', 'M docs/ux/mobile/revisions/01/assemble.ps1'],
    ['document outside docs', 'M apps/mobile/assets/auth/README.md'],
    ['file that only looks like a document', 'M docs/../apps/api/src/main.ts'],
    ['new file beside presentation files', 'A apps/mobile/src/ui/Ribbon.tsx'],
    ['deleted implementation', 'D apps/api/src/privacy/staff-read.ts'],
    ['deleted presentation', 'D apps/mobile/src/ui/Banner.tsx'],
    ['deleted picture', 'D apps/web/public/images/landing/hero-editorial.webp'],
    ['document turned into a link', 'T docs/README.md'],
    ['unknown file', 'A something-new.toml'],
  ])('full, alone or with documents: %s', (_, line) => {
    expect(category(line)).toBe('full');
    expect(category(STATUS, line, 'M README.md')).toBe('full');
  });

  it.each([
    ['documents and mobile presentation', [STATUS, BANNER]],
    ['documents and web presentation', [LANDING, STATUS]],
    ['both presentations', [BANNER, LANDING]],
    ['no change', []],
  ])('full: %s', (_, lines) => {
    expect(category(...lines)).toBe('full');
  });

  it('needs the jobs of the approved matrix', () => {
    const always = ['classify', 'checks', 'security'];
    expect(requiredJobs('documentation')).toEqual(always);
    expect(requiredJobs('mobile-presentation')).toEqual([...always, 'integration', 'build']);
    expect(requiredJobs('web-presentation')).toEqual([...always, 'browser', 'build']);
    expect(requiredJobs('full')).toEqual(JOBS);
    for (const unknown of ['', undefined, 'docs', 'constructor']) expect(requiredJobs(unknown)).toEqual(JOBS);
  });
});

describe('presentation files', () => {
  /** Modules a drawing may read. A change to one of these files is itself a full regression. */
  const NEUTRAL = [
    'react',
    'react-native',
    'react-native-svg',
    'next',
    '@tornaki/i18n',
    '@tornaki/tokens',
    'apps/mobile/src/text-direction',
    'apps/mobile/src/ui',
    'apps/mobile/src/ui/fonts',
    'apps/mobile/src/ui/locale',
  ];
  const listed = [...MOBILE_PRESENTATION, ...WEB_PRESENTATION];
  const allowed = new Set([...NEUTRAL, ...listed.map((file) => file.replace(/\.tsx?$/, ''))]);

  it.each(listed.filter((file) => !file.endsWith('.css')))('%s only draws', (file) => {
    const text = readFileSync(join(ROOT, file), 'utf8');
    const imports = [...text.matchAll(/(?:\bfrom|\bimport|\brequire\(|\bimport\()\s*['"]([^'"]+)['"]/g)].map(
      ([, name]) => (name.startsWith('.') ? posix.join(posix.dirname(file), name) : name),
    );
    expect(imports.filter((name) => !allowed.has(name) && !/\/assets\/.+\.png$/.test(name))).toEqual([]);
    expect(text).not.toMatch(
      /\bfetch\b|XMLHttpRequest|WebSocket|[sS]torage|\bon[A-Z]\w*=|use(Effect|State|Reducer)\b|\bLinking\b/,
    );
  });

  it.each(listed)('%s exists', (file) => {
    expect(readFileSync(join(ROOT, file)).length).toBeGreaterThan(0);
    expect(categoryOf({ status: 'M', path: file })).not.toBe('full');
  });
});

describe('the list of changes', () => {
  it('is read whole, whatever the names', () => {
    expect(parseNameStatus('M\0docs/a b.md\0D\0apps/x\ny.ts\0')).toEqual(
      changes('M docs/a b.md', 'D apps/x\ny.ts'),
    );
    expect(parseNameStatus('')).toEqual([]);
  });

  it.each(['M\0docs/a.md', 'M\0', 'M\0docs/a.md\0D\0', 'R100\0docs/a.md\0docs/b.md\0', 'M\0\0'])(
    'is refused when incomplete or unexpected: %j',
    (output) => {
      expect(() => parseNameStatus(output)).toThrow();
    },
  );
});

describe('the commit compared with', () => {
  const run = (head_sha, more = {}) => ({
    head_sha,
    conclusion: 'success',
    head_branch: 'main',
    event: 'push',
    path: '.github/workflows/ci.yml',
    head_repository: { full_name: 'owner/shop' },
    ...more,
  });
  const base = (runs, ancestors = ['a', 'b', 'head']) =>
    trustedBase(runs, {
      repository: 'owner/shop',
      head: 'head',
      isAncestor: (sha) => ancestors.includes(sha),
    });

  it('is the newest successful ancestor', () => {
    expect(base([run('b'), run('a')])).toBe('b');
    expect(base([run('a', { event: 'workflow_dispatch' })])).toBe('a');
  });

  it.each([
    ['failed', { conclusion: 'failure' }],
    ['cancelled', { conclusion: 'cancelled' }],
    ['still running', { conclusion: null }],
    ['of a pull request', { event: 'pull_request' }],
    ['of another branch', { head_branch: 'topic' }],
    ['of a fork', { head_repository: { full_name: 'other/shop' } }],
    ['of a deleted fork', { head_repository: null }],
    ['of another workflow', { path: '.github/workflows/ios-simulator.yml' }],
  ])('is never a run that is %s', (_, more) => {
    expect(base([run('b', more), run('a')])).toBe('a');
    expect(base([run('b', more)])).toBeUndefined();
  });

  it('is never the commit itself, nor one a force push removed', () => {
    expect(base([run('head'), run('gone'), run('a')])).toBe('a');
    expect(base([run('gone')])).toBeUndefined();
    expect(base([])).toBeUndefined();
  });
});

describe('CI result', () => {
  const FILES = [
    'apps/api/test/a.int.test.ts',
    'apps/api/test/b.int.test.ts',
    'packages/db/test/c.int.test.ts',
  ];
  const shard = (files, tests = 5) => JSON.stringify({ files, tests, notRun: 0 });
  const SHARD_OUTPUTS = { shard_1: shard(FILES.slice(0, 1)), shard_2: shard(FILES.slice(1)) };

  /** What GitHub reports when everything the category needs succeeded and the rest was skipped. */
  function passed(name, results = {}, outputs = SHARD_OUTPUTS) {
    const needs = Object.fromEntries(
      JOBS.map((job) => [
        job,
        { result: results[job] ?? (requiredJobs(name).includes(job) ? 'success' : 'skipped'), outputs: {} },
      ]),
    );
    needs.classify.outputs = { category: name };
    if (needs.integration.result === 'success') needs.integration.outputs = outputs;
    return needs;
  }
  const problems = (needs, event = 'push') => resultProblems({ needs, event, integrationFiles: FILES });
  const CATEGORIES = ['documentation', 'mobile-presentation', 'web-presentation', 'full'];

  it.each(CATEGORIES)('passes when every job of %s succeeded', (name) => {
    expect(problems(passed(name))).toEqual([]);
  });

  const cases = CATEGORIES.flatMap((name) => requiredJobs(name).map((job) => [name, job]));
  it.each(cases)('%s: fails when %s did not succeed', (name, job) => {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      expect(problems(passed(name, { [job]: result }))).toEqual([`${job}: ${result}, but it is required`]);
    }
    const absent = passed(name);
    absent[job] = undefined;
    expect(problems(absent)).toContain(`${job}: absent, but it is required`);
  });

  it('accepts a skipped optional job, never a failed or cancelled one', () => {
    for (const job of OPTIONAL_JOBS) {
      expect(problems(passed('documentation', { [job]: 'success' }))).toEqual([]);
      expect(problems(passed('documentation', { [job]: 'failure' }))).toEqual([`${job}: failure`]);
      expect(problems(passed('documentation', { [job]: 'cancelled' }))).toEqual([`${job}: cancelled`]);
    }
  });

  it('fails without a known category, even when every job succeeded', () => {
    for (const unknown of [undefined, '', 'docs', 'toString']) {
      const needs = passed('full');
      needs.classify.outputs = { category: unknown };
      expect(problems(needs)).toHaveLength(1);
    }
  });

  it('lets no manual run be reduced', () => {
    expect(problems(passed('full'), 'workflow_dispatch')).toEqual([]);
    expect(problems(passed('documentation'), 'workflow_dispatch')).toHaveLength(1);
  });

  it.each([
    ['a shard without a report', { shard_1: SHARD_OUTPUTS.shard_1 }, /shard 2 left no report/],
    ['an empty report', { ...SHARD_OUTPUTS, shard_2: '' }, /shard 2 left no report/],
    ['a shard that ran nothing', { ...SHARD_OUTPUTS, shard_1: shard([], 0) }, /shard 1 left no report/],
    [
      'a shard whose tests were all skipped',
      { ...SHARD_OUTPUTS, shard_1: shard(FILES.slice(0, 1), 0) },
      /1 left/,
    ],
    ['a file in both', { ...SHARD_OUTPUTS, shard_1: shard(FILES.slice(0, 2)) }, /in both.*b\.int/],
    ['a file in neither', { ...SHARD_OUTPUTS, shard_2: shard([FILES[1]]) }, /in no.*c\.int/],
    ['a file Git does not have', { ...SHARD_OUTPUTS, shard_1: shard([FILES[0], 'x']) }, /not in Git: x/],
  ])('fails for %s', (_, outputs, message) => {
    expect(problems(passed('full', {}, outputs))).toEqual([expect.stringMatching(message)]);
  });
});

describe('the workflow file', () => {
  const text = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').replaceAll('\r\n', '\n');
  const blocks = text.slice(text.indexOf('\njobs:\n') + 7).split(/^ {2}(?=[a-z-]+:$)/m);
  const jobs = Object.fromEntries(
    blocks
      .filter((block) => /^[a-z-]+:\n/.test(block))
      .map((block) => [block.slice(0, block.indexOf(':')), block]),
  );

  it('has the jobs of the policy, and a last one that waits for all of them', () => {
    expect(Object.keys(jobs).sort()).toEqual([...JOBS, 'result'].sort());
    expect(jobs.result).toContain(`needs: [${JOBS.join(', ')}]`);
    expect(jobs.result).toContain('name: CI result\n');
    expect(jobs.result).toContain('if: ${{ always() }}');
  });

  it.each(OPTIONAL_JOBS)('%s runs unless it is explicitly not needed', (job) => {
    expect(jobs[job]).toContain(`if: \${{ !cancelled() && needs.classify.outputs.${job} != 'false' }}`);
    expect(jobs.classify).toContain(`${job}: \${{ steps.classify.outputs.${job} }}`);
  });

  it('runs the other checks without a condition', () => {
    for (const job of ['classify', 'checks', 'security']) expect(jobs[job]).not.toMatch(/^ {4}(if|needs):/m);
  });

  it('runs as many shards as the policy expects', () => {
    const shards = Array.from({ length: SHARDS }, (_, at) => at + 1);
    expect(jobs.integration).toContain(`shard: [${shards.join(', ')}]`);
    expect(jobs.integration).toContain(`--shard=\${{ matrix.shard }}/${SHARDS}`);
    for (const shard of shards) expect(jobs.integration).toContain(`shard_${shard}: `);
  });

  it('hides nothing and takes no privilege', () => {
    expect(text).not.toMatch(/^\s+(paths|paths-ignore|branches-ignore):/m);
    expect(text).not.toMatch(/continue-on-error|pull_request_target|secrets\.|: write/);
  });
});
