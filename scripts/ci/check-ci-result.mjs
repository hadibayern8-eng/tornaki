#!/usr/bin/env node
// The last job of the workflow, "CI result": fails unless every job this change needs succeeded (rules:
// ci-policy.mjs). NEEDS is GitHub's `needs` context as JSON.
//
// Usage: NEEDS='{...}' GITHUB_EVENT_NAME=push node scripts/ci/check-ci-result.mjs
import { execFileSync } from 'node:child_process';
import { JOBS, resultProblems, SHARDS } from './ci-policy.mjs';

const needs = JSON.parse(process.env.NEEDS ?? '');
// The index names every file, also in a partial checkout.
const integrationFiles = execFileSync('git', ['ls-files', '-z', '*.int.test.ts'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

console.log(`Category: ${needs.classify?.outputs?.category || 'none'}`);
for (const job of JOBS) console.log(`${job}: ${needs[job]?.result ?? 'absent'}`);
const problems = resultProblems({ needs, event: process.env.GITHUB_EVENT_NAME, integrationFiles });
if (problems.length > 0) {
  console.error(`CI result: failed\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
if (needs.integration.result === 'success') {
  const reports = Array.from({ length: SHARDS }, (_, at) =>
    JSON.parse(needs.integration.outputs[`shard_${at + 1}`]),
  );
  const sum = (count) => reports.reduce((total, report) => total + count(report), 0);
  console.log(
    `Integration: ${sum((r) => r.files.length)} of ${integrationFiles.length} files, each in one shard; ` +
      `${sum((r) => r.tests)} tests passed, ${sum((r) => r.notRun)} not run`,
  );
}
console.log('CI result: passed');
