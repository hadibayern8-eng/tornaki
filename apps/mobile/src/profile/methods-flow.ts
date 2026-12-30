import type { EligibleMethod, ProofMethod } from '@tornaki/domain/rewards';
import {
  allowsChange,
  isChangeProofStatus,
  isLinkAnswer,
  isProofForChange,
  sameChange,
  type AddableMethod,
  type ChangeProofStatus,
  type IdentityChange,
} from '@tornaki/domain/identity';
import type { Locale } from '@tornaki/i18n';
import type { CheckoutCall } from '../checkout-flow';
import { readClocks, type ClockReading } from '../clocks';
import {
  createConfirmation,
  NOTHING_CONFIRMED,
  type ConfirmationState,
} from '../confirmation/confirmation-flow';
import { createProviders, type Person } from '../confirmation/providers';
import { errorInfo, operationOutcome, UNUSABLE, type ErrorInfo } from '../error-info';
import { REQUEST_MS, withDeadline } from '../request-deadline';
import { isLimited } from '../sign-in/challenge';
import type { SessionEnding } from '../sign-in-flow';
import { createStore } from '../store';
import { NO_CONTENT } from '../transport';
import {
  createAccountAccess,
  isUpToDate,
  keptBecause,
  type AccountAccessView,
  type LinkedMethodView,
} from './account-access';

/**
 * Adding and removing sign-in methods (owner decision 78, Stage C4.3.2; docs/decisions/0005, section 10), free of
 * React Native. One flow for each signed-in session: another account never sees anything of it, and an answer that
 * comes after the session is dropped.
 *
 * - The server decides everything: who may change what, whether the customer has to confirm first, and when a
 *   confirmation has ended. What is read here only leads to the right page.
 * - A new method goes to `POST /v1/me/identities` and nowhere else. Signing in with it, which could open another
 *   account, is no request of this flow.
 * - A change is sent once for each deliberate press. While its outcome is unknown nothing is sent again: the methods
 *   are read, and they show whether it was made. Only when they show that it was not does the next press send the
 *   same operation, for the same method and with the same confirmation, so that it cannot count twice.
 * - The outcome belongs to the session and not to the page: left and opened again, *Account access* still asks for it.
 *   Nothing of it is kept on the phone, so after a restart the server's list alone counts.
 * - Removing the method of this session ends the session. The server's word for it leads to the sign-in page
 *   (`sign-in-flow.ts`, `endedByServer`). When that word was lost and the session is refused, the sign-in page says
 *   that nobody knows, and names no cause.
 */
export type MethodChange =
  | { operation: 'add'; method: AddableMethod }
  | { operation: 'remove'; identityId: string; method: AddableMethod };

/** What *Account access* says about the last change. `gone`: found missing, whoever removed it. */
export type Outcome =
  | { kind: 'added' | 'already' | 'removed' | 'gone'; method: AddableMethod }
  | { kind: 'changed' | 'unchanged' }
  | { kind: 'refused'; error: ErrorInfo };

export type ShownProof =
  | { status: 'loading' }
  | { status: 'ready'; value: ChangeProofStatus; reading?: true }
  | { status: 'failed'; error: ErrorInfo };

export interface MethodsState extends ConfirmationState {
  page: 'list' | 'add' | 'control' | 'remove';
  change: MethodChange | null;
  /** Whether a provider can be asked here at all. */
  offer: 'loading' | 'open' | 'unavailable' | ErrorInfo;
  proof: ShownProof;
  /** The change that was sent: on its way, without an answer, or found not to have been made. */
  operation: 'sending' | 'unknown' | 'notMade' | null;
  /** The server asked for a new confirmation when the change was sent. */
  expired: boolean;
  outcome: Outcome | null;
}

const IDENTITIES = '/v1/me/identities';
const PROOF = `${IDENTITIES}/proof`;

/** One change as it was first sent. The credential lives here, in memory, and ends with it. */
interface Operation {
  readonly change: MethodChange;
  readonly credential?: string;
  /** Removing the method of this session; null when the server does not name that one. */
  readonly ownSession: boolean | null;
  sentAt: number;
  state: 'sending' | 'unknown' | 'notMade';
  /** Its outcome was unknown at some time: an answer that it is made already may speak of itself. */
  doubted: boolean;
}

/** As the server knows it. */
const named = (change: MethodChange): IdentityChange =>
  change.operation === 'add'
    ? { operation: 'add', method: change.method }
    : { operation: 'remove', identityId: change.identityId };

const NOTHING_BEGUN = {
  ...NOTHING_CONFIRMED,
  page: 'list',
  change: null,
  proof: { status: 'loading' },
  operation: null,
  expired: false,
} satisfies Partial<MethodsState>;

export type MethodsFlow = ReturnType<typeof createMethodsFlow>;

export function createMethodsFlow(input: {
  call: CheckoutCall;
  session?: SessionEnding;
  clocks?: () => ClockReading;
  deadlineMs?: number;
}) {
  const call = withDeadline(input.call, () => input.deadlineMs ?? REQUEST_MS);
  const providers = createProviders(call);
  const access = createAccountAccess(input.call);
  const store = createStore<MethodsState>({ ...NOTHING_BEGUN, offer: 'loading', outcome: null });
  const state = store.get;
  const update = (patch: Partial<MethodsState>) => store.set({ ...state(), ...patch });
  /** The session ended or changed. */
  let closed = false;
  /** *Account access* is on screen. */
  let open = false;
  /** The order of requests: a list read before a change was sent says nothing about it. */
  let tick = 0;
  let operation: Operation | null = null;
  let proofRead = 0;
  let offerRead = 0;
  /** The methods the server named last as able to confirm. */
  let eligible: readonly EligibleMethod[] = [];
  /** The change an open code was asked for: it proves no other. */
  let codeFor: MethodChange | null = null;

  /** The server's own word, as it was read last, that this change needs no further confirmation. */
  const proved = () => {
    const { proof, change } = state();
    return change !== null && proof.status === 'ready' && allowsChange(proof.value, named(change));
  };
  /** The same, and up to date: only then may the change be sent. */
  const allowed = () => {
    const { proof } = state();
    return proved() && proof.status === 'ready' && !proof.reading;
  };

  async function readProof() {
    const { change, proof: before } = state();
    if (!change) return;
    const mine = (proofRead += 1);
    update({ proof: before.status === 'ready' ? { ...before, reading: true } : { status: 'loading' } });
    try {
      const value = await call<unknown>('GET', PROOF);
      if (closed || mine !== proofRead) return;
      if (!isChangeProofStatus(value)) throw UNUSABLE;
      eligible = value.methods;
      update({ proof: { status: 'ready', value } });
    } catch (failure) {
      if (!closed && mine === proofRead) update({ proof: { status: 'failed', error: errorInfo(failure) } });
    }
  }

  const confirmation = createConfirmation({
    call,
    clocks: input.clocks ?? readClocks,
    providers,
    state,
    update: (patch, begun) => update(begun ? { ...patch, expired: false } : patch),
    purpose: {
      path: PROOF,
      about: () => {
        const { change } = state();
        return change ? { change: named(change) } : {};
      },
      eligible: () => eligible,
      accepts: (answer, asked) => {
        const { change } = state();
        return change !== null && isProofForChange(answer, named(change), asked, eligible);
      },
      read: readProof,
      proved: allowed,
      onProved: () => {
        // Adding goes on from the check itself; a removal returns to its question.
        if (state().change?.operation === 'remove') update({ page: 'remove' });
      },
    },
  });

  /** Back on *Account access*, with what is to be said there. Nothing of the change is kept. */
  function finish(outcome: Outcome | null) {
    operation = null;
    input.session?.expect(null);
    confirmation.leave();
    proofRead += 1;
    // A code already sent still serves the change it was asked for.
    update({ ...NOTHING_BEGUN, code: state().code, outcome });
  }

  /** What a list, read after the change was sent, says about it. */
  function settle(sent: Operation, { methods }: AccountAccessView) {
    const { change } = sent;
    const made =
      change.operation === 'add'
        ? methods.some(({ method }) => method === change.method)
        : !methods.some(({ id }) => id === change.identityId);
    if (made) return finish({ kind: change.operation === 'add' ? 'added' : 'gone', method: change.method });
    if (sent.state !== 'unknown') return;
    sent.state = 'notMade';
    update({ operation: 'notMade', error: null });
    void readProof();
  }

  /** The methods changed elsewhere while the customer was about to change them. */
  function follow(view: AccountAccessView) {
    const { change } = state();
    if (!change) return;
    if (change.operation === 'add') {
      if (view.methods.some(({ method }) => method === change.method))
        finish({ kind: 'already', method: change.method });
      return;
    }
    const target = view.methods.find(({ id }) => id === change.identityId);
    if (!target) finish({ kind: 'gone', method: change.method });
    else if (keptBecause(view, target)) finish({ kind: 'changed' });
  }

  /** Read the methods. Reading is also the only way out of doubt. */
  async function read() {
    tick += 1;
    const asked = tick;
    const view = await access.read();
    if (closed || !open || !view) return;
    if (!operation) {
      // The session was not refused: what might have been said about its end is over.
      input.session?.expect(null);
      return follow(view);
    }
    if (operation.state !== 'sending' && asked > operation.sentAt) settle(operation, view);
  }

  async function send(sent: Operation) {
    if (closed || (operation && operation !== sent) || (operation === sent && sent.state !== 'notMade'))
      return;
    const { change } = sent;
    operation = sent;
    sent.state = 'sending';
    tick += 1;
    sent.sentAt = tick;
    confirmation.leave({ view: 'methods' });
    update({ operation: 'sending', expired: false, outcome: null });
    // Should the answer be lost with the session, that is all anybody knows.
    if (sent.ownSession !== false) input.session?.expect('removalUnknown');
    try {
      if (change.operation === 'add') {
        const { credential } = sent;
        const answer = await call<unknown>('POST', IDENTITIES, undefined, { credential });
        if (!isLinkAnswer(answer, change.method)) throw UNUSABLE;
        if (closed) return;
        access.linked(answer.identity);
        const { method } = change;
        finish({ kind: answer.alreadyLinked && !sent.doubted ? 'already' : 'added', method });
      } else {
        const answer = await call<unknown>('DELETE', `${IDENTITIES}/${change.identityId}`);
        // Only a 204 says that it is removed.
        if (answer !== NO_CONTENT) throw UNUSABLE;
        if (closed) return;
        if (sent.ownSession) {
          operation = null;
          input.session?.ended('methodRemoved');
          return;
        }
        access.unlinked(change.identityId);
        finish({ kind: 'removed', method: change.method });
        // The next answer tells whether it was the method of this session.
        if (sent.ownSession === null && open) input.session?.expect('methodRemoved');
      }
      if (open) await read();
    } catch (failure) {
      if (!closed) failed(sent, failure);
    }
  }

  function failed(sent: Operation, failure: unknown) {
    const { change } = sent;
    const error = errorInfo(failure);
    if (operationOutcome(failure) === 'unknown') {
      sent.state = 'unknown';
      sent.doubted = true;
      update({ operation: 'unknown' });
      if (open) void read();
      return;
    }
    // A limit is met before the server looks at what was sent: the same operation serves the next press.
    if (isLimited(failure) && open) {
      sent.state = 'notMade';
      if (!sent.doubted) input.session?.expect(null);
      return update({ operation: 'notMade', error });
    }
    operation = null;
    input.session?.expect(null);
    // Nobody is waiting for it, and nothing was changed.
    if (!open) return finish(null);
    if (error.code === 'reauthentication_required') {
      update({ operation: null, expired: true, proof: { status: 'loading' } });
      return void readProof();
    }
    if (!impossible(change, error)) update({ operation: null, error });
  }

  /**
   * The server says that this change cannot be made to the account as it is now, when it was sent or already when its
   * confirmation was asked for: back to the methods, read anew.
   */
  function impossible(change: MethodChange, error: ErrorInfo): boolean {
    switch (error.code) {
      // After a lost answer that is the server's word that the removal was made.
      case 'identity_not_found':
        if (change.operation === 'remove') access.unlinked(change.identityId);
        finish({ kind: 'gone', method: change.method });
        break;
      case 'provider_already_linked':
        finish({ kind: 'already', method: change.method });
        break;
      case 'last_identity':
      case 'sign_in_method_not_removable':
        finish({ kind: 'refused', error });
        break;
      default:
        return false;
    }
    void read();
    return true;
  }

  /** A step of the confirmation, and what its refusal says about the change itself. */
  async function confirmed(step: Promise<void>) {
    await step;
    const { change, error } = state();
    if (!closed && open && change && error) impossible(change, error);
  }

  /** The method a removal is about, as the server showed it last. */
  function target(): LinkedMethodView | null {
    const { change } = state();
    const shown = access.getState();
    if (change?.operation !== 'remove' || shown.status !== 'ready') return null;
    return shown.value.methods.find(({ id }) => id === change.identityId) ?? null;
  }

  /** Begin a change. It asks the server what is needed, and sends nothing. */
  function begin(change: MethodChange) {
    const { code } = state();
    const kept = codeFor && sameChange(named(codeFor), named(change)) ? code : null;
    codeFor = change;
    confirmation.leave();
    const page = change.operation === 'add' ? 'control' : 'remove';
    update({ ...NOTHING_BEGUN, page, change, code: kept, outcome: null });
    void readProof();
  }

  const held = () => operation !== null && operation.state !== 'notMade';

  async function readOffer() {
    const mine = (offerRead += 1);
    update({ offer: 'loading' });
    let offer: MethodsState['offer'];
    try {
      offer = (await providers.connected()) ? 'open' : 'unavailable';
    } catch (failure) {
      offer = errorInfo(failure);
    }
    if (!closed && mine === offerRead) update({ offer });
  }

  const flow = {
    access: { getState: access.getState, subscribe: access.subscribe },
    getState: store.get,
    subscribe: store.subscribe,
    /** *Account access* opens. A change without an answer is asked about before anything else. */
    open() {
      open = true;
      return read();
    },
    /** It is left. The list is forgotten; a change on its way, or in doubt, is not. */
    leave() {
      open = false;
      if (closed) return;
      access.close();
      if (held()) {
        confirmation.leave();
        update({ outcome: null });
      } else finish(null);
    },
    /** The session ended or changed: nothing of it stays, and no answer counts any more. */
    dispose() {
      closed = true;
      operation = null;
      access.close();
      confirmation.leave({ code: null });
    },
    /** Read everything on screen again: after a failure, or back in front. Sends no change. */
    async refresh() {
      const { change, page } = state();
      if (change && page !== 'list' && !held()) void readProof();
      await read();
    },
    readProof,
    target,
    proved,
    allowed,

    /** To *Link a sign-in method*. */
    link() {
      if (held() || !isUpToDate(access.getState())) return;
      finish(null);
      update({ page: 'add' });
      void readOffer();
    },
    readOffer,
    /** The providers this account has no sign-in with yet: only those can be added. */
    choices(): AddableMethod[] {
      const shown = access.getState();
      if (shown.status !== 'ready') return [];
      const has = (wanted: ProofMethod) => shown.value.methods.some(({ method }) => method === wanted);
      return (['google', 'apple', 'facebook'] as const).filter((method) => !has(method));
    },
    add(method: AddableMethod) {
      const { page, offer } = state();
      if (page !== 'add' || offer !== 'open' || held() || !isUpToDate(access.getState())) return;
      if (flow.choices().includes(method)) begin({ operation: 'add', method });
    },
    /** To the question. Only for a method the server showed last, and that may be removed. */
    askToRemove(identityId: string) {
      const shown = access.getState();
      if (state().page !== 'list' || held() || !isUpToDate(shown)) return;
      const wanted = shown.value.methods.find(({ id }) => id === identityId);
      if (!wanted || wanted.method === 'phone' || keptBecause(shown.value, wanted)) return;
      begin({ operation: 'remove', identityId, method: wanted.method });
    },
    /** From the question to the check, when the server wants a confirmation first. */
    verify() {
      const { page, proof } = state();
      if (page !== 'remove' || held() || proof.status !== 'ready' || proof.reading || allowed()) return;
      confirmation.leave();
      update({ page: 'control', view: 'methods' });
    },

    /** Confirm who you are. `locale` is the language of the WhatsApp message. */
    choose: (method: ProofMethod, locale: Locale) =>
      held() ? Promise.resolve() : confirmed(confirmation.choose(method, locale)),
    setDigits: confirmation.setDigits,
    checkCode: () => confirmed(confirmation.checkCode()),
    resend: (locale: Locale) => confirmed(confirmation.resend(locale)),
    /** On to the provider of the new method, once the account itself is confirmed. */
    confirmNew() {
      const { change } = state();
      if (change?.operation !== 'add' || operation || !allowed()) return Promise.resolve();
      return confirmation.openProvider(change.method);
    },
    /** Somebody confirmed at the local provider: for the account, or as the new method. Never a sign-in. */
    pick(person: Person): Promise<void> {
      const { change, busy } = state();
      if (busy || held()) return Promise.resolve();
      if (change?.operation !== 'add' || person.method !== change.method)
        return confirmed(confirmation.confirmAs(person));
      if (operation) return Promise.resolve();
      return send({
        change,
        credential: providers.confirm(person),
        ownSession: false,
        sentAt: 0,
        state: 'notMade',
        doubted: false,
      });
    },
    /** The same operation again, after the server's list showed that it was not made. */
    sendAgain(): Promise<void> {
      if (operation?.state !== 'notMade') return Promise.resolve();
      return operation.change.operation === 'remove' ? flow.remove() : send(operation);
    },
    /** The answer to the question, for exactly the method it names. */
    remove(): Promise<void> {
      const { change, page } = state();
      const wanted = target();
      if (page !== 'remove' || change?.operation !== 'remove' || held() || !allowed() || !wanted)
        return Promise.resolve();
      if (!isUpToDate(access.getState())) return Promise.resolve();
      return send(
        operation ?? {
          change,
          ownSession: wanted.current,
          sentAt: 0,
          state: 'notMade',
          doubted: false,
        },
      );
    },

    /** One step back. Answers whether there was one: from the first page, Back leaves for Profile. */
    back(): boolean {
      const { page, view, change } = state();
      if (page === 'list' || held()) return false;
      if (page === 'add') finish(null);
      else if (page === 'remove' || operation) flow.cancel();
      else if (view !== 'methods') confirmation.leave({ view: 'methods' });
      else if (change?.operation === 'remove') {
        confirmation.leave();
        update({ page: 'remove', expired: false });
      } else {
        finish(null);
        flow.link();
      }
      return true;
    },
    /** To *Account access* again. Nothing was changed. */
    cancel() {
      if (!held()) finish(state().change ? { kind: 'unchanged' } : null);
    },
  };
  return flow;
}
