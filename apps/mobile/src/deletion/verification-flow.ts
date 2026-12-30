import {
  isDeletionChallenge,
  isProofFrom,
  isProved,
  type EligibleMethod,
  type ProofMethod,
} from '@tornaki/domain/rewards';
import { toAsciiDigits, type Locale } from '@tornaki/i18n';
import type { CheckoutCall } from '../checkout-flow';
import { isCurrent, type ShownDeletion } from '../customer-flow';
import { errorInfo, operationOutcome, UNUSABLE, type ErrorInfo } from '../error-info';
import { readClocks, type ClockReading } from '../clocks';
import { REQUEST_MS, withDeadline } from '../request-deadline';
import {
  isLimited,
  readChallenge,
  standingAfterCheck,
  standingAfterResend,
  type Challenge,
  type CodeStanding,
} from '../sign-in/challenge';
import { waitAfterCode, waitAfterRefusal, waitLeft, type Wait } from '../sign-in/resend-wait';
import { createStore } from '../store';
import { createProviders, type Person, type Provider } from './providers';

/**
 * The way through the pages of a deletion request, and the proof of identity on it (owner decision 75; docs/decisions/
 * 0005, section 9), free of React Native. The status of the request, and the sending of it, belong to the customer's
 * flow: nothing here can send one.
 *
 * - The server says which methods count, sends its code to the number it holds, and judges every proof. The app never
 *   names a number. A code is forgotten once it was used or its page was left, and so is what a provider answered:
 *   until the server has judged it, trying again presents the same confirmation, never one more (C4.2-01).
 * - A proof whose answer is lost is not given again by itself. The status is read: when it shows a proof that counts,
 *   the way goes on; otherwise the customer tries again.
 * - An answer that comes after its page was left changes no page. The status is read all the same, because a proof
 *   may have been accepted.
 */
export interface OpenCode {
  challenge: Challenge;
  standing: CodeStanding;
  wait: Wait | null;
  digits: string;
}

export interface VerificationState {
  /** How far the customer went. `submit` without a proof that counts shows the choice again: it has expired. */
  page: 'start' | 'verify' | 'submit';
  /** What *Verify it's you* shows: the choice, the code, or the people of the local provider. */
  view: 'methods' | 'code' | 'people';
  code: OpenCode | null;
  people: Person[];
  /** The action on its way. */
  busy: ProofMethod | 'check' | 'resend' | null;
  error: ErrorInfo | null;
  /** The customer turned back before confirming. */
  cancelled: boolean;
}

const PROOF = '/v1/me/deletion-request/proof';

export type VerificationFlow = ReturnType<typeof createVerificationFlow>;

export function createVerificationFlow(input: {
  call: CheckoutCall;
  status: { shown: () => ShownDeletion; read: () => Promise<void> };
  clocks?: () => ClockReading;
  deadlineMs?: number;
}) {
  const call = withDeadline(input.call, () => input.deadlineMs ?? REQUEST_MS);
  const clocks = input.clocks ?? readClocks;
  const providers = createProviders(call);
  const store = createStore<VerificationState>({
    page: 'start',
    view: 'methods',
    code: null,
    people: [],
    busy: null,
    error: null,
    cancelled: false,
  });
  const state = store.get;
  const update = (patch: Partial<VerificationState>) => store.set({ ...state(), ...patch });
  /** Incremented whenever a page is left: what was begun before changes nothing shown after. */
  let visit = 0;

  /** What a provider answered for this person, until the server has judged it. In memory only. */
  let unjudged: { person: string; credential: string } | null = null;

  /** The methods the server named last. They only tell whether an answer fits; the server decides what counts. */
  const eligible = (): readonly EligibleMethod[] => {
    const shown = input.status.shown();
    return (shown.status === 'ready' && shown.value.verification?.methods) || [];
  };

  /** The server's own word, up to date, that the request may be sent. */
  const proved = () => {
    const shown = input.status.shown();
    return isCurrent(shown) && isProved(shown.value);
  };

  /** One action at a time; its failure is kept as a code, not as text. */
  async function run(
    busy: NonNullable<VerificationState['busy']>,
    action: (here: () => boolean) => Promise<void>,
  ) {
    if (state().busy) return;
    const at = visit;
    const here = () => at === visit;
    update({ busy, error: null, cancelled: false });
    try {
      await action(here);
    } catch (failure) {
      if (here()) update({ error: errorInfo(failure) });
    } finally {
      if (here()) update({ busy: null });
    }
  }

  function leave(patch: Partial<VerificationState>) {
    visit += 1;
    unjudged = null;
    const { code } = state();
    update({ people: [], busy: null, error: null, code: code && { ...code, digits: '' }, ...patch });
  }

  /** To the question itself. Without a proof that counts, its page asks to confirm again. */
  const goOn = () => {
    unjudged = null;
    update({ page: 'submit', view: 'methods', code: null, people: [] });
  };

  /** Give the server a proof. Success leads on to the question, and sends nothing. */
  const prove = (busy: 'check' | Provider, path: string, body: unknown, judged = () => {}) =>
    run(busy, async (here) => {
      try {
        const answer = await call<unknown>('POST', path, undefined, body);
        if (!isProofFrom(answer, busy === 'check' ? 'phone' : busy, eligible())) throw UNUSABLE;
        judged();
      } catch (failure) {
        const { code } = errorInfo(failure);
        // A limit is met before the server looks at what was presented.
        if (operationOutcome(failure) !== 'unknown' && !isLimited(failure)) judged();
        const standing = standingAfterCheck(code);
        // Accepted without the app hearing of it, or the methods of the account changed: the server knows.
        if (
          operationOutcome(failure) === 'unknown' ||
          standing === 'expired' ||
          code === 'identity_not_linked'
        ) {
          await input.status.read();
          if (here() && proved()) return goOn();
        }
        const { code: open } = state();
        if (here() && busy === 'check' && open)
          update({ code: { ...open, standing, digits: standing === 'open' ? open.digits : '' } });
        throw failure;
      }
      await input.status.read();
      if (here()) goOn();
    });

  /** Ask for a code to the account's own number; the server chooses it. */
  async function requestCode(locale: Locale, replaced: Challenge | null): Promise<OpenCode> {
    const sent = clocks();
    const answer = await call<unknown>('POST', `${PROOF}/phone`, undefined, { locale });
    if (!isDeletionChallenge(answer)) throw UNUSABLE;
    if (!eligible().some((entry) => entry.method === 'phone' && entry.maskedPhone === answer.maskedPhone)) {
      // Not the number the customer chose. It may have changed since: the status names the one that counts.
      await input.status.read();
      throw UNUSABLE;
    }
    const challenge = readChallenge(answer, replaced);
    const wait = waitAfterCode(challenge.resendAvailableAt, sent, clocks());
    return { challenge, standing: 'open', wait, digits: '' };
  }

  const flow = {
    getState: store.get,
    subscribe: store.subscribe,
    /** From *Delete account*: to the question when the server needs no proof, otherwise to the proof. */
    begin() {
      if (!isCurrent(input.status.shown())) return;
      leave({ page: proved() ? 'submit' : 'verify', view: 'methods', cancelled: false });
    },
    /** `locale` is the language of the WhatsApp message. */
    choose(method: ProofMethod, locale: Locale) {
      if (method !== 'phone') return flow.openProvider(method);
      const { code } = state();
      // The code just sent still serves, and the server would send no other yet.
      if (code?.standing === 'open' && waitLeft(code.wait, clocks()) > 0) {
        if (!state().busy) update({ view: 'code', error: null, cancelled: false });
        return Promise.resolve();
      }
      return run('phone', async (here) => {
        const opened = await requestCode(locale, null);
        if (here()) update({ view: 'code', code: opened });
      });
    },
    openProvider(method: Provider) {
      return run(method, async (here) => {
        const people = await providers.people(method);
        if (here()) update({ view: 'people', people });
      });
    },
    /** What the provider answered goes to the server's proof only, never to a sign-in. */
    confirmAs(person: Person) {
      if (state().busy) return Promise.resolve();
      if (unjudged?.person !== person.id)
        unjudged = { person: person.id, credential: providers.confirm(person) };
      const presented = unjudged;
      return prove(person.method, PROOF, { credential: presented.credential }, () => {
        if (unjudged === presented) unjudged = null;
      });
    },
    /** For the open code only, and not while a request is pending. */
    setDigits(value: string) {
      const { code, busy } = state();
      if (!code || busy || code.standing !== 'open') return;
      update({ code: { ...code, digits: toAsciiDigits(value).replace(/\D/g, '').slice(0, 6) } });
    },
    checkCode() {
      const { code } = state();
      if (code?.standing !== 'open' || code.digits.length !== 6) return Promise.resolve();
      const { challengeId } = code.challenge;
      return prove('check', `${PROOF}/phone/verify`, { challengeId, code: code.digits });
    },
    /** Another code, only when the customer asks; the rules are those of the sign-in (owner decision 70, D7). */
    resend(locale: Locale) {
      const { code } = state();
      if (!code || waitLeft(code.wait, clocks()) > 0) return Promise.resolve();
      return run('resend', async (here) => {
        const sent = clocks();
        try {
          const opened = await requestCode(locale, code.challenge);
          if (here()) update({ code: opened });
        } catch (failure) {
          if (!here()) return;
          const standing = standingAfterResend(failure, code.standing);
          const seconds = (failure as { retryAfterSeconds?: unknown }).retryAfterSeconds;
          const wait = waitAfterRefusal(seconds, seconds === undefined ? sent : clocks());
          update({ code: { ...code, standing, wait, digits: standing === 'open' ? code.digits : '' } });
          throw isLimited(failure) ? { code: 'resend_limited' } : failure;
        }
      });
    },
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
