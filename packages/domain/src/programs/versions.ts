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
