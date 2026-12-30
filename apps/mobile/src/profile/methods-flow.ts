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
import { errorInfo, operationEnds, operationOutcome, UNUSABLE, type ErrorInfo } from '../error-info';
import { REQUEST_MS, withDeadline } from '../request-deadline';
import { isLimited } from '../sign-in/challenge';
import type { SessionEnding } from '../sign-in-flow';
import { createStore } from '../store';
import { NO_CONTENT } from '../transport';
import {
  agreesWith,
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
 * - A change is sent once for each deliberate press. Without an answer nothing is sent again until the methods were
 *   read. A list that shows the change settles it. One that does not proves nothing: the server may still be working on
 *   the request (owner decision 78A, C43.2-03). The change stays in doubt, and that is said; the next press may send the
 *   same operation, for the same method and with the same confirmation, so that it cannot count twice.
 * - Having to confirm anew settles nothing: the change stays in doubt, and every page of the confirmation says so (owner
 *   decision 78B, C43.2-R04). A new confirmation is another request; its refusal is no word about the first.
 * - A list tells what is linked, not who linked it. Only the answer to the request itself says that it was made.
 * - Whether a method may be removed is judged anew by every list, and again at the press (C43.2-02).
 * - The outcome belongs to the session and not to the page: left and opened again, *Account access* still asks for it.
 *   Nothing of it is kept on the phone, so after a restart the server's list alone counts.
 * - Removing the method of this session ends the session. The server's word for it leads to the sign-in page
 *   (`sign-in-flow.ts`, `endedByServer`). When that word was lost and the session is refused, the sign-in page says
 *   that nobody knows, and names no cause.
 */
export type MethodChange =
  | { operation: 'add'; method: AddableMethod }
  | { operation: 'remove'; identityId: string; method: AddableMethod };

/**
 * What *Account access* says about the last change. `present` and `gone`: found so on the list, whoever did it. `kept`:
 * in doubt, and it may not be removed any more. `unconfirmed`: in doubt, and given up here.
 */
export type Outcome =
  | { kind: 'added' | 'already' | 'present' | 'removed' | 'gone' | 'kept'; method: AddableMethod }
  | { kind: 'changed' | 'unchanged' | 'unconfirmed' }
  | { kind: 'refused'; error: ErrorInfo };

export type ShownProof =
  | { status: 'loading' }
  | { status: 'ready'; value: ChangeProofStatus; reading?: true }
  | { status: 'failed'; error: ErrorInfo };

export interface Doubt {
  readonly change: MethodChange;
  /** Whether it removes the method of this session; null when the server does not name that one. */
  readonly ownSession: boolean | null;
}

export interface MethodsState extends ConfirmationState {
  page: 'list' | 'add' | 'control' | 'remove';
  change: MethodChange | null;
  /** Whether a provider can be asked here at all. */
  offer: 'loading' | 'open' | 'unavailable' | ErrorInfo;
  proof: ShownProof;
  /** The change that was sent: on its way, without an answer, or one that the next press may send again. */
  operation: 'sending' | 'unknown' | 'retry' | null;
  /** A change that was sent without an answer, until something tells what became of it. */
  doubt: Doubt | null;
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
  /** As in `Doubt`. */
  readonly ownSession: boolean | null;
  /** The methods known when it was begun: its answer has to agree with them. */
  readonly known: readonly LinkedMethodView[];
  sentAt: number;
  state: 'sending' | 'unknown' | 'retry';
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
  const store = createStore<MethodsState>({ ...NOTHING_BEGUN, offer: 'loading', outcome: null, doubt: null });
  const state = store.get;
  const update = (patch: Partial<MethodsState>) => store.set({ ...state(), ...patch });
  /** The session ended or changed. */
  let closed = false;
  /** *Account access* is on screen. */
  let open = false;
  /** The order of requests: a list read before a change was sent says nothing about it. */
  let tick = 0;
  let operation: Operation | null = null;
  /** The sendings of the change in doubt that have no answer yet: one for each confirmation it was sent with. */
  let unanswered: readonly Operation[] = [];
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

  const inDoubt = (change: MethodChange) => {
    const { doubt } = state();
    return doubt !== null && sameChange(named(doubt.change), named(change));
  };
  /** What the end of the session would mean, should the server refuse it from now on. */
  const expectEnd = () => {
    const { doubt } = state();
    input.session?.expect(doubt && doubt.ownSession !== false ? 'removalUnknown' : null);
  };

  /** Back on *Account access*, with what is to be said there. Of the change only a doubt that nothing settled is kept. */
  function finish(outcome: Outcome | null) {
    operation = null;
    confirmation.leave();
    proofRead += 1;
    const unsettled = outcome === null || outcome.kind === 'unconfirmed' || outcome.kind === 'kept';
    // A code already sent still serves the change it was asked for.
    update({ ...NOTHING_BEGUN, code: state().code, outcome, doubt: unsettled ? state().doubt : null });
    expectEnd();
  }

  /**
   * What a list says about the change that is open, or else about one in doubt: whether that ends it here. It is there,
   * it is gone, or its method may not be removed any more. That a change is not on the list ends nothing.
   */
  function judge(view: AccountAccessView): boolean {
    const { change, doubt, page } = state();
    const asked = change ?? (page === 'list' ? doubt?.change : null);
    if (!asked) return false;
    const { method } = asked;
    if (asked.operation === 'add') {
      if (!view.methods.some((entry) => entry.method === method)) return false;
      finish({ kind: inDoubt(asked) ? 'present' : 'already', method });
      return true;
    }
    const target = view.methods.find(({ id }) => id === asked.identityId);
    if (!target) finish({ kind: 'gone', method });
    else if (!change) return false;
    else if (target.method !== method) finish({ kind: 'changed' });
    else if (keptBecause(view, target))
      finish(inDoubt(asked) ? { kind: 'kept', method } : { kind: 'changed' });
    else return false;
    return true;
  }
  /** The same by the list on screen, which may have been read while the change was on its way. */
  const judgeShown = () => {
    const shown = access.getState();
    return isUpToDate(shown) && judge(shown.value);
  };

  /** Read the methods. Sends no change. */
  async function read() {
    tick += 1;
    const asked = tick;
    const view = await access.read();
    if (closed || !open || !view) return;
    const sent = operation;
    if (!sent) {
      // The session was not refused: what might have been said about its end is over, unless it can still come.
      expectEnd();
      return void judge(view);
    }
    if (sent.state === 'sending' || asked < sent.sentAt || judge(view) || sent.state !== 'unknown') return;
    // Not made as far as the list goes, which may be too early: the doubt stays, and the customer decides.
    sent.state = 'retry';
    update({ operation: 'retry', error: null });
    void readProof();
  }

  async function send(sent: Operation) {
    if (closed || (operation && operation !== sent) || (operation === sent && sent.state !== 'retry')) return;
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
        const { identity, alreadyLinked } = answer;
        if (![sent.known, shownMethods()].every((methods) => agreesWith(methods, identity))) throw UNUSABLE;
        if (closed) return;
        access.linked(identity);
        // Linked before, after a doubt: that was this change, sent the first time.
        finish({ kind: alreadyLinked && !inDoubt(change) ? 'already' : 'added', method: change.method });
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
    const { change, ownSession } = sent;
    const error = errorInfo(failure);
    const result = operationOutcome(failure);
    if (result === 'unknown') {
      sent.state = 'unknown';
      unanswered = [...(inDoubt(change) ? unanswered : []).filter((other) => other !== sent), sent];
      update({ operation: 'unknown', doubt: { change, ownSession } });
      if (open) void read();
      return;
    }
    // The server judged the same operation and refused it: that also answers for the first time it was sent. An
    // addition with another confirmation is not the same one.
    if (inDoubt(change) && operationEnds(result, true)) {
      unanswered = unanswered.filter((other) => other !== sent);
      if (change.operation === 'remove' || unanswered.length === 0) update({ doubt: null });
    }
    // A limit is met before the server looks at what was sent: the same operation serves the next press.
    if (isLimited(failure) && open) {
      sent.state = 'retry';
      expectEnd();
      update({ operation: 'retry', error });
      return void judgeShown();
    }
    operation = null;
    expectEnd();
    // Nobody is waiting for it, and this time nothing was changed.
    if (!open) return finish(state().doubt && { kind: 'unconfirmed' });
    if (error.code === 'reauthentication_required') {
      update({ operation: null, expired: true, proof: { status: 'loading' } });
      return judgeShown() ? undefined : void readProof();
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
        finish({ kind: inDoubt(change) ? 'present' : 'already', method: change.method });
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

  const shownMethods = () => {
    const shown = access.getState();
    return shown.status === 'ready' ? shown.value.methods : [];
  };
  /** The method a removal is about, as the server showed it last. */
  function target(): LinkedMethodView | null {
    const { change } = state();
    if (change?.operation !== 'remove') return null;
    return (
      shownMethods().find(({ id, method }) => id === change.identityId && method === change.method) ?? null
    );
  }
  /** Whether the open question may be answered with yes: confirmed, and by an up-to-date list still removable. */
  function mayRemove(): boolean {
    const shown = access.getState();
    const wanted = target();
    return wanted !== null && allowed() && isUpToDate(shown) && !keptBecause(shown.value, wanted);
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

  const held = () => operation !== null && operation.state !== 'retry';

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
      } else if (state().doubt && state().page !== 'list') finish({ kind: 'unconfirmed' });
      else {
        // On the list a doubt was said, and the list read next speaks for itself.
        update({ doubt: null });
        finish(null);
      }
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
    /** Whether the change that is open was sent before, and nobody knows what became of it. */
    doubted() {
      const { change } = state();
      return change !== null && inDoubt(change);
    },
    target,
    mayRemove,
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
      if (access.getState().status !== 'ready') return [];
      const has = (wanted: ProofMethod) => shownMethods().some(({ method }) => method === wanted);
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
        known: shownMethods(),
        sentAt: 0,
        state: 'retry',
      });
    },
    /** The same operation again, by a press of the customer: only on methods that are up to date. */
    sendAgain(): Promise<void> {
      if (operation?.state !== 'retry') return Promise.resolve();
      if (operation.change.operation === 'remove') return flow.remove();
      return isUpToDate(access.getState()) ? send(operation) : Promise.resolve();
    },
    /** The answer to the question, for exactly the method it names. */
    remove(): Promise<void> {
      const { change, page } = state();
      const wanted = target();
      if (page !== 'remove' || change?.operation !== 'remove' || held() || !wanted || !mayRemove())
        return Promise.resolve();
      return send(
        operation ?? { change, ownSession: wanted.current, known: shownMethods(), sentAt: 0, state: 'retry' },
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
    /** To *Account access* again. Nothing was changed, unless a change is in doubt. */
    cancel() {
      const { change, doubt } = state();
      if (!held()) finish(doubt ? { kind: 'unconfirmed' } : change && { kind: 'unchanged' });
    },
  };
  return flow;
}
