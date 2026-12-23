/**
 * The approved marketing limits (business flow: three marketing notifications per shopper local day, a
 * pilot ceiling; one per brand per day; quiet hours from 21:00 to 09:00; docs/product/notifications.md) and
 * the routine parameters of docs/decisions/0022, section 8.4. One definition for every caller.
 */
export const MARKETING_DAILY_LIMIT = 3;
export const MARKETING_BRAND_DAILY_LIMIT = 1;

/** Quiet hours in each receiving device's own zone: from 21:00:00 inclusive to 09:00:00 exclusive. */
export const QUIET_HOURS_START_SECONDS = 21 * 3600;
export const QUIET_HOURS_END_SECONDS = 9 * 3600;
export const QUIET_HOURS_END_TIME = '09:00';

/** No exposure day is shorter than the shortest legitimate local day (a one-hour DST change). */
export const EXPOSURE_DAY_MINIMUM_MS = 23 * 3_600_000;

/** Within the last 2 minutes of an open exposure day nothing is authorized (routine, 0022 section 8.4). */
export const AUTHORIZATION_GUARD_MS = 2 * 60_000;
