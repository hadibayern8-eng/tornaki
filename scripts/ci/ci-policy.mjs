// Which CI jobs a change needs, and when a run counts as passed (owner decision 75B). The rules in words:
// docs/testing/test-strategy.md, "Continuous integration". Pure functions; tests in tests/ci.

/** Every job of .github/workflows/ci.yml that the final job waits for. */
export const JOBS = ['classify', 'checks', 'security', 'integration', 'browser', 'build', 'local-stack'];

/** Jobs that run whatever changed. */
const ALWAYS = ['classify', 'checks', 'security'];

/** The further jobs of each category. `full` is the answer to every doubt. */
const FURTHER = {
  documentation: [],
  'mobile-presentation': ['integration', 'build'],
  'web-presentation': ['browser', 'build'],
  full: ['integration', 'browser', 'build', 'local-stack'],
};

/** Jobs a category may leave out; the workflow gets one true or false for each. */
export const OPTIONAL_JOBS = FURTHER.full;

export const SHARDS = 2;

export const isCategory = (name) => Object.hasOwn(FURTHER, name);
export const requiredJobs = (category) => [...ALWAYS, ...FURTHER[isCategory(category) ? category : 'full']];

/**
 * Source files that only draw: no request, storage, identity, navigation, press or business rule. A file
 * not named here needs the full regression. tests/ci/ci-policy.test.mjs checks what each of them imports.
 */
export const MOBILE_PRESENTATION = [
  'apps/mobile/src/sign-in/LaunchStep.tsx',
  'apps/mobile/src/ui/AppText.tsx',
  'apps/mobile/src/ui/Banner.tsx',
  'apps/mobile/src/ui/Card.tsx',
  'apps/mobile/src/ui/Icon.tsx',
  'apps/mobile/src/ui/icon-paths.ts',
  'apps/mobile/src/ui/theme.ts',
  'apps/mobile/src/wallet/Progress.tsx',
];
export const WEB_PRESENTATION = [
  'apps/web/app/[locale]/base.css',
  'apps/web/app/[locale]/sign-in/sign-in.css',
  'apps/web/components/dashboard/dashboard.css',
  'apps/web/components/landing/fonts.css',
  'apps/web/components/landing/landing.css',
  'apps/web/components/landing/motifs.tsx',
  'apps/web/components/ui/brand.tsx',
  'apps/web/components/ui/icons.tsx',
  'apps/web/components/ui/ltr.tsx',
];

const DOCUMENTATION = [/^(CLAUDE|README)\.md$/, /^docs\/.+\.(md|csv|tsv|txt|pdf|png|jpe?g|webp|svg)$/];
const MOBILE_IMAGES = /^apps\/mobile\/assets\/(auth|brand)\/[^/]+\.png$/;
const WEB_IMAGES = /^apps\/web\/public\/(images\/.+\.(svg|png|jpe?g|webp|ico)|fonts\/[^/]+\.woff2)$/;

/** The category of one change. `status` is Git's letter: A, M, D, or T for a changed file type. */
export function categoryOf({ status, path }) {
  if ('AMD'.includes(status) && DOCUMENTATION.some((rule) => rule.test(path))) return 'documentation';
  // A presentation file that disappears can break what uses it; a new one is not on the list yet.
  if (status === 'M' && MOBILE_PRESENTATION.includes(path)) return 'mobile-presentation';
  if (status === 'M' && WEB_PRESENTATION.includes(path)) return 'web-presentation';
  if ('AM'.includes(status) && MOBILE_IMAGES.test(path)) return 'mobile-presentation';
  if ('AM'.includes(status) && WEB_IMAGES.test(path)) return 'web-presentation';
  return 'full';
}

/** One category for all changes together. No change at all, and more than one category, mean `full`. */
export function classify(changes) {
  if (changes.length === 0) return { category: 'full', reason: 'the comparison shows no change' };
  const unlisted = changes.find((change) => categoryOf(change) === 'full');
  if (unlisted) {
    return { category: 'full', reason: `${unlisted.status} ${unlisted.path} is on no reduced list` };
  }
  const categories = [...new Set(changes.map(categoryOf))].sort();
  if (categories.length > 1) return { category: 'full', reason: `mixed: ${categories.join(', ')}` };
  return { category: categories[0], reason: `all ${changes.length} changed files are ${categories[0]}` };
}

/** Reads `git diff --name-status --no-renames -z`: a rename is a deletion and an addition, so both count. */
export function parseNameStatus(output) {
  const fields = output.split('\0');
  if (fields.pop() !== '' || fields.length % 2 !== 0) throw new Error('the list of changes is incomplete');
  const changes = [];
  for (let at = 0; at < fields.length; at += 2) {
    const [status, path] = [fields[at], fields[at + 1]];
    if (!/^[A-Z]$/.test(status) || path === '') throw new Error(`unexpected change "${status} ${path}"`);
    changes.push({ status, path });
  }
  return changes;
}

/**
 * The newest commit before `head` for which this workflow succeeded on main. Everything since then is
 * compared, so a push that failed or was cancelled still counts in the runs after it. A run of a pull
 * request, of a fork or of another branch is no proof.
 */
export function trustedBase(runs, { repository, head, isAncestor }) {
  const run = runs.find(
    (candidate) =>
      candidate.conclusion === 'success' &&
      candidate.head_branch === 'main' &&
      ['push', 'workflow_dispatch'].includes(candidate.event) &&
      candidate.path === '.github/workflows/ci.yml' &&
      candidate.head_repository?.full_name === repository &&
      candidate.head_sha !== head &&
      isAncestor(candidate.head_sha),
  );
  return run?.head_sha;
}

/** What is wrong with the two shard reports, compared with every integration test file in Git. */
function shardProblems(outputs, integrationFiles) {
  const problems = [];
  const ran = [];
  for (let shard = 1; shard <= SHARDS; shard += 1) {
    let report;
    try {
      report = JSON.parse(outputs?.[`shard_${shard}`] ?? '');
    } catch {
      report = undefined;
    }
    if (!Array.isArray(report?.files) || report.files.length === 0 || !(report.tests > 0)) {
      problems.push(`integration shard ${shard} left no report`);
    } else {
      ran.push(...report.files);
    }
  }
  if (problems.length > 0) return problems;
  if (integrationFiles.length === 0) problems.push('no integration test file was found in Git');
  const twice = ran.filter((file, at) => ran.indexOf(file) !== at);
  const missing = integrationFiles.filter((file) => !ran.includes(file));
  const unknown = ran.filter((file) => !integrationFiles.includes(file));
  if (twice.length > 0) problems.push(`in both integration shards: ${twice.join(', ')}`);
  if (missing.length > 0) problems.push(`in no integration shard: ${missing.join(', ')}`);
  if (unknown.length > 0) problems.push(`run but not in Git: ${unknown.join(', ')}`);
  return problems;
}

/** Everything that keeps a run from counting as passed. `needs` is GitHub's context of the same name. */
export function resultProblems({ needs, event, integrationFiles }) {
  const problems = [];
  const category = needs.classify?.outputs?.category;
  if (!isCategory(category)) problems.push(`the change has no known category (${category || 'none'})`);
  if (event === 'workflow_dispatch' && category !== 'full') {
    problems.push('a manual run must be a full regression');
  }
  const required = requiredJobs(category);
  for (const job of JOBS) {
    const result = needs[job]?.result ?? 'absent';
    const allowed = required.includes(job) ? ['success'] : ['success', 'skipped'];
    if (!allowed.includes(result)) {
      problems.push(`${job}: ${result}${required.includes(job) ? ', but it is required' : ''}`);
    }
  }
  if (needs.integration?.result === 'success') {
    problems.push(...shardProblems(needs.integration.outputs, integrationFiles));
  }
  return problems;
}
