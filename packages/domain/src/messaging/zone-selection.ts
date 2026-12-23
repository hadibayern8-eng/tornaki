import { canonicalTimeZone } from '../programs/zoned-time.js';

/**
 * Automatic customer time zones (owner decision 59, D2 to D4 and D7; docs/decisions/0022, section 8.2).
 * Devices report the zone configured on them (`Intl.DateTimeFormat().resolvedOptions().timeZone`, read at
 * registration, start-up and foreground resume, and read afresh when sending, never from a stale offline
 * queue). The server validates it, stamps its own observation time and orders reports by the installation's
 * registration sequence. No GPS, coordinates, IP geolocation or external zone service is used, and a
 * reported zone says nothing about where the person really is.
 *
 * Device registration and its heartbeat are checkpoint 3; these are the pure rules it will call.
 */

/** A device report older than this never supplies the customer zone. */
export const ZONE_REPORT_MAX_AGE_MS = 30 * 24 * 3_600_000;

export type ZoneReportOutcome =
  | { kind: 'accepted'; zone: string }
  /** An older registration sequence than the stored one: changes nothing. */
  | { kind: 'stale' }
  /** Not a geographical IANA zone the server knows: changes nothing, the previous valid zone stays. */
  | { kind: 'invalid_zone' };

export function zoneReportOutcome(input: {
  reportedZone: unknown;
  registrationSequence: number;
  storedSequence: number | null;
}): ZoneReportOutcome {
  if (input.storedSequence !== null && input.registrationSequence < input.storedSequence)
    return { kind: 'stale' };
  const zone = canonicalTimeZone(input.reportedZone);
  return zone ? { kind: 'accepted', zone } : { kind: 'invalid_zone' };
}

export interface DeviceZoneReport {
  bindingId: string;
  /** Only the mobile app's attached bindings can set the customer zone; a browser never does. */
  platform: 'ios' | 'android' | 'web';
  attached: boolean;
  /** The device's last valid zone (invalid reports were never stored). */
  zone: string | null;
  /** Server time of that report. */
  observedAt: Date | null;
}

export interface CustomerZone {
  zone: string;
  source: 'device' | 'manual' | 'fallback';
  /** The report's server time for `device`; null for a fallback. */
  observedAt: Date | null;
}

/**
 * The authoritative customer zone now: the newest valid report from an attached mobile binding seen in
 * the last 30 days; otherwise the zone already established; otherwise the fallback chain (the shop or
 * program being messaged, then the retailer's market). Null when nothing is known. A change takes effect
 * from the customer's next exposure day (the open day keeps its zone). Manual override stays deferred:
 * a stored `manual` zone is kept as established, never created here.
 */
export function selectCustomerZone(input: {
  now: Date;
  reports: readonly DeviceZoneReport[];
  established: CustomerZone | null;
  fallbacks?: { shopOrProgramZone?: string | null; marketZone?: string | null };
}): CustomerZone | null {
  const fresh = input.reports
    .filter(
      (report) =>
        report.attached &&
        report.platform !== 'web' &&
        report.zone !== null &&
        report.observedAt !== null &&
        report.observedAt.getTime() <= input.now.getTime() &&
        input.now.getTime() - report.observedAt.getTime() <= ZONE_REPORT_MAX_AGE_MS &&
        canonicalTimeZone(report.zone) !== null,
    )
    .sort(
      (a, b) =>
        (b.observedAt as Date).getTime() - (a.observedAt as Date).getTime() ||
        a.bindingId.localeCompare(b.bindingId),
    );
  const newest = fresh[0];
  if (newest)
    return {
      zone: canonicalTimeZone(newest.zone) as string,
      source: 'device',
      observedAt: newest.observedAt,
    };
  if (input.established && canonicalTimeZone(input.established.zone)) return input.established;
  for (const candidate of [input.fallbacks?.shopOrProgramZone, input.fallbacks?.marketZone]) {
    const zone = canonicalTimeZone(candidate);
    if (zone) return { zone, source: 'fallback', observedAt: null };
  }
  return null;
}
