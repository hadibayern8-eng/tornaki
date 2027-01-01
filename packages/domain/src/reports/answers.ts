import { isObject, type Json } from '../answer-checks.js';
import { readListCursor } from '../list-cursor.js';
import { isValidTimeZone } from '../programs/zoned-time.js';
import { isComplaintView } from '../rewards/answers.js';

/**
 * The customer's reports of a refused pickup as the app keeps them (owner decision 85, Stage C7.2): one report,
 * and a page of `GET /v1/me/complaints`, each checked whole before anything of it is shown.
 *
 * - The view itself is judged by `isComplaintView`, as on the website. Added here is only what the API derives in
 *   one place and can therefore never contradict: who handles a report, and whether it can be escalated.
 * - Times are not compared with each other. They come from two processes and, for old reports, from older rules.
 * - A time zone this phone does not know leaves the report whole with `timeZone: null`: its times are then told in
 *   the phone's own, and said to be.
 */
export type ReportActionKind =
  | 'filed'
  | 'response'
  | 'pickup_note'
  | 'escalated'
  | 'taken_over'
  | 'customer_escalated'
  | 'upheld'
  | 'rejected'
  | 'pickup_available'
  | 'closed';

export interface ReportAction {
  kind: ReportActionKind;
  by: 'customer' | 'manager' | 'support' | 'system';
  message: string | null;
  at: string;
}

export interface ReportRecord {
  id: string;
  reference: string;
  status: 'open' | 'rejected' | 'upheld' | 'closed';
  outcome: 'rejected' | 'upheld' | 'collected' | 'rejected_final' | null;
  /** Who it waits for; null once it is decided. */
  handledBy: 'retailer' | 'support' | null;
  /** Why support handles it, and since when. */
  escalation: {
    cause: 'first_response_missed' | 'customer' | 'subscription_expired';
    dueAt: string;
    recorded: boolean;
  } | null;
  shop: { id: string; name: string };
  reward: {
    id: string;
    programName: string;
    kind: 'item' | 'discount';
    description: string;
    percent: number | null;
    amountMinor: number | null;
    currency: 'USD' | 'LBP' | null;
    state: 'available' | 'paused' | 'collected' | 'expired';
    deadline: string;
    /** The program's zone, or null when this phone does not know it. */
    timeZone: string | null;
  };
  filedAt: string;
  firstResponseDueAt: string;
  firstRespondedAt: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  /** Rejected by the shop, and the time to escalate is over. */
  appealEnded: boolean;
  serverTime: string;
  description: string;
  canEscalate: boolean;
  escalationAllowedUntil: string | null;
  actions: ReportAction[];
}

export interface ReportsPage {
  records: ReportRecord[];
  nextCursor: string | null;
}

/**
 * The longest text of a report: the API trims it and counts as `String.length` does (`complaintRequest` in
 * packages/contracts). The app counts the same way, and never cuts a text.
 */
export const REPORT_TEXT_LIMIT = 1000;
export const reportTextLength = (text: string) => text.trim().length;

/** One report as the customer may read it, or null when it cannot be believed. */
export function readReport(value: unknown): ReportRecord | null {
  if (!isComplaintView(value, 'customer')) return null;
  const view = value as ReportRecord;
  const open = view.status === 'open';
  const escalable = open ? view.handledBy === 'retailer' : view.status === 'rejected' && !view.appealEnded;
  if (
    (view.handledBy === null) === open ||
    view.canEscalate !== escalable ||
    (view.appealEnded && view.status !== 'rejected')
  )
    return null;
  const { timeZone } = view.reward;
  const known = timeZone !== null && isValidTimeZone(timeZone);
  return { ...view, reward: { ...view.reward, timeZone: known ? timeZone : null } };
}

/** What never changes about a report: two answers that differ in it cannot both be about the same one. */
export const isSameReport = (one: ReportRecord, other: ReportRecord): boolean =>
  one.id === other.id &&
  one.reference === other.reference &&
  one.shop.id === other.shop.id &&
  one.reward.id === other.reward.id &&
  one.filedAt === other.filedAt;

const time = (instant: string) => Date.parse(instant);

/** One page of `GET /v1/me/complaints`, or null when it cannot be believed. */
export function readReportsPage(value: unknown): ReportsPage | null {
  if (!isObject(value) || !Array.isArray(value.complaints)) return null;
  const read = value.complaints.map(readReport);
  if (read.some((row) => row === null)) return null;
  const rows = read as ReportRecord[];
  // Newest first; those of one instant stay in the order of the server.
  if (rows.some((row, index) => index > 0 && time(row.filedAt) > time(rows[index - 1]?.filedAt ?? '')))
    return null;
  // A report told twice is one; told in two ways, it is none.
  const told = new Map<string, string>();
  for (const row of rows) {
    const said = JSON.stringify(row);
    if ((told.get(row.id) ?? said) !== said) return null;
    told.set(row.id, said);
  }
  const records = rows.filter(({ id }, index) => rows.findIndex((row) => row.id === id) === index);
  const next = value.nextCursor ?? null;
  if (next === null) return { records, nextCursor: null };
  // A page that promises another one continues from its own last report.
  const cursor = typeof next === 'string' ? readListCursor(next) : null;
  const last = value.complaints.at(-1) as Json | undefined;
  if (!last || cursor?.list !== 'complaints' || cursor.id !== last.id) return null;
  return { records, nextCursor: next as string };
}
