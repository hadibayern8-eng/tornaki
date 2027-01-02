import {
  isInstant,
  isNullableInstant,
  isObject,
  isText,
  isUuid,
  oneOf,
  type Json,
} from '../answer-checks.js';
import { CHANGE_KINDS, type PurchaseChangeKind, type PurchaseRef } from '../history/answers.js';
import { readListCursor } from '../list-cursor.js';
import { isValidTimeZone } from '../programs/zoned-time.js';
import { countsPage, readNoticeCounters, type NoticesPlace } from './counters.js';

/**
 * The customer's notices as the app keeps them (owner decision 84, Stage C7.1): a page of `GET /v1/me/notices`,
 * checked whole before anything of it is shown.
 *
 * - A kind this app does not know becomes a plain row that says nothing about what happened and opens nothing.
 * - An answer from before decision 84 does not name the change of a purchase. What it was is then not known, and is
 *   never guessed: `change` is null. The same holds for a kind of change of the future.
 * - What is missing leaves a row without a way on. What is damaged, or contradicts itself, refuses the page, so that
 *   a wrong record never replaces a good one.
 * - The numbers of decision 87 are judged with the page: `countsPage`. An answer that has neither is from before them.
 * - `deliveredAt` is when the notice was delivered; `change.recordedAt`, when the change was made. They come from
 *   two processes, so neither is judged by the other.
 */
export const REWARD_NOTICES = [
  'reward_ready',
  'reward_resumed',
  'pickup_available',
  'reward_paused',
  'review_resolved',
  'handover_reported',
] as const;
export const REPORT_NOTICES = ['complaint_response', 'complaint_escalated', 'complaint_rejected'] as const;
const KNOWN_KINDS = [...REWARD_NOTICES, ...REPORT_NOTICES, 'return_recorded', 'deletion_received'] as const;
export type NoticeKind = (typeof KNOWN_KINDS)[number];

/** The return, correction or corrected return a notice is about. */
export interface NoticeChange {
  id: string;
  kind: PurchaseChangeKind;
  recordedAt: string;
  /** All of the purchase, a part of it, or null: not known. Always null for what is not a return. */
  fullReturn: boolean | null;
  purchase: PurchaseRef;
}

export interface NoticeRecord {
  id: string;
  kind: NoticeKind | 'other';
  deliveredAt: string;
  rewardId: string | null;
  complaintId: string | null;
  /** Only with the kind `return_recorded`. */
  change: NoticeChange | null;
  shop: string | null;
  program: string | null;
  complaintReference: string | null;
  /** `pickup_available`: until when the reward can be collected, as it is now. */
  pickupUntil: string | null;
  /** The shop's zone for a change, the program's for a reward or a report; null where there is neither. */
  timeZone: string | null;
}

export interface NoticesPage {
  records: NoticeRecord[];
  nextCursor: string | null;
}

const isName = (value: unknown): value is string => isText(value) && value.trim() !== '';
/** A missing field reads as null: an answer from before the field existed. */
const known = (value: unknown) => value ?? null;
const optional = (value: unknown, check: (given: unknown) => boolean) => value === null || check(value);

const NOTHING = {
  rewardId: null,
  complaintId: null,
  change: null,
  shop: null,
  program: null,
  complaintReference: null,
  pickupUntil: null,
};

/** The change as told, null for a kind of the future, or undefined when it cannot be believed. */
function readChange(value: unknown): NoticeChange | null | undefined {
  if (!isObject(value) || !isText(value.kind)) return undefined;
  if (!oneOf(value.kind, CHANGE_KINDS)) return null;
  const { id, kind, recordedAt, purchase } = value;
  const fullReturn = known(value.fullReturn);
  const whole =
    isUuid(id) &&
    isInstant(recordedAt) &&
    (kind === 'return' ? optional(fullReturn, (given) => typeof given === 'boolean') : fullReturn === null) &&
    isObject(purchase) &&
    oneOf(purchase.kind, ['sale', 'outage_claim']) &&
    isUuid(purchase.id);
  if (!whole) return undefined;
  return {
    id,
    kind: kind as PurchaseChangeKind,
    recordedAt,
    fullReturn: fullReturn as boolean | null,
    purchase: { kind: purchase.kind as PurchaseRef['kind'], id: purchase.id as string },
  };
}

/** One notice, or null when it cannot be believed. */
function readNotice(value: unknown): NoticeRecord | null {
  if (!isObject(value) || !isUuid(value.id) || !isText(value.kind) || !isInstant(value.deliveredAt))
    return null;
  const timeZone = known(value.timeZone);
  if (!optional(timeZone, (zone) => typeof zone === 'string' && isValidTimeZone(zone))) return null;
  const plain = {
    ...NOTHING,
    id: value.id,
    deliveredAt: value.deliveredAt,
    timeZone: timeZone as string | null,
  };
  // Of a kind of the future only what every notice has is read: that there is one, and when.
  if (!oneOf(value.kind, KNOWN_KINDS)) return { ...plain, kind: 'other' };
  const kind = value.kind as NoticeKind;
  if (kind === 'deletion_received') return { ...plain, kind };

  if (kind === 'return_recorded') {
    if (known(value.change) === null) return { ...plain, kind };
    const change = readChange(value.change);
    // The shop comes with the change, and its zone with the shop.
    if (change === undefined || !isName(value.shop) || timeZone === null) return null;
    return { ...plain, kind, change, shop: value.shop };
  }

  const fields = {
    rewardId: known(value.rewardId),
    complaintId: known(value.complaintId),
    program: known(value.program),
    complaintReference: known(value.complaintReference),
    pickupUntil: known(value.pickupUntil),
  };
  const whole =
    optional(fields.rewardId, isUuid) &&
    optional(fields.complaintId, isUuid) &&
    optional(fields.program, isName) &&
    optional(fields.complaintReference, isName) &&
    isNullableInstant(fields.pickupUntil) &&
    // A deadline without its zone would be told in the phone's.
    (fields.pickupUntil === null || (kind === 'pickup_available' && timeZone !== null));
  return whole ? { ...plain, ...(fields as Partial<NoticeRecord>), kind } : null;
}

const time = (instant: string) => Date.parse(instant);

/** One page of `GET /v1/me/notices` at its place in the list, or null when it cannot be believed. */
export function readNoticesPage(value: unknown, place: NoticesPlace = {}): NoticesPage | null {
  const page = readPage(value);
  if (!page || !isObject(value)) return null;
  if (known(value.arrived) === null && known(value.seen) === null) return page;
  const counters = readNoticeCounters(value);
  return counters && countsPage(counters, page, place) ? page : null;
}

function readPage(value: unknown): NoticesPage | null {
  if (!isObject(value) || !Array.isArray(value.notices)) return null;
  const read = value.notices.map(readNotice);
  if (read.some((row) => row === null)) return null;
  const rows = read as NoticeRecord[];
  // Newest first; those of one instant stay in the order of the server.
  if (
    rows.some((row, index) => index > 0 && time(row.deliveredAt) > time(rows[index - 1]?.deliveredAt ?? ''))
  )
    return null;
  // A notice told twice is one; told in two ways, it is none.
  const told = new Map<string, string>();
  for (const row of rows) {
    const said = JSON.stringify(row);
    if ((told.get(row.id) ?? said) !== said) return null;
    told.set(row.id, said);
  }
  const records = rows.filter(({ id }, index) => rows.findIndex((row) => row.id === id) === index);
  const next = known(value.nextCursor);
  if (next === null) return { records, nextCursor: null };
  // A page that promises another one continues from its own last notice.
  const cursor = typeof next === 'string' ? readListCursor(next) : null;
  const last = value.notices.at(-1) as Json | undefined;
  if (!last || cursor?.list !== 'notices' || cursor.id !== last.id) return null;
  return { records, nextCursor: next as string };
}
