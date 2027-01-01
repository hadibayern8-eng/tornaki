import { readReport, type ReportRecord } from '@tornaki/domain/reports';
import { customerComplaintView } from './complaint-view';
import { ZONE, minutesAgo, uuid } from './history';

/** Answers about the customer's reports as the API sends them (owner decision 85). Synthetic data only. */
export const REPORTS = '/v1/me/complaints';
export const reportPath = (n: number) => `${REPORTS}/${uuid(n)}`;
export const REWARD = uuid(9100);
export const HAMRA = uuid(40);
export const GEMMAYZEH = uuid(41);

type Raw = ReturnType<typeof customerComplaintView>;
type Over = Partial<Record<keyof Raw, unknown>>;

/** The report `n`, filed `n` minutes ago and just answered: with the shop, without a reply. */
export const report = (n: number, over: Over = {}) => {
  const view = customerComplaintView({
    id: uuid(n),
    rewardId: REWARD,
    shopId: HAMRA,
    shopName: 'Hamra',
    reference: '4D69X9YJ',
    programName: 'Coffee card',
    description: 'They refused my coffee',
    filedAt: minutesAgo(n),
    at: minutesAgo(0),
  });
  const due = { firstResponseDueAt: minutesAgo(n - 24 * 60) };
  return { ...view, ...due, reward: { ...view.reward, timeZone: ZONE }, ...over } as Raw;
};
const step = (kind: string, by: string, n: number, message: string | null = null) => ({
  kind,
  by,
  message,
  at: minutesAgo(n),
});
const filed = step('filed', 'customer', 90, 'They refused my coffee');
const reply = step('response', 'manager', 60, 'We are checking the receipt');
const replied = { firstRespondedAt: minutesAgo(60) };
const withSupport = (cause: string, n: number) => ({
  handledBy: 'support',
  canEscalate: false,
  escalation: { cause, dueAt: minutesAgo(n), recorded: true },
});
const decided = (status: string, outcome: string, reason: string) => ({
  status,
  outcome,
  handledBy: null,
  canEscalate: false,
  escalation: null,
  decidedAt: minutesAgo(5),
  decisionReason: reason,
});
const rejected = {
  ...decided('rejected', 'rejected', 'No refusal was found'),
  ...replied,
  canEscalate: true,
};
const upheld = decided('upheld', 'upheld', 'The refusal was confirmed');
const inState = (state: string) => ({ ...report(90).reward, state });

/** One report in each state the server can answer (CUS-05-064 to 068, and those without a drawing). */
export const STANDINGS: Record<string, Over> = {
  waiting: {},
  replied: { ...replied, actions: [filed, reply] },
  missed: {
    ...withSupport('first_response_missed', 30),
    actions: [filed, step('escalated', 'system', 30)],
  },
  support: {
    ...replied,
    ...withSupport('customer', 30),
    actions: [filed, reply, step('customer_escalated', 'customer', 30)],
  },
  transfer: {
    ...withSupport('subscription_expired', 30),
    actions: [filed, step('taken_over', 'system', 30)],
  },
  rejected: {
    ...rejected,
    escalationAllowedUntil: '2026-12-31T20:00:00.000Z',
    actions: [filed, step('rejected', 'manager', 5, 'No refusal was found')],
  },
  rejectedEnded: {
    ...rejected,
    canEscalate: false,
    appealEnded: true,
    escalationAllowedUntil: minutesAgo(1),
    actions: [filed, step('rejected', 'manager', 5, 'No refusal was found')],
  },
  final: {
    ...decided('closed', 'rejected_final', 'No refusal was found'),
    actions: [
      filed,
      step('customer_escalated', 'customer', 30),
      step('rejected', 'support', 5, 'No refusal was found'),
    ],
  },
  upheld: { ...upheld, actions: [filed, step('upheld', 'support', 5, 'The refusal was confirmed')] },
  arranged: {
    ...upheld,
    actions: [
      filed,
      step('upheld', 'support', 5, 'The refusal was confirmed'),
      step('pickup_available', 'system', 4),
    ],
  },
  upheldCollected: {
    ...upheld,
    reward: inState('collected'),
    actions: [
      filed,
      step('upheld', 'support', 5, 'The refusal was confirmed'),
      step('pickup_available', 'system', 4),
    ],
  },
  closed: {
    ...decided('closed', 'collected', 'The reward was collected'),
    reward: inState('collected'),
    actions: [filed, step('closed', 'system', 5)],
  },
};
export const standing = (name: string, n = 90) => report(n, STANDINGS[name]);

/** A page: when `more`, it promises another one from its own last report, as the API does. */
export const reportsPage = (complaints: { id: string }[], more = false) => ({
  complaints,
  nextCursor: more ? `complaints.${complaints.at(-1)?.id}` : null,
});
/** The reports filed `from` to `to` minutes ago, each about its own reward. */
export const reportRows = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => {
    const n = from + index;
    const row = report(n);
    return { ...row, reward: { ...row.reward, id: uuid(5000 + n) } };
  });
export const reportsAfter = (n: number) => `${REPORTS}?cursor=complaints.${uuid(n)}`;
/** One report as the app keeps it. */
export function kept(raw: unknown): ReportRecord {
  const read = readReport(raw);
  if (!read) throw new Error('This report would be refused');
  return read;
}
