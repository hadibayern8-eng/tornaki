#!/usr/bin/env node
// Turns Vitest's JSON result of one integration shard into the step output `shard_<n>`: the files it ran
// and its counts. check-ci-result.mjs compares the shards with every integration test file in Git.
//
// Usage: node scripts/ci/report-shard.mjs <shard-number> <vitest-json>
import { appendFileSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';

const [shard, file] = process.argv.slice(2);
const result = JSON.parse(readFileSync(file, 'utf8'));
const report = {
  files: result.testResults.map(({ name }) => relative(process.cwd(), name).replaceAll('\\', '/')).sort(),
  tests: result.numPassedTests,
  notRun: result.numPendingTests + result.numTodoTests,
};
if (!result.success) throw new Error('Vitest did not report success');
console.log(
  `Shard ${shard}: ${report.files.length} files, ${report.tests} tests passed, ${report.notRun} not run`,
);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `shard_${shard}=${JSON.stringify(report)}\n`);
}
