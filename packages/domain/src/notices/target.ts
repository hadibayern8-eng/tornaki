import { oneOf } from '../answer-checks.js';
import { REPORT_NOTICES, REWARD_NOTICES, type NoticeChange, type NoticeRecord } from './answers.js';

/** The one record a notice opens (owner decision 84, C7-D01). */
export type NoticeTarget =
  | { kind: 'reward'; rewardId: string }
  | { kind: 'change'; change: NoticeChange }
  | { kind: 'report'; complaintId: string }
  | { kind: 'deletion' };

/**
 * Where a notice leads, by its kind and its own identifiers and nothing else. Null when it names no record: an
 * older answer, or a kind this app does not know.
 */
export function noticeTarget({ kind, rewardId, complaintId, change }: NoticeRecord): NoticeTarget | null {
  if (kind === 'deletion_received') return { kind: 'deletion' };
  if (kind === 'return_recorded') return change && { kind: 'change', change };
  if (oneOf(kind, REPORT_NOTICES)) return complaintId === null ? null : { kind: 'report', complaintId };
  if (oneOf(kind, REWARD_NOTICES)) return rewardId === null ? null : { kind: 'reward', rewardId };
  return null;
}
