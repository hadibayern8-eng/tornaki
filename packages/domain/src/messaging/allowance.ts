import { canonicalTimeZone, localDateOf, startOfLocalDate } from '../programs/zoned-time.js';
import { exposureDayContains, inAuthorizationGuard, type ExposureDay } from './exposure-day.js';
import { MARKETING_BRAND_DAILY_LIMIT, MARKETING_DAILY_LIMIT } from './limits.js';
import { isQuietHours, quietHoursZone } from './quiet-hours.js';

/**
 * The three coordinated marketing allowance checks (owner decision 59, D5; P06-TZ01; docs/decisions/0022,
 * section 8.5). They are cumulative: a notification may reach a device only when all three pass.
 *
 * 1. **Customer accounting window.** The open exposure day (sticky, non-overlapping, at least 23 hours,
 *    its zone fixed when it opened): fewer than 3 held logical dispatches authorized in it, and the brand's
 *    slot free in it.
 * 2. **Customer current local calendar date.** In the customer's currently reported zone: fewer than 3
 *    held logical dispatches since that date began, and the brand free since then.
 * 3. **Receiving-device local calendar date.** For each device, in its own reported zone: the customer's
 *    logical history since that device's local date began leaves room (daily and brand), and the device is
 *    outside quiet hours. A device whose allowance is exhausted is not sent to; other devices may be.
 *
 * Pure: every input is supplied, every instant is the server's (`now` is the clock read after the locks),
 * and zones are IANA identifiers. Device reports establish no geographic location. No rolling 24-hour rule
 * replaces the calendar-day policy.
 *
 * **Counting** (deterministic): logical dispatches, never device attempts; duplicate identifiers count
 * once (conflicting copies count as held, the conservative reading); `released` exposure (a failed or
 * withheld outcome) never counts; `held` (accepted or uncertain, or still open) always does; the dispatch
 * being rechecked (`candidate.dispatchId`) never counts against itself.
 *
 * **Which local dates a dispatch belongs to** (checks 2 and 3): a dispatch occupies the interval from its
 * authorization to its latest lease (`lastLeasedAt`, a provider call started for any of its devices). It
 * counts in every local date that interval touches, so a dispatch authorized before a device's midnight and
 * leased (or retried) after it counts in both dates. The accounting window (check 1) counts a dispatch
 * only in the row open at its authorization, and a lease after that row ended is refused separately
 * (`leaseAllowedInDay`).
 *
 * **Enforcement contract** (checkpoint 5): the engine reads `history` and the open exposure day while
 * holding the customer's anchor (`customer_messaging_profiles`, M1), at authorization and again at every
 * lease and retry lease, so concurrent workers cannot each take the last allowance.
 */
export interface DispatchEvidence {
  id: string;
  authorizedAt: Date;
  /** The latest provider-call lease of any of its attempts, if any (a retry moves it later). */
  lastLeasedAt?: Date | null;
  brandIds: readonly string[];
  /** `held` from authorization; `released` once its outcome became failed or withheld. */
  exposure: 'held' | 'released';
  /** False only for a grouped brand that does not consume its brand slot (P06-D07 option b). */
  consumesBrandSlot?: boolean;
}

export interface DeviceInput {
  bindingId: string;
  /** The device's own reported IANA zone, or null (it then uses the customer zone). */
  zone: string | null;
}

export interface AllowanceInput {
  now: Date;
  /** The logical notification being authorized, or rechecked at a lease (then with its own ID). */
  candidate: { dispatchId?: string; brandIds: readonly string[] };
  history: readonly DispatchEvidence[];
  /** The customer's open exposure day (check 1). */
  accountingDay: ExposureDay;
  /** The customer's currently reported (or fallback) zone (check 2). */
  customerZone: string;
  devices: readonly DeviceInput[];
  /** Authorization respects the 2-minute guard; a lease recheck does not (it checks the day's end). */
  stage?: 'authorize' | 'lease';
  limits?: { daily: number; perBrand: number };
}

export type AllowanceRefusal =
  | 'authorization_guard'
  | 'accounting_day_cap'
  | 'accounting_brand_cap'
  | 'customer_day_cap'
  | 'customer_brand_cap'
  | 'no_device'
  | 'no_eligible_device';

export type DeviceRefusal = 'device_day_cap' | 'device_brand_cap' | 'quiet_hours';

export interface WindowCount {
  from: Date;
  /** Held logical dispatches counted in the window (the candidate excluded). */
  count: number;
  /** Brands of the candidate whose slot is already taken in the window. */
  takenBrands: string[];
}

export interface DeviceDecision {
  bindingId: string;
  zone: string;
  localDate: string;
  window: WindowCount;
  eligible: boolean;
  reasons: DeviceRefusal[];
}

export interface AllowanceDecision {
  eligible: boolean;
  /** The first refusal, in the order of the checks; null when eligible. */
  reason: AllowanceRefusal | null;
  accounting: WindowCount;
  customerDay: WindowCount & { zone: string; localDate: string };
  devices: DeviceDecision[];
  /** The devices that may receive it now (empty unless every customer-level check passed). */
  eligibleDevices: string[];
}

/** One entry per logical dispatch; a conflicting duplicate counts as held and consuming. */
function collapse(history: readonly DispatchEvidence[], exclude: string | undefined): DispatchEvidence[] {
  const byId = new Map<string, DispatchEvidence>();
  for (const entry of history) {
    if (entry.id === exclude) continue;
    const seen = byId.get(entry.id);
    if (!seen) {
      byId.set(entry.id, entry);
      continue;
    }
    const lastLeased = Math.max(
      seen.lastLeasedAt?.getTime() ?? Number.NEGATIVE_INFINITY,
      entry.lastLeasedAt?.getTime() ?? Number.NEGATIVE_INFINITY,
    );
    byId.set(entry.id, {
      id: entry.id,
      authorizedAt: new Date(Math.min(seen.authorizedAt.getTime(), entry.authorizedAt.getTime())),
      lastLeasedAt: Number.isFinite(lastLeased) ? new Date(lastLeased) : null,
      brandIds: [...new Set([...seen.brandIds, ...entry.brandIds])],
      exposure: seen.exposure === 'held' || entry.exposure === 'held' ? 'held' : 'released',
      consumesBrandSlot: (seen.consumesBrandSlot ?? true) || (entry.consumesBrandSlot ?? true),
    });
  }
  return [...byId.values()].filter((entry) => entry.exposure === 'held');
}

function countWindow(
  held: readonly DispatchEvidence[],
  belongs: (entry: DispatchEvidence) => boolean,
  candidateBrands: readonly string[],
  from: Date,
  perBrand: number,
): WindowCount {
  const inWindow = held.filter(belongs);
  const used = new Map<string, number>();
  for (const entry of inWindow)
    if (entry.consumesBrandSlot ?? true)
      for (const brand of new Set(entry.brandIds)) used.set(brand, (used.get(brand) ?? 0) + 1);
  return {
    from,
    count: inWindow.length,
    takenBrands: candidateBrands.filter((brand) => (used.get(brand) ?? 0) >= perBrand).sort(),
  };
}

/** A dispatch touches a local-date window that started at `from` and runs to `now`. */
const touches = (entry: DispatchEvidence, from: Date, now: Date) =>
  entry.authorizedAt.getTime() <= now.getTime() &&
  (entry.lastLeasedAt ?? entry.authorizedAt).getTime() >= from.getTime();

function zoneOrThrow(zone: string): string {
  const canonical = canonicalTimeZone(zone);
  if (!canonical) throw new RangeError(`Not a geographical IANA zone: ${zone}`);
  return canonical;
}

function localDateWindow(now: Date, zone: string): { localDate: string; from: Date } {
  const localDate = localDateOf(now, zone);
  const from = startOfLocalDate(localDate, zone);
  if (!from) throw new RangeError('The current local date has no start');
  return { localDate, from };
}

export function evaluateMarketingAllowance(input: AllowanceInput): AllowanceDecision {
  const { now, candidate, accountingDay } = input;
  const limits = input.limits ?? { daily: MARKETING_DAILY_LIMIT, perBrand: MARKETING_BRAND_DAILY_LIMIT };
  const brands = [...new Set(candidate.brandIds)];
  const held = collapse(input.history, candidate.dispatchId);

  // Check 1: the accounting window, counted only on the row open at each dispatch's authorization.
  const accounting = countWindow(
    held,
    (entry) => exposureDayContains(accountingDay, entry.authorizedAt),
    brands,
    accountingDay.startsAt,
    limits.perBrand,
  );

  // Check 2: the customer's current local calendar date in the currently reported zone.
  const customerZone = zoneOrThrow(input.customerZone);
  const customerWindow = localDateWindow(now, customerZone);
  const customerDay = {
    ...countWindow(
      held,
      (entry) => touches(entry, customerWindow.from, now),
      brands,
      customerWindow.from,
      limits.perBrand,
    ),
    zone: customerZone,
    localDate: customerWindow.localDate,
  };

  // Check 3: each receiving device's own local calendar date, and its quiet hours.
  const devices: DeviceDecision[] = input.devices.map((device) => {
    const zone = zoneOrThrow(quietHoursZone(device.zone, customerZone));
    const window = localDateWindow(now, zone);
    const counted = countWindow(
      held,
      (entry) => touches(entry, window.from, now),
      brands,
      window.from,
      limits.perBrand,
    );
    const reasons: DeviceRefusal[] = [];
    if (counted.count >= limits.daily) reasons.push('device_day_cap');
    if (counted.takenBrands.length > 0) reasons.push('device_brand_cap');
    if (isQuietHours(now, zone)) reasons.push('quiet_hours');
    return {
      bindingId: device.bindingId,
      zone,
      localDate: window.localDate,
      window: counted,
      eligible: reasons.length === 0,
      reasons,
    };
  });

  const reason: AllowanceRefusal | null =
    (input.stage ?? 'authorize') === 'authorize' && inAuthorizationGuard(accountingDay, now)
      ? 'authorization_guard'
      : !exposureDayContains(accountingDay, now) || accounting.count >= limits.daily
        ? 'accounting_day_cap'
        : accounting.takenBrands.length > 0
          ? 'accounting_brand_cap'
          : customerDay.count >= limits.daily
            ? 'customer_day_cap'
            : customerDay.takenBrands.length > 0
              ? 'customer_brand_cap'
              : devices.length === 0
                ? 'no_device'
                : devices.some((device) => device.eligible)
                  ? null
                  : 'no_eligible_device';

  return {
    eligible: reason === null,
    reason,
    accounting,
    customerDay,
    devices,
    eligibleDevices: reason === null ? devices.filter((d) => d.eligible).map((d) => d.bindingId) : [],
  };
}

/**
 * The accounting-window-only rule (decision 58 without P06-TZ01), kept only as the negative control of the
 * P06-TZ01 regression: it ignores checks 2 and 3 except for quiet hours. Never use it to decide.
 */
export function accountingWindowOnly(input: AllowanceInput): { eligible: boolean; devices: string[] } {
  const limits = input.limits ?? { daily: MARKETING_DAILY_LIMIT, perBrand: MARKETING_BRAND_DAILY_LIMIT };
  const held = collapse(input.history, input.candidate.dispatchId);
  const accounting = countWindow(
    held,
    (entry) => exposureDayContains(input.accountingDay, entry.authorizedAt),
    input.candidate.brandIds,
    input.accountingDay.startsAt,
    limits.perBrand,
  );
  const devices = input.devices
    .filter((device) => !isQuietHours(input.now, quietHoursZone(device.zone, input.customerZone)))
    .map((device) => device.bindingId);
  const eligible =
    exposureDayContains(input.accountingDay, input.now) &&
    accounting.count < limits.daily &&
    accounting.takenBrands.length === 0 &&
    devices.length > 0;
  return { eligible, devices: eligible ? devices : [] };
}
