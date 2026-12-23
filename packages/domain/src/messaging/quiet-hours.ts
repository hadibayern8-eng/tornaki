import { addLocalDays, localDateOf, localSecondsOf, zonedToUtc } from '../programs/zoned-time.js';
import { QUIET_HOURS_END_SECONDS, QUIET_HOURS_END_TIME, QUIET_HOURS_START_SECONDS } from './limits.js';

/**
 * Quiet hours (business flow: no marketing between 21:00 and 09:00; docs/product/notifications.md), checked
 * per receiving device in that device's own reported zone (ADR 0022, section 8). Wall-clock based: in a
 * repeated fall-back hour both copies are judged by their wall time, and a skipped hour simply never occurs.
 * Pure; the zone is the device's, or the authoritative customer zone for a device that reported none.
 */
export function isQuietHours(instant: Date, zone: string): boolean {
  const seconds = localSecondsOf(instant, zone);
  return seconds >= QUIET_HOURS_START_SECONDS || seconds < QUIET_HOURS_END_SECONDS;
}

/** The zone a device's quiet hours use: its own report, else the authoritative (or fallback) customer zone. */
export function quietHoursZone(deviceZone: string | null, customerZone: string): string {
  return deviceZone ?? customerZone;
}

/**
 * When the quiet hours containing `instant` end in that zone (the next 09:00 local, moved forward if a
 * spring-forward gap removes it), or null outside quiet hours. A reservation may wait until then if its
 * window allows.
 */
export function quietHoursEnd(instant: Date, zone: string): Date | null {
  if (!isQuietHours(instant, zone)) return null;
  const today = localDateOf(instant, zone);
  const date = localSecondsOf(instant, zone) >= QUIET_HOURS_START_SECONDS ? addLocalDays(today, 1) : today;
  return zonedToUtc(date, QUIET_HOURS_END_TIME, zone);
}
