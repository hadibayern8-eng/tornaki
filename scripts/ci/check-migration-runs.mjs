#!/usr/bin/env node
// Checks the output of two consecutive migration runs against the migrations in the repository:
// on a clean database the first run applies every shipped migration in order, and the second
// run applies none and reports all of them as already applied.
//
// Usage: node scripts/ci/check-migration-runs.mjs <migrations-dir> <first-run-log> <second-run-log>
// Each log must contain the {"event":"migrate",...} line printed by the migration CLI.
import { readdirSync, readFileSync } from 'node:fs';

const [dir, firstLog, secondLog] = process.argv.slice(2);
if (!dir || !firstLog || !secondLog) {
  console.error('Usage: check-migration-runs.mjs <migrations-dir> <first-run-log> <second-run-log>');
  process.exit(2);
}

const shipped = readdirSync(dir)
  .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
  .sort()
  .map((name) => name.replace(/\.sql$/, ''));

function migrateEvent(path) {
  const line = readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .map((text) => text.slice(text.indexOf('{')))
    .find((text) => text.startsWith('{"event":"migrate"'));
  if (!line) throw new Error(`${path}: no {"event":"migrate"} line found`);
  return JSON.parse(line);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const first = migrateEvent(firstLog);
const second = migrateEvent(secondLog);
const problems = [];

if (shipped.length === 0) problems.push(`no migrations found in ${dir}`);
if (!same(first.applied, shipped)) {
  problems.push(`first run applied ${JSON.stringify(first.applied)}, expected ${JSON.stringify(shipped)}`);
}
if (!same(second.applied, []))
  problems.push(`second run applied ${JSON.stringify(second.applied)}, expected []`);
if (!same(second.alreadyApplied, shipped)) {
  problems.push(`second run reported ${JSON.stringify(second.alreadyApplied)} as already applied`);
}

if (problems.length > 0) {
  console.error(`Migration check failed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`Migration check passed: ${shipped.length} migration(s) applied once, second run applied none.`);
