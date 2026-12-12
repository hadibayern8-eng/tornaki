import { isLocalDate, isValidTimeZone, localDateOf, zonedToUtc } from '../programs/zoned-time.js';

/**
 * Bank-transfer payment date (owner decision 14, business-flow revision R11; billing contract:
 * Bank transfers). A bank statement gives a date-only value date: the day the funds cleared.
 *
 * Convention: the value date is read as a calendar day in the market's time zone
 * (`markets.time_zone`, Asia/Beirut for Lebanon), and the payment is dated at the start of that
 * day (00:00 local; in a spring-forward gap, the first instant after it). Cleared funds on
 * January 1 therefore start a three-month term at January 1, 00:00 Beirut, paid through April 1,
 * 00:00 Beirut.
 *
 * - A value date that is not a real calendar date, or a missing zone, is refused; the approval
 *   time is never substituted.
 * - A value date after today in the market zone is refused (the funds have not cleared).
 * - The payment is never dated before the invoice was issued: for the initial subscription that
 *   is when the first shop's approval made the retailer eligible to pay. An earlier value date
 *   dates the payment at the invoice's issue instead (`basis: 'payment_eligibility'`).
 * - Benefits are never activated before the finance approval; that is the settlement time, kept
 *   separately from this date.
 */
export type BankCaptureDecision =
  | {
      ok: true;
      capturedAt: Date;
      valueInstant: Date;
      basis: 'value_date' | 'payment_eligibility';
    }
  | { ok: false; reason: 'value_date_invalid' | 'value_date_in_future' | 'bank_time_zone_missing' };

export function bankTransferCapture(input: {
  valueDate: string;
  timeZone: string | null;
  /** When the invoice was issued, i.e. when the retailer became eligible to pay it. */
  eligibleFrom: Date;
  now: Date;
}): BankCaptureDecision {
  if (!input.timeZone || !isValidTimeZone(input.timeZone))
    return { ok: false, reason: 'bank_time_zone_missing' };
  if (!isLocalDate(input.valueDate)) return { ok: false, reason: 'value_date_invalid' };
  if (input.valueDate > localDateOf(input.now, input.timeZone))
    return { ok: false, reason: 'value_date_in_future' };
  const valueInstant = zonedToUtc(input.valueDate, '00:00', input.timeZone);
  if (Number.isNaN(valueInstant.getTime())) return { ok: false, reason: 'value_date_invalid' };
  if (valueInstant.getTime() < input.eligibleFrom.getTime()) {
    return { ok: true, capturedAt: input.eligibleFrom, valueInstant, basis: 'payment_eligibility' };
  }
  return { ok: true, capturedAt: valueInstant, valueInstant, basis: 'value_date' };
}
