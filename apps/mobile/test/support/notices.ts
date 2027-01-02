import { readNoticesPage, type NoticeRecord } from '@tornaki/domain/notices';
import { ZONE, minutesAgo, uuid } from './history';

/** Answers of the notices as the API sends them (owner decision 84). Synthetic data only. */
export const NOTICES = '/v1/me/notices';

type Notice = Record<string, unknown> & { id: string; kind: string };

/** A notice delivered `n` minutes ago about the reward `uuid(9100)`. */
export const notice = (n: number, over: Partial<Notice> = {}): Notice => ({
  id: uuid(n),
  kind: 'reward_ready',
  deliveredAt: minutesAgo(n),
  rewardId: uuid(9100),
  complaintId: null,
  program: 'Coffee card',
  complaintReference: null,
  pickupUntil: null,
  extended: false,
  timeZone: ZONE,
  shop: null,
  change: null,
  ...over,
});
/** About the change `change` of the purchase `of`, recorded three minutes before the notice was delivered. */
export const changeNotice = (
  n: number,
  { change, of, ...over }: { change: number; of: number } & Record<string, unknown>,
) =>
  notice(n, {
    kind: 'return_recorded',
    rewardId: null,
    program: null,
    shop: 'Cedar Cup',
    change: {
      id: uuid(change),
      kind: 'return',
      recordedAt: minutesAgo(n + 3),
      fullReturn: false,
      purchase: { kind: 'sale', id: uuid(of) },
      ...over,
    },
  });
/** About the report `report` on the reward of `notice`. */
export const reportNotice = (n: number, report: number, over: Partial<Notice> = {}) =>
  notice(n, {
    kind: 'complaint_response',
    complaintId: uuid(report),
    complaintReference: '4D69X9YJ',
    ...over,
  });
export const deletionNotice = (n: number) =>
  notice(n, { kind: 'deletion_received', rewardId: null, program: null, timeZone: null });
/** As an API from before decision 84 says it: no shop, and nothing of a change. */
export const older = ({ shop: _shop, change: _change, ...rest }: Notice): Notice => ({
  ...rest,
  ...(rest.kind === 'return_recorded' && { timeZone: null }),
});

/** A page: when `more`, it promises another one from its own last notice, as the API does. */
export const noticesPage = (notices: Notice[], more = false) => ({
  notices,
  nextCursor: more ? `notices.${notices.at(-1)?.id}` : null,
});
/** One notice as the app keeps it. */
export function record(raw: Notice): NoticeRecord {
  const [read] = readNoticesPage(noticesPage([raw]))?.records ?? [];
  if (!read) throw new Error('This notice would be refused');
  return read;
}
/** The notices of minutes `from` to `to`. */
export const noticeRows = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => notice(from + index));
/** The first page with its numbers, as the API sends them together: 20 notices, and a place for more when there are. */
export const marked = (
  arrived: number,
  seen: number,
  rows = noticeRows(1, Math.min(arrived, 20)),
  more = arrived > rows.length,
) => ({ ...noticesPage(rows, more), arrived, seen });
/** The path of the page after the notice `n`. */
export const noticesAfter = (n: number) => `${NOTICES}?cursor=notices.${uuid(n)}`;
