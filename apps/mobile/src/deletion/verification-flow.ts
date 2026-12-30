import { isProofFrom, isProved, type EligibleMethod, type ProofMethod } from '@tornaki/domain/rewards';
import type { Locale } from '@tornaki/i18n';
import type { CheckoutCall } from '../checkout-flow';
import { readClocks, type ClockReading } from '../clocks';
import {
  createConfirmation,
  NOTHING_CONFIRMED,
  type ConfirmationState,
} from '../confirmation/confirmation-flow';
import { createProviders, type Person, type Provider } from '../confirmation/providers';
import { isCurrent, type ShownDeletion } from '../customer-flow';
import { REQUEST_MS, withDeadline } from '../request-deadline';
import { createStore } from '../store';

/**
 * The way through the pages of a deletion request (owner decision 75; docs/decisions/0005, section 9), free of React
 * Native. How the customer confirms on it is `confirmation/confirmation-flow.ts`. The status of the request, and the
 * sending of it, belong to the customer's flow: nothing here can send one.
 */
export interface VerificationState extends ConfirmationState {
  /** How far the customer went. `submit` without a proof that counts shows the choice again: it has expired. */
  page: 'start' | 'verify' | 'submit';
  /** The customer turned back before confirming. */
  cancelled: boolean;
}

export type VerificationFlow = ReturnType<typeof createVerificationFlow>;

export function createVerificationFlow(input: {
  call: CheckoutCall;
  status: { shown: () => ShownDeletion; read: () => Promise<void> };
  clocks?: () => ClockReading;
  deadlineMs?: number;
}) {
  const call = withDeadline(input.call, () => input.deadlineMs ?? REQUEST_MS);
  const store = createStore<VerificationState>({ ...NOTHING_CONFIRMED, page: 'start', cancelled: false });
  const state = store.get;
  const update = (patch: Partial<VerificationState>) => store.set({ ...state(), ...patch });

  const eligible = (): readonly EligibleMethod[] => {
    const shown = input.status.shown();
    return (shown.status === 'ready' && shown.value.verification?.methods) || [];
  };
  /** The server's own word, up to date, that the request may be sent. */
  const proved = () => {
    const shown = input.status.shown();
    return isCurrent(shown) && isProved(shown.value);
  };

  const confirmation = createConfirmation({
    call,
    clocks: input.clocks ?? readClocks,
    providers: createProviders(call),
    state,
    update: (patch, begun) => update(begun ? { ...patch, cancelled: false } : patch),
    purpose: {
      path: '/v1/me/deletion-request/proof',
      about: () => ({}),
      eligible,
      accepts: (answer, asked) => isProofFrom(answer, asked, eligible()),
      read: input.status.read,
      proved,
      // To the question itself. Without a proof that counts, its page asks to confirm again.
      onProved: () => update({ page: 'submit' }),
    },
  });
  const leave = (patch: Partial<VerificationState>) => {
    confirmation.leave();
    update(patch);
  };

  const flow = {
    getState: store.get,
    subscribe: store.subscribe,
    /** From *Delete account*: to the question when the server needs no proof, otherwise to the proof. */
    begin() {
      if (!isCurrent(input.status.shown())) return;
      leave({ page: proved() ? 'submit' : 'verify', view: 'methods', cancelled: false });
    },
    choose: (method: ProofMethod, locale: Locale) => confirmation.choose(method, locale),
    openProvider: (method: Provider) => confirmation.openProvider(method),
    confirmAs: (person: Person) => confirmation.confirmAs(person),
    setDigits: confirmation.setDigits,
    checkCode: confirmation.checkCode,
    resend: confirmation.resend,
    /** One step back. Answers whether there was one: from the first page, Back leaves for *Privacy*. */
    back(): boolean {
      const { page, view } = state();
      if (page === 'start') return false;
      if (view === 'methods') flow.cancel();
      else leave({ view: 'methods', cancelled: view === 'people' });
      return true;
    },
    /** To *Delete account* again. Nothing was sent. */
    cancel() {
      leave({ page: 'start', view: 'methods', cancelled: !proved() });
    },
  };
  return flow;
}
