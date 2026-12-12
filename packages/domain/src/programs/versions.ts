/**
 * Historical program versions (docs/decisions/0015). A purchase is judged under the published
 * version in force at its original instant, never under the program's current row:
 *
 * - Nothing earns before the program was actually published, even when its start date is earlier
 *   that same day (the window opens at local midnight, publication may come later).
 * - The window is the published start and the end of the version in force then. A later
 *   extension cannot make an earlier, already-expired instant eligible; it applies from the
 *   moment it was published.
 * - Versions are ordered by their number. Equal creation times cannot reorder them: the number
 *   increases with every change under the program row lock.
 */
import { earningRuleOf, type ProgramTerms } from './terms.js';
import { zonedToUtc } from './zoned-time.js';

export interface VersionRecord {
  version: number;
  createdAt: Date;
  endsAt: Date;
}

/** The version in force at `at`: the highest-numbered version created at or before it. */
export function versionAt<T extends VersionRecord>(versions: readonly T[], at: Date): T | null {
  let found: T | null = null;
  for (const candidate of versions) {
    if (candidate.createdAt.getTime() > at.getTime()) continue;
    if (!found || candidate.version > found.version) found = candidate;
  }
  return found;
}

export type VersionWindowRefusal = 'before_publication' | 'not_started' | 'expired';

export type VersionWindowDecision<T extends VersionRecord> =
  { ok: true; version: T } | { ok: false; reason: VersionWindowRefusal };

/** JSON with sorted keys, so two objects compare by content only. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The commercial conditions every version of a published program shares, by snapshot field. */
export const IMMUTABLE_SNAPSHOT_FIELDS = [
  'earning',
  'reward',
  'sharing',
  'returnPolicy',
  'schedule.timeZone',
  'schedule.startDate',
  'schedule.endCutoff',
] as const;

/**
 * Why a stored version snapshot cannot be trusted (finding 5 of the final phase 03 review):
 * empty when it is well formed and agrees with the program's immutable commercial terms. A
 * snapshot may differ from the program only where a later version legitimately changed it: the
 * name, description and emblem (content corrections) and the end date (extensions), whose cutoff
 * must still match the version's own end instant. Snapshots written before 0007 have the same
 * format (a stamp card without a qualifying item simply omits it), so they are judged alike.
 */
export function snapshotProblems(snapshot: unknown, program: ProgramTerms, versionEndsAt: Date): string[] {
  if (!snapshot || typeof snapshot !== 'object') return ['terms'];
  const terms = snapshot as Record<string, unknown>;
  const schedule = (terms.schedule ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  for (const field of ['name', 'description', 'emblem'] as const) {
    if (typeof terms[field] !== 'string') problems.push(field);
  }
  if (!earningRuleOf(terms.earning) || canonical(terms.earning) !== canonical(program.earning))
    problems.push('earning');
  if (canonical(terms.reward) !== canonical(program.reward)) problems.push('reward');
  if (terms.sharing !== program.sharing) problems.push('sharing');
  if (terms.returnPolicy !== program.returnPolicy) problems.push('returnPolicy');
  if (schedule.timeZone !== program.schedule.timeZone) problems.push('schedule.timeZone');
  if (schedule.startDate !== program.schedule.startDate) problems.push('schedule.startDate');
  if (schedule.endCutoff !== program.schedule.endCutoff) problems.push('schedule.endCutoff');
  const endOk = (() => {
    try {
      return (
        typeof schedule.endDate === 'string' &&
        zonedToUtc(schedule.endDate, program.schedule.endCutoff, program.schedule.timeZone).getTime() ===
          versionEndsAt.getTime()
      );
    } catch {
      return false;
    }
  })();
  if (!endOk) problems.push('schedule.endDate');
  return problems;
}

/** Whether a purchase at `at` falls inside the published program as it stood at that instant. */
export function versionWindowAt<T extends VersionRecord>(input: {
  versions: readonly T[];
  startsAt: Date;
  at: Date;
}): VersionWindowDecision<T> {
  const version = versionAt(input.versions, input.at);
  if (!version) return { ok: false, reason: 'before_publication' };
  const at = input.at.getTime();
  if (at < input.startsAt.getTime()) return { ok: false, reason: 'not_started' };
  if (at >= version.endsAt.getTime()) return { ok: false, reason: 'expired' };
  return { ok: true, version };
}
