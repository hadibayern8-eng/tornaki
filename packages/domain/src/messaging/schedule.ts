import { canonicalTimeZone, resolveLocalTime } from '../programs/zoned-time.js';

/**
 * Local civil-time schedules (owner decision 59, D9; docs/decisions/0022, section 8.6). A schedule is stored
 * as its **local intention**, a local date and wall-clock time in an IANA zone, never as a precomputed UTC
 * instant. The instant is resolved from the zone rules in force when it is needed, so a government's change
 * of its zone's rules moves future occurrences with the civil time people expect, while historical instants
 * (purchases, dispatches, audit events) stay exactly as recorded.
 *
 * - One-time campaign times (authoring): a nonexistent local time (a spring-forward gap) is refused; an
 *   ambiguous one (a fall-back overlap) takes the earlier instant (routine, ADR 0022, 8.3 example 7).
 * - Recurring times (sending windows, opening hours): the compatible policy of `zonedToUtc`; a gap moves
 *   forward to the first instant after it, and an overlap takes the earlier instant.
 *
 * Campaign scheduling itself is checkpoint 7; these are the pure rules it will call.
 */
export type OneTimeResolution =
  | { ok: true; instant: Date; ambiguous: boolean }
  | { ok: false; problem: 'invalid_zone' | 'invalid_local_time' | 'nonexistent_local_time' };

export function resolveOneTimeSchedule(input: {
  date: string;
  time: string;
  zone: string;
}): OneTimeResolution {
  const zone = canonicalTimeZone(input.zone);
  if (!zone) return { ok: false, problem: 'invalid_zone' };
  let resolved;
  try {
    resolved = resolveLocalTime(input.date, input.time, zone);
  } catch {
    return { ok: false, problem: 'invalid_local_time' };
  }
  if (resolved.kind === 'nonexistent') return { ok: false, problem: 'nonexistent_local_time' };
  if (resolved.kind === 'ambiguous') return { ok: true, instant: resolved.earlier, ambiguous: true };
  return { ok: true, instant: resolved.instant, ambiguous: false };
}

/** A recurring occurrence's instant under the compatible policy (gap: forward; overlap: earlier). */
export function resolveRecurringOccurrence(input: { date: string; time: string; zone: string }): Date {
  const zone = canonicalTimeZone(input.zone);
  if (!zone) throw new RangeError('Not a geographical IANA zone');
  const resolved = resolveLocalTime(input.date, input.time, zone);
  if (resolved.kind === 'exact') return resolved.instant;
  if (resolved.kind === 'ambiguous') return resolved.earlier;
  return resolved.next;
}

/**
 * The identity of one scheduled occurrence: its local intention, never its instant. A recalculation after
 * a zone-rule change yields the same key, so a run keyed by it executes at most once: a completed occurrence
 * is never reopened, an executed action never repeated, and no historical record rewritten.
 */
export function occurrenceKey(input: { scheduleId: string; date: string; time: string }): string {
  return `${input.scheduleId}@${input.date}T${input.time}`;
}

/**
 * Whether an occurrence may run now. It runs once its freshly resolved instant has passed, and only if its
 * key was never executed. A rule change that moved the instant later than `now` defers it; one that moved it
 * earlier makes it due; neither can make it run twice.
 */
export function occurrenceDue(input: {
  key: string;
  instant: Date;
  now: Date;
  executedKeys: ReadonlySet<string>;
}): boolean {
  return !input.executedKeys.has(input.key) && input.instant.getTime() <= input.now.getTime();
}
