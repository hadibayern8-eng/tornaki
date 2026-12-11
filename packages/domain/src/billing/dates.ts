/**
 * Calendar arithmetic for terms. A term of N months ends at the same UTC day and time N months
 * later, clamped to the last day of a shorter month (January 31 + 1 month = February 28 or 29).
 * Example from the business flow: a monthly renewal that succeeds July 4 renews August 4.
 */
export function addMonths(instant: Date, months: number): Date {
  if (!Number.isInteger(months) || months < 0) throw new RangeError('months must be a non-negative integer');
  const year = instant.getUTCFullYear();
  const month = instant.getUTCMonth() + months;
  const targetYear = year + Math.floor(month / 12);
  const targetMonth = month % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const day = Math.min(instant.getUTCDate(), lastDay);
  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      day,
      instant.getUTCHours(),
      instant.getUTCMinutes(),
      instant.getUTCSeconds(),
      instant.getUTCMilliseconds(),
    ),
  );
}

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

/**
 * Add business days, Monday to Friday, in UTC. No holiday calendar yet: finance supplies one
 * before paid launch (docs/product/billing.md, interpretations awaiting confirmation).
 */
export function addBusinessDays(instant: Date, days: number): Date {
  let result = new Date(instant.getTime());
  let remaining = days;
  while (remaining > 0) {
    result = new Date(result.getTime() + DAY_MS);
    const weekday = result.getUTCDay();
    if (weekday !== 0 && weekday !== 6) remaining -= 1;
  }
  return result;
}
