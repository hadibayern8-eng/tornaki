import { isInstant } from '@tornaki/domain/rewards';
import type { CheckoutCall } from '../checkout-flow';
import { errorInfo, operationOutcome, UNUSABLE, type ErrorInfo } from '../error-info';
import { REQUEST_MS, withDeadline } from '../request-deadline';
import { createStore } from '../store';

/**
 * How the customer can sign in, as `GET /v1/me` tells it (owner decision 73, C4-D02), free of React Native. It only
 * reads: there is no request here that could link, remove or change anything. One reader for each time the page is
 * open, so nothing of it is kept once the page is left, and an answer that comes later is dropped.
 */
const METHODS = ['google', 'apple', 'facebook', 'phone'] as const;
export type AccessMethod = (typeof METHODS)[number];

export interface AccountAccessView {
  methods: { method: AccessMethod; linkedAt: string }[];
  phone: {
    masked: string;
    verifiedAt: string;
    /**
     * Whether a WhatsApp code sent to it signs in. The server keeps a sign-in number and the verified number the
     * same (apps/api/src/identity: `phone_mismatch`, `phone_is_sign_in_identity`), so a linked phone method is
     * this number. Without one, the number is a contact number and nothing more.
     */
    signsIn: boolean;
  } | null;
}

export type AccountAccessState =
  | { status: 'loading' }
  /** `stale`: why the last attempt to read it again failed. */
  | { status: 'ready'; value: AccountAccessView; stale?: ErrorInfo }
  | { status: 'failed'; error: ErrorInfo };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Masked as the server masks it: at most five digits are left (packages/domain/src/phone.ts, `maskPhone`). */
const isMasked = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && (value.match(/\p{Nd}/gu) ?? []).length <= 5;

/**
 * What the page shows of an answer, or null when it cannot be used: incomplete, of an unknown kind, or with a
 * number that is not masked. Identifiers and everything else in the answer are left behind here.
 */
export function readAccountAccess(answer: unknown): AccountAccessView | null {
  if (!isRecord(answer) || !Array.isArray(answer.identities)) return null;
  const methods: AccountAccessView['methods'] = [];
  for (const entry of answer.identities as unknown[]) {
    if (!isRecord(entry) || !isInstant(entry.linkedAt)) return null;
    const method = METHODS.find((known) => known === entry.method);
    if (!method) return null;
    methods.push({ method, linkedAt: entry.linkedAt });
  }
  const { phone } = answer;
  if (phone === null) return { methods, phone };
  if (!isRecord(phone) || !isMasked(phone.masked) || !isInstant(phone.verifiedAt)) return null;
  const signsIn = methods.some(({ method }) => method === 'phone');
  return { methods, phone: { masked: phone.masked, verifiedAt: phone.verifiedAt, signsIn } };
}

/** A failure that may pass by itself says nothing against what was read before; a refusal does. */
const mayPass = (failure: unknown) =>
  operationOutcome(failure) === 'unknown' || (failure as { status?: unknown }).status === 429;

export function createAccountAccess(send: CheckoutCall) {
  const call = withDeadline(send, () => REQUEST_MS);
  const store = createStore<AccountAccessState>({ status: 'loading' });
  /** The latest read; only its answer counts. */
  let latest = 0;

  /** What is shown stays while it is read again. */
  async function read() {
    const mine = (latest += 1);
    const shown = store.get();
    if (shown.status === 'failed') store.set({ status: 'loading' });
    try {
      const value = readAccountAccess(await call<unknown>('GET', '/v1/me'));
      if (mine !== latest) return;
      if (!value) throw UNUSABLE;
      store.set({ status: 'ready', value });
    } catch (failure) {
      if (mine !== latest) return;
      const error = errorInfo(failure);
      if (shown.status === 'ready' && mayPass(failure)) store.set({ ...shown, stale: error });
      else store.set({ status: 'failed', error });
    }
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,
    read,
    /** The page was left, or the session ended: what was read is forgotten, and no answer counts any more. */
    close() {
      latest += 1;
      store.set({ status: 'loading' });
    },
  };
}
