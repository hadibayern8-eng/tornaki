import type { DeletionStatus, EligibleMethod } from '@tornaki/domain/rewards';
import type { CheckoutCall } from '../../src/checkout-flow';
import type { FakeApi } from './fake-api';

export const STATUS = '/v1/me/deletion-request';
export const PROOF = `${STATUS}/proof`;
export const READ = `GET ${STATUS}`;
export const SUBMIT = `POST ${STATUS}`;
export const PROVE = `POST ${PROOF}`;
export const ASK_CODE = `POST ${PROOF}/phone`;
export const CHECK_CODE = `POST ${PROOF}/phone/verify`;
export const RECEIVED_AT = '2026-12-14T09:30:00.000Z';
export const REFERENCE = 'D7K2PX9Q';
export const MASKED = '+120••••••01';
const UNTIL = '2026-12-14T09:40:00.000Z';

/** Answers that say nothing: each must be a failed read, never "no request" (C4-F13). */
export const UNUSABLE_ANSWERS: [string, unknown][] = [
  ['nothing', undefined],
  ['null', null],
  ['an empty body', {}],
  ['a page of text', '<html></html>'],
  ['a cut off answer', { request: null }],
  ['no word about a request', { pending: { pendingRewards: 0, openComplaints: 0, pendingOutageClaims: 0 } }],
  ['counts that are no counts', { ...plain(), pending: { pendingRewards: '2', openComplaints: 1 } }],
  ['half a receipt', { ...plain(), request: { reference: REFERENCE } }],
  ['a receipt without a real date', { ...plain(), request: { ...receipt(), receivedAt: 'soon' } }],
  // C4.2-02 (owner decision 75C): readable, but nothing this server ever says.
  ['a reference of another kind', { ...plain(), request: { ...receipt(), reference: 'x' } }],
  ['a processing state nobody knows', { ...plain(), processing: 'deleted' }],
  [
    'WhatsApp with the mask of no number',
    {
      ...plain(),
      verification: { methods: [{ method: 'phone', maskedPhone: '***' }], provedUntil: null },
    },
  ],
  [
    'a number that is not masked',
    {
      ...plain(),
      verification: { methods: [{ method: 'phone', maskedPhone: '+12025550101' }], provedUntil: null },
    },
  ],
  [
    'a method nobody knows',
    { ...plain(), verification: { methods: [{ method: 'fax' }], provedUntil: null } },
  ],
];

export function receipt(channel: 'app' | 'web' = 'app') {
  return { reference: REFERENCE, status: 'received' as const, channel, receivedAt: RECEIVED_AT };
}
export function plain(): DeletionStatus {
  return {
    request: null,
    pending: { pendingRewards: 2, openComplaints: 1, pendingOutageClaims: 0 },
    processing: 'awaiting_retention_rules',
    recentlyAuthenticated: true,
  };
}

/**
 * What the API knows about one account's deletion request, over the scripted API: it records once, uses a proof up,
 * and answers a repeated request with the one recorded. Refusals are scripted with `refuse`. Synthetic data only.
 */
export class DeletionServer {
  request: DeletionStatus['request'] = null;
  recent = false;
  proved = false;
  methods: EligibleMethod[] = [{ method: 'google' }, { method: 'phone', maskedPhone: MASKED }];
  pending = plain().pending;
  /** Requests recorded, and codes sent. */
  records = 0;
  codes = 0;
  resendAvailableAt = '2026-12-14T09:31:00.000Z';

  constructor(readonly api: FakeApi) {
    api.data.set(READ, () => this.status());
    api.data.set(SUBMIT, () => {
      if (!this.request) this.record();
      this.proved = false;
      return this.status();
    });
    api.data.set(PROVE, () => this.accept('google'));
    api.data.set(CHECK_CODE, () => this.accept('phone'));
    api.data.set(ASK_CODE, () => {
      this.codes += 1;
      return {
        challengeId: `70000000-0000-4000-8000-00000000000${this.codes}`,
        maskedPhone: MASKED,
        expiresAt: new Date(Date.parse(this.resendAvailableAt) + 540_000).toISOString(),
        resendAvailableAt: this.resendAvailableAt,
        delivery: 'sent',
      };
    });
  }

  record(channel: 'app' | 'web' = 'app') {
    this.records += 1;
    this.request = receipt(channel);
  }
  status(): DeletionStatus {
    return {
      ...plain(),
      request: this.request,
      pending: this.pending,
      recentlyAuthenticated: this.recent,
      verification: { methods: this.methods, provedUntil: this.proved ? UNTIL : null },
    };
  }
  private accept(method: 'google' | 'phone') {
    this.proved = true;
    return { method, provedUntil: UNTIL };
  }
  /** The next request of this kind gets this answer, and nothing is applied. */
  refuse(key: string, status: number, code?: string, more: object = {}) {
    this.api.answer(key, status, { ...(code && { code }), status, ...more });
  }
  /** The next request of this kind gets a success that says something else. */
  answer(key: string, body: unknown) {
    this.api.answer(key, 200, body);
  }

  /** The app's way to it, as one signed-in session. */
  call(): CheckoutCall {
    const { access } = this.api.issue();
    return (method, path, headers, body) => this.api.call(method, path, body, access, headers);
  }
  keys() {
    return this.api.sent
      .filter(({ key }) => key === SUBMIT)
      .map(({ headers }) => headers?.['idempotency-key']);
  }
}
