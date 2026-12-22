/**
 * A refusal complaint as the API answers the customer (`#customerView`, docs/architecture/data-api.md),
 * whole: owner decision 54, P05-20 checks every field the app renders, so a fixture must be the real
 * contract. Each status carries what the API and the database keep with it (an outcome, a decision with
 * its reason). Synthetic data only.
 */
export type ComplaintStatus = 'open' | 'rejected' | 'upheld' | 'closed';

export function customerComplaintView(input: {
  id: string;
  rewardId: string;
  shopId: string;
  shopName?: string;
  reference?: string;
  status?: ComplaintStatus;
  description?: string;
  filedAt?: string;
  /** The server's time when it answered. */
  at?: string;
  programName?: string;
  /** The customer escalated it while it was open: support handles it now. */
  escalated?: boolean;
}) {
  const filedAt = input.filedAt ?? '2027-07-01T10:00:00.000Z';
  const at = input.at ?? filedAt;
  const status = input.status ?? 'open';
  const decided = status !== 'open';
  const description = input.description ?? 'Refused';
  const withSupport = !decided && input.escalated === true;
  return {
    id: input.id,
    reference: input.reference ?? 'KQ7MZP2A',
    status,
    outcome:
      status === 'open'
        ? null
        : status === 'closed'
          ? 'rejected_final'
          : status === 'upheld'
            ? 'upheld'
            : 'rejected',
    handledBy: decided ? null : withSupport ? 'support' : 'retailer',
    escalation: withSupport ? { cause: 'customer', dueAt: '2027-12-03T08:00:00.000Z', recorded: true } : null,
    shop: { id: input.shopId, name: input.shopName ?? 'Shop A' },
    reward: {
      id: input.rewardId,
      programName: input.programName ?? 'Christmas Royal',
      emblem: 'cup',
      kind: 'item',
      description: 'Free coffee',
      percent: null,
      amountMinor: null,
      currency: null,
      state: 'available',
      deadline: '2027-12-31T20:00:00.000Z',
      timeZone: 'Asia/Beirut',
    },
    filedAt,
    firstResponseDueAt: '2027-12-02T08:00:00.000Z',
    firstRespondedAt: decided ? at : null,
    decidedAt: decided ? at : null,
    decisionReason: decided ? 'Checked with the shop' : null,
    appealEnded: false,
    serverTime: at,
    description,
    canEscalate: status === 'open' && !withSupport,
    escalationAllowedUntil: null,
    actions: [
      { kind: 'filed', by: 'customer', message: description, at: filedAt },
      ...(input.escalated ? [{ kind: 'customer_escalated', by: 'customer', message: null, at }] : []),
      ...(decided
        ? [
            {
              kind: status === 'upheld' ? 'upheld' : 'rejected',
              by: 'support',
              message: 'Checked with the shop',
              at,
            },
          ]
        : []),
    ],
  };
}
