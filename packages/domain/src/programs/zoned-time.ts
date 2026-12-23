/**
 * Local-date arithmetic for program schedules (docs/architecture/coding.md: "Store instants in UTC
 * plus IANA zone for business dates"). Built on Intl only, so it follows the platform's time-zone
 * database and needs no dependency.
 *
 * A local time that does not exist (the gap when clocks spring forward; in Asia/Beirut that is
 * midnight) resolves to the first instant after the gap. An ambiguous local time (clocks falling
 * back) resolves to its first occurrence.
 */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeZone(zone: string): boolean {
  if (typeof zone !== 'string' || zone.length === 0 || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone.includes('/') || zone === 'UTC';
  } catch {
    return false;
  }
}

/** A calendar date "YYYY-MM-DD" that exists. */
export function isLocalDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

export function isLocalTime(value: string): boolean {
  return TIME.test(value);
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string): Intl.DateTimeFormat {
  let found = formatters.get(zone);
  if (!found) {
    found = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(zone, found);
  }
  return found;
}

/** Wall-clock fields of an instant in a zone (whole seconds; the millisecond is the instant's own). */
function wallClock(instant: number, zone: string) {
  const parts: Record<string, number> = {};
  for (const part of formatter(zone).formatToParts(new Date(instant))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year as number,
    month: parts.month as number,
    day: parts.day as number,
    hour: (parts.hour as number) % 24,
    minute: parts.minute as number,
    second: parts.second as number,
  };
}

/** The zone's offset from UTC at an instant, in milliseconds. */
function offsetAt(instant: number, zone: string): number {
  const wall = wallClock(instant, zone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The local calendar date of an instant in a zone, "YYYY-MM-DD". */
export function localDateOf(instant: Date, zone: string): string {
  const wall = wallClock(instant.getTime(), zone);
  return `${wall.year}-${String(wall.month).padStart(2, '0')}-${String(wall.day).padStart(2, '0')}`;
}

/** The local wall-clock time of an instant in a zone, "HH:MM". */
export function localTimeOf(instant: Date, zone: string): string {
  const wall = wallClock(instant.getTime(), zone);
  return `${String(wall.hour).padStart(2, '0')}:${String(wall.minute).padStart(2, '0')}`;
}

/** Add whole days to a local date. */
export function addLocalDays(date: string, days: number): string {
  const match = DATE.exec(date);
  if (!match) throw new RangeError('Expected YYYY-MM-DD');
  const shifted = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return shifted.toISOString().slice(0, 10);
}

/**
 * The UTC instant of a local date and time in a zone. Nonexistent local times (inside a
 * spring-forward gap) move forward to the first valid instant; ambiguous ones take the earlier.
 */
export function zonedToUtc(date: string, time: string, zone: string): Date {
  const dateMatch = DATE.exec(date);
  const timeMatch = TIME.exec(time);
  if (!dateMatch || !timeMatch || !isLocalDate(date)) throw new RangeError('Invalid local date or time');
  if (!isValidTimeZone(zone)) throw new RangeError('Invalid time zone');
  return wallToUtc(
    {
      year: Number(dateMatch[1]),
      month: Number(dateMatch[2]),
      day: Number(dateMatch[3]),
      hour: Number(timeMatch[1]),
      minute: Number(timeMatch[2]),
      second: 0,
    },
    0,
    zone,
  );
}

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const wallMs = (wall: WallTime) =>
  Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);

/**
 * The instant of a wall-clock time in a zone, with the same gap and overlap rules as
 * `zonedToUtc`; `millisecond` is carried unchanged (zone offsets are whole seconds).
 */
function wallToUtc(wall: WallTime, millisecond: number, zone: string): Date {
  const wanted = wallMs(wall);
  // Candidate instants from the offsets in force a day before and a day after.
  const candidates = new Set<number>();
  for (const probe of [wanted - 86_400_000, wanted, wanted + 86_400_000]) {
    candidates.add(wanted - offsetAt(probe, zone));
  }
  const matches = [...candidates]
    .filter((instant) => wallMs(wallClock(instant, zone)) === wanted)
    .sort((a, b) => a - b);
  if (matches.length > 0) return new Date((matches[0] as number) + millisecond);
  // In a gap: the first instant whose local time is at or after the wanted wall time.
  // Zone transitions fall on whole minutes, so a minute-aligned scan finds the transition itself.
  const earliest = Math.floor(Math.min(...candidates) / 60_000) * 60_000;
  for (let instant = earliest; instant <= earliest + 4 * 3_600_000; instant += 60_000) {
    if (wallMs(wallClock(instant, zone)) >= wanted) return new Date(instant);
  }
  throw new RangeError('Could not resolve the local time in this zone');
}

// ---- Geographical zones, local dates and DST (owner decision 59; docs/decisions/0022, section 8) ----

const FIXED_OFFSET = /^[+-]\d{1,2}(:?\d{2})?$|^(UTC|GMT|UT|Z)([+-].*)?$/i;

/**
 * The runtime's canonical identifier of a geographical IANA zone, or null. Refused: anything the runtime
 * does not know, fixed offsets (`+02:00`, `GMT+2`), `UTC`, `Etc/…` and `SystemV/…` zones, and names without
 * a region (`EST`), so a fixed offset never stands in for a place's rules. Aliases resolve to one
 * identifier (the runtime's: `Asia/Kolkata` and `Asia/Calcutta` give the same answer), and the case is
 * normalized (`asia/beirut` → `Asia/Beirut`), so two reports of one place always compare equal.
 */
export function canonicalTimeZone(zone: unknown): string | null {
  if (typeof zone !== 'string' || zone.length === 0 || zone.length > 64) return null;
  if (FIXED_OFFSET.test(zone) || !zone.includes('/')) return null;
  if (/^(etc|systemv)\//i.test(zone)) return null;
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
  if (!resolved.includes('/') || /^(etc|systemv)\//i.test(resolved) || FIXED_OFFSET.test(resolved))
    return null;
  return resolved;
}

/** Whether a zone is a geographical IANA zone this runtime knows (see `canonicalTimeZone`). */
export function isGeographicTimeZone(zone: unknown): zone is string {
  return canonicalTimeZone(zone) !== null;
}

/** The ISO weekday (1 = Monday … 7 = Sunday) of a local date "YYYY-MM-DD". */
export function isoWeekdayOf(date: string): number {
  const match = DATE.exec(date);
  if (!match || !isLocalDate(date)) throw new RangeError('Expected YYYY-MM-DD');
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Seconds since local midnight of an instant's wall-clock time in a zone (0 … 86,399). */
export function localSecondsOf(instant: Date, zone: string): number {
  const wall = wallClock(instant.getTime(), zone);
  return wall.hour * 3600 + wall.minute * 60 + wall.second;
}

/**
 * The first instant of a local date in a zone, or null when the zone skipped that date entirely
 * (Pacific/Apia had no 30 December 2011). Not always 00:00: on Asia/Beirut's spring-forward day 00:00
 * does not exist and the date starts at 01:00. Found by bisection on whole seconds between bounds that
 * no UTC offset (−12 h to +14 h) can escape, so it needs no table of transitions; it relies on local
 * dates never running backwards, which holds for every zone rule in use.
 */
export function startOfLocalDate(date: string, zone: string): Date | null {
  const match = DATE.exec(date);
  if (!match || !isLocalDate(date)) throw new RangeError('Expected YYYY-MM-DD');
  if (!isValidTimeZone(zone)) throw new RangeError('Invalid time zone');
  const midnightUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  let low = Math.floor((midnightUtc - 15 * 3_600_000) / 1000); // local date certainly before `date`
  let high = Math.floor((midnightUtc + 13 * 3_600_000) / 1000); // local date certainly `date` or later
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (localDateOf(new Date(middle * 1000), zone) >= date) high = middle;
    else low = middle;
  }
  const first = new Date(high * 1000);
  return localDateOf(first, zone) === date ? first : null;
}

/** The first instant of the earliest local date after `date` that exists in the zone. */
export function startOfNextLocalDate(date: string, zone: string): Date {
  for (let step = 1; step <= 3; step += 1) {
    const start = startOfLocalDate(addLocalDays(date, step), zone);
    if (start) return start;
  }
  throw new RangeError('No local date starts within three days');
}

export type LocalTimeResolution =
  | { kind: 'exact'; instant: Date }
  /** Inside a spring-forward gap: the wall time never happens. `next` is the first instant after it. */
  | { kind: 'nonexistent'; next: Date }
  /** Inside a fall-back overlap: the wall time happens twice, `earlier` then `later`. */
  | { kind: 'ambiguous'; earlier: Date; later: Date };

/**
 * How a local date and wall-clock time maps to instants in a zone, without choosing for the caller:
 * exactly one instant, none (a gap), or two (an overlap). `zonedToUtc` applies the recurring policy on
 * top of this (gap: forward; overlap: earlier); one-time schedules refuse a gap instead.
 */
export function resolveLocalTime(date: string, time: string, zone: string): LocalTimeResolution {
  const dateMatch = DATE.exec(date);
  const timeMatch = TIME.exec(time);
  if (!dateMatch || !timeMatch || !isLocalDate(date)) throw new RangeError('Invalid local date or time');
  if (!isValidTimeZone(zone)) throw new RangeError('Invalid time zone');
  const wall: WallTime = {
    year: Number(dateMatch[1]),
    month: Number(dateMatch[2]),
    day: Number(dateMatch[3]),
    hour: Number(timeMatch[1]),
    minute: Number(timeMatch[2]),
    second: 0,
  };
  const wanted = wallMs(wall);
  const candidates = new Set<number>();
  for (const probe of [wanted - 86_400_000, wanted, wanted + 86_400_000]) {
    candidates.add(wanted - offsetAt(probe, zone));
  }
  const matches = [...candidates]
    .filter((instant) => wallMs(wallClock(instant, zone)) === wanted)
    .sort((a, b) => a - b);
  if (matches.length === 1) return { kind: 'exact', instant: new Date(matches[0] as number) };
  if (matches.length >= 2)
    return {
      kind: 'ambiguous',
      earlier: new Date(matches[0] as number),
      later: new Date(matches.at(-1) as number),
    };
  return { kind: 'nonexistent', next: wallToUtc(wall, 0, zone) };
}

/**
 * Add calendar months in a zone's local calendar: the same local date and wall-clock time N
 * months later, the day clamped to the last day of a shorter month (January 31 + 1 month =
 * February 28 or 29), then resolved to an instant with the gap and overlap rules above. Used for
 * terms counted from a market-local date (bank value dates, revision R11); independent of the
 * process time zone.
 */
export function addMonthsInZone(instant: Date, months: number, zone: string): Date {
  if (!Number.isInteger(months) || months < 0) throw new RangeError('months must be a non-negative integer');
  if (!isValidTimeZone(zone)) throw new RangeError('Invalid time zone');
  const time = instant.getTime();
  if (Number.isNaN(time)) throw new RangeError('Invalid instant');
  const wall = wallClock(time, zone);
  const monthIndex = wall.month - 1 + months;
  const year = wall.year + Math.floor(monthIndex / 12);
  const month = (monthIndex % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const millisecond = ((time % 1000) + 1000) % 1000;
  return wallToUtc({ ...wall, year, month, day: Math.min(wall.day, lastDay) }, millisecond, zone);
}
