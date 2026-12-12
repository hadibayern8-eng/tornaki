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
