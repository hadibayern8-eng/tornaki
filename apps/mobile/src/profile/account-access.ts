import { isMaskedPhone } from '@tornaki/domain/phone';
import { isInstant, isUuid } from '@tornaki/domain/rewards';
import type { CheckoutCall } from '../checkout-flow';
import { errorInfo, operationOutcome, UNUSABLE, type ErrorInfo } from '../error-info';
import { REQUEST_MS, withDeadline } from '../request-deadline';
import { createStore } from '../store';

/**
 * How the customer can sign in, as `GET /v1/me` tells it (owner decisions 73, C4-D02, and 78), free of React Native.
 * It only reads: there is no request here that could link, remove or change anything (`methods-flow.ts`). Nothing of
 * it is kept once the page is left, and an answer that comes later is dropped.
 */
const METHODS = ['google', 'apple', 'facebook', 'phone'] as const;
export type AccessMethod = (typeof METHODS)[number];

export interface LinkedMethodView {
  /** Names the method in a removal. In memory only: never on the screen, in storage or in a message. */
  id: string;
  method: AccessMethod;
  linkedAt: string;
  /** Whether this session was opened with it; null when the server does not say (an API before decision 77). */
  current: boolean | null;
}

export interface AccountAccessView {
  methods: LinkedMethodView[];
  phone: {
    masked: string;
    verifiedAt: string;
    /**
     * Whether a WhatsApp code sent to it signs in. The server keeps a sign-in number and the verified number the
     * same (apps/api/src/identity: `phone_is_sign_in_identity`), so a linked phone method is this number. Without one, the number is a contact number and nothing more.
     */
    signsIn: boolean;
  } | null;
}

export type AccountAccessState =
  | { status: 'loading' }
  /** `stale`: why the last attempt to read it again failed. */
  | { status: 'ready'; value: AccountAccessView; stale?: ErrorInfo; reading?: true }
  | { status: 'failed'; error: ErrorInfo };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * What the page shows of an answer, or null when it cannot be used: incomplete, of an unknown kind, with anything
 * but the server's own mask for a number, or contradicting itself (owner decisions 73A and 78): two methods with one
 * identifier, two in use, or only some that say whether they are. Everything else in the answer is left behind here.
 */
export function readAccountAccess(answer: unknown): AccountAccessView | null {
  if (!isRecord(answer) || !Array.isArray(answer.identities)) return null;
  const methods: AccountAccessView['methods'] = [];
  for (const entry of answer.identities as unknown[]) {
    if (!isRecord(entry) || !isUuid(entry.id) || !isInstant(entry.linkedAt)) return null;
    const { id, linkedAt, current = null } = entry;
    const method = METHODS.find((known) => known === entry.method);
    if (!method || (current !== null && typeof current !== 'boolean')) return null;
    methods.push({ id, method, linkedAt, current });
  }
  if (new Set(methods.map(({ id }) => id)).size !== methods.length) return null;
  const silent = methods.filter(({ current }) => current === null).length;
  if (silent !== 0 && silent !== methods.length) return null;
  if (methods.filter(({ current }) => current).length > 1) return null;
  const signsIn = methods.some(({ method }) => method === 'phone');
  const { phone } = answer;
  // The server never keeps a phone method without its number (see `signsIn` above): one of the two would be wrong.
  if (phone === null) return signsIn ? null : { methods, phone };
  if (!isRecord(phone) || !isMaskedPhone(phone.masked) || !isInstant(phone.verifiedAt)) return null;
  return { methods, phone: { masked: phone.masked, verifiedAt: phone.verifiedAt, signsIn } };
}

/** The minute a method was linked, which is all that tells two of one provider apart on the screen. */
const minute = (instant: string) => Math.floor(Date.parse(instant) / 60_000);

/**
 * Why no removal is offered for a method; null when it is. The server judges every removal again. `alike`: another
 * method would be shown in the same words, so nobody could know which one they remove.
 */
export function keptBecause(
  { methods }: AccountAccessView,
  target: LinkedMethodView,
): 'whatsapp' | 'only' | 'alike' | null {
  if (target.method === 'phone') return 'whatsapp';
  if (methods.length === 1) return 'only';
  const alike = methods.some(
    (other) =>
      other.id !== target.id &&
      other.method === target.method &&
      other.current === target.current &&
      minute(other.linkedAt) === minute(target.linkedAt),
  );
  return alike ? 'alike' : null;
}

/**
 * Whether a method the server says it linked can belong to an account with these methods (owner decision 78A,
 * C43.2-01). An identifier that is known already names the same method, linked at the same time; and a provider the
 * account already has was not linked under another one. Anything else is about something else, and says nothing.
 */
export function agreesWith(
  methods: readonly LinkedMethodView[],
  linked: Omit<LinkedMethodView, 'current'>,
): boolean {
  const known = methods.find(({ id }) => id === linked.id);
  return known
    ? known.method === linked.method && Date.parse(known.linkedAt) === Date.parse(linked.linkedAt)
    : !methods.some(({ method }) => method === linked.method);
}

/** Whether what is shown is what the server said last, and may be acted on. */
export const isUpToDate = (
  state: AccountAccessState,
): state is Extract<AccountAccessState, { status: 'ready' }> =>
  state.status === 'ready' && !state.reading && !state.stale;

/** A failure that may pass by itself says nothing against what was read before; a refusal does. */
const mayPass = (failure: unknown) =>
  operationOutcome(failure) === 'unknown' || (failure as { status?: unknown }).status === 429;

export function createAccountAccess(send: CheckoutCall) {
  const call = withDeadline(send, () => REQUEST_MS);
  const store = createStore<AccountAccessState>({ status: 'loading' });
  /** The latest read; only its answer counts. */
  let latest = 0;

  /** What is shown stays while it is read again. Answers with what was read, when it counts. */
  async function read(): Promise<AccountAccessView | null> {
    const mine = (latest += 1);
    const shown = store.get();
    if (shown.status === 'failed') store.set({ status: 'loading' });
    if (shown.status === 'ready') store.set({ ...shown, reading: true });
    try {
      const value = readAccountAccess(await call<unknown>('GET', '/v1/me'));
      if (mine !== latest) return null;
      if (!value) throw UNUSABLE;
      store.set({ status: 'ready', value });
      return value;
    } catch (failure) {
      if (mine !== latest) return null;
      const error = errorInfo(failure);
      if (shown.status === 'ready' && mayPass(failure)) store.set({ ...shown, stale: error });
      else store.set({ status: 'failed', error });
      return null;
    }
  }

  /** The server confirmed a change: what is shown follows, and answers to earlier questions no longer count. */
  function changed(change: (methods: LinkedMethodView[]) => LinkedMethodView[]) {
    const shown = store.get();
    if (shown.status !== 'ready') return;
    latest += 1;
    store.set({ status: 'ready', value: { ...shown.value, methods: change(shown.value.methods) } });
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,
    read,
    /** Confirmed as linked (`agreesWith`). The session was opened with another method. No method shown is replaced. */
    linked: (added: Omit<LinkedMethodView, 'current'>) =>
      changed((methods) =>
        methods.some(({ id }) => id === added.id)
          ? methods
          : [
              ...methods,
              { ...added, current: methods.some(({ current }) => current === null) ? null : false },
            ],
      ),
    /** Confirmed as no longer linked. */
    unlinked: (removed: string) => changed((methods) => methods.filter(({ id }) => id !== removed)),
    /** The page was left, or the session ended: what was read is forgotten, and no answer counts any more. */
    close() {
      latest += 1;
      store.set({ status: 'loading' });
    },
  };
}
