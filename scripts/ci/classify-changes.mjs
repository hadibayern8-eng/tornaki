#!/usr/bin/env node
// Decides which CI jobs this run needs (rules: ci-policy.mjs) and writes them as step outputs. Anything
// that cannot be established, such as missing history or an unanswered API, selects the full regression.
//
// Usage, in GitHub Actions with the whole history: GITHUB_TOKEN=... node scripts/ci/classify-changes.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { classify, OPTIONAL_JOBS, parseNameStatus, requiredJobs, trustedBase } from './ci-policy.mjs';

const { GITHUB_API_URL, GITHUB_EVENT_NAME, GITHUB_OUTPUT, GITHUB_REPOSITORY, GITHUB_STEP_SUMMARY } =
  process.env;

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

async function successfulRuns() {
  const query = new URLSearchParams({ branch: 'main', status: 'success', per_page: '100' });
  const response = await fetch(
    `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs?${query}`,
    {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      },
      signal: AbortSignal.timeout(20_000),
    },
  );
  if (!response.ok) throw new Error(`the list of runs answered ${response.status}`);
  return (await response.json()).workflow_runs;
}

async function decide() {
  if (GITHUB_EVENT_NAME === 'workflow_dispatch') return { category: 'full', reason: 'started by hand' };
  if (!['push', 'pull_request'].includes(GITHUB_EVENT_NAME)) throw new Error('unexpected event');
  if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') throw new Error('history is missing');
  const base = trustedBase(await successfulRuns(), {
    repository: GITHUB_REPOSITORY,
    head: git('rev-parse', 'HEAD').trim(),
    // Not zero as well for a commit this history does not have, as after a force push.
    isAncestor: (sha) => spawnSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD']).status === 0,
  });
  if (!base) throw new Error('no earlier successful run on main is an ancestor');
  const changes = parseNameStatus(git('diff', '--name-status', '--no-renames', '-z', base, 'HEAD'));
  return { ...classify(changes), base };
}

const decision = await decide().catch((error) => ({
  category: 'full',
  reason: `not established: ${error.message}`,
}));
const required = requiredJobs(decision.category);
const outputs = [
  `category=${decision.category}`,
  ...OPTIONAL_JOBS.map((job) => `${job}=${required.includes(job)}`),
];
// JSON.stringify keeps an unusual file name on one line.
const summary = [
  `Category: ${decision.category}`,
  `Reason: ${JSON.stringify(decision.reason)}`,
  `Compared with: ${decision.base ?? 'nothing'}`,
  `Required jobs: ${required.join(', ')}`,
];
console.log([...summary, ...outputs].join('\n'));
if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `${outputs.join('\n')}\n`);
if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${summary.join('\n\n')}\n`);
