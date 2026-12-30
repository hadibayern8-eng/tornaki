import { isDeletionChallenge, type EligibleMethod, type ProofMethod } from '@tornaki/domain/rewards';
import { toAsciiDigits, type Locale } from '@tornaki/i18n';
import type { CheckoutCall } from '../checkout-flow';
import type { ClockReading } from '../clocks';
import { errorInfo, operationOutcome, UNUSABLE, type ErrorInfo } from '../error-info';
import {
  isLimited,
  readChallenge,
  standingAfterCheck,
  standingAfterResend,
  type Challenge,
  type CodeStanding,
} from '../sign-in/challenge';
import { waitAfterCode, waitAfterRefusal, waitLeft, type Wait } from '../sign-in/resend-wait';
import type { Person, Provider, Providers } from './providers';

/**
 * Confirming who you are with a sign-in method of the account, for one purpose, inside the running session (owner
 * decisions 75 and 78; docs/decisions/0005, sections 9 and 10), free of React Native. Shared by the deletion request
 * and the changes of the sign-in methods. Each brings its own addresses, its own check of the answer and its own
 * status, so a proof for one is never taken for the other.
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

export interface ConfirmationState {
  /** What is shown: the choice, the code, or the people of the local provider. */
  view: 'methods' | 'code' | 'people';
  code: OpenCode | null;
  people: Person[];
  /** The action on its way. */
  busy: ProofMethod | 'check' | 'resend' | null;
  error: ErrorInfo | null;
}

export const NOTHING_CONFIRMED: ConfirmationState = {
  view: 'methods',
  code: null,
  people: [],
  busy: null,
  error: null,
};

export interface ConfirmationPurpose {
  /** Where its proofs are given; `/phone` and `/phone/verify` below it are for a code. */
  path: string;
  /** What is confirmed, sent with a credential and with the request for a code. */
  about: () => object;
  /** The methods the server named last. They only tell whether an answer fits; the server decides what counts. */
  eligible: () => readonly EligibleMethod[];
  accepts: (answer: unknown, asked: ProofMethod) => boolean;
  /** Ask the server what stands. */
  read: () => Promise<unknown>;
  /** The server's own word, up to date, that the customer may go on. */
  proved: () => boolean;
  /** Confirmed: on to what it was for. */
  onProved: () => void;
}

export type Confirmation = ReturnType<typeof createConfirmation>;

export function createConfirmation(input: {
  /** With its deadline. */
  call: CheckoutCall;
  clocks: () => ClockReading;
  providers: Providers;
  purpose: ConfirmationPurpose;
  state: () => ConfirmationState;
  /** `begun`: another action starts, so what the pages said about the last one is over. */
  update: (patch: Partial<ConfirmationState>, begun?: true) => void;
}) {
  const { call, clocks, providers, purpose, state, update } = input;
  /** Incremented whenever a page is left: what was begun before changes nothing shown after. */
  let visit = 0;

  /** What a provider answered for this person, until the server has judged it. In memory only. */
  let unjudged: { person: string; credential: string } | null = null;

  /** One action at a time; its failure is kept as a code, not as text. */
  async function run(
    busy: NonNullable<ConfirmationState['busy']>,
    action: (here: () => boolean) => Promise<void>,
  ) {
    if (state().busy) return;
    const at = visit;
    const here = () => at === visit;
    update({ busy, error: null }, true);
    try {
      await action(here);
    } catch (failure) {
      if (here()) update({ error: errorInfo(failure) });
    } finally {
      if (here()) update({ busy: null });
    }
  }

  const goOn = () => {
    unjudged = null;
    update({ view: 'methods', code: null, people: [] });
    purpose.onProved();
  };

  /** Give the server a proof. Success leads on, and changes nothing else. */
  const prove = (busy: 'check' | Provider, path: string, body: unknown, judged = () => {}) =>
    run(busy, async (here) => {
      try {
        const answer = await call<unknown>('POST', path, undefined, body);
        if (!purpose.accepts(answer, busy === 'check' ? 'phone' : busy)) throw UNUSABLE;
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
          await purpose.read();
          if (here() && purpose.proved()) return goOn();
        }
        const { code: open } = state();
        if (here() && busy === 'check' && open)
          update({ code: { ...open, standing, digits: standing === 'open' ? open.digits : '' } });
        throw failure;
      }
      await purpose.read();
      if (here()) goOn();
    });

  /** Ask for a code to the account's own number; the server chooses it. */
  async function requestCode(locale: Locale, replaced: Challenge | null): Promise<OpenCode> {
    const sent = clocks();
    const answer = await call<unknown>('POST', `${purpose.path}/phone`, undefined, {
      ...purpose.about(),
      locale,
    });
    if (!isDeletionChallenge(answer)) throw UNUSABLE;
    const known = purpose.eligible();
    if (!known.some((entry) => entry.method === 'phone' && entry.maskedPhone === answer.maskedPhone)) {
      // Not the number the customer chose. It may have changed since: the status names the one that counts.
      await purpose.read();
      throw UNUSABLE;
    }
    const challenge = readChallenge(answer, replaced);
    const wait = waitAfterCode(challenge.resendAvailableAt, sent, clocks());
    return { challenge, standing: 'open', wait, digits: '' };
  }

  const confirmation = {
    run,
    /** The page is left, or another begins: what was presented and typed is forgotten. */
    leave(patch: Partial<ConfirmationState> = {}) {
      visit += 1;
      unjudged = null;
      const { code } = state();
      update({ people: [], busy: null, error: null, code: code && { ...code, digits: '' }, ...patch });
    },
    /** `locale` is the language of the WhatsApp message. */
    choose(method: ProofMethod, locale: Locale) {
      if (method !== 'phone') return confirmation.openProvider(method);
      const { code } = state();
      // The code just sent still serves, and the server would send no other yet.
      if (code?.standing === 'open' && waitLeft(code.wait, clocks()) > 0) {
        if (!state().busy) update({ view: 'code', error: null }, true);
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
      const body = { ...purpose.about(), credential: presented.credential };
      return prove(person.method, purpose.path, body, () => {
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
      return prove('check', `${purpose.path}/phone/verify`, { challengeId, code: code.digits });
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
  };
  return confirmation;
}
