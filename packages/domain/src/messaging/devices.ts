/**
 * Device registration (owner decision 58, P06-02; decision 61, D11; docs/decisions/0022, section 7.9). Pure:
 * the API calls `registrationOutcome` with the bindings it has locked under the customers' anchors and
 * applies the answer in the same transaction.
 *
 * Identities: the customer, the installation (a random identifier the app creates; never a hardware,
 * advertising or telephone identifier, and never a credential), the binding (one installation signed into
 * one customer through one session; all three fixed for its life), the provider token and its generation.
 *
 * Ownership (owner decision 62, P06-10; decision 62A, P06-13): one app holds one session at a time, so the owner
 * of an installation, and of a push token, only moves forward in the order in which sessions began, by the
 * server's clock. A session that began before another one recorded for the installation or the token, even
 * one that has let it go (sign-out, removal, a replaced token), is superseded: it can change, create or
 * reattach nothing with it, whatever sequence it sends. A newer session always can: no token is barred. The
 * app's number (`registrationSequence`) only orders the requests of sessions that may still register; a higher
 * number is never proof of ownership.
 *
 * Both rest on stored bindings and on the record of replaced tokens. Housekeeping deletes a detached binding
 * after 30 days, a session's bindings with the session, 30 days after it ended, and a replaced token's record
 * at the absolute end of the session that held it. That is never earlier than the absolute lifetime of every
 * session that began before it, so no older session is left that could use the gap (0022, section 7.9).
 */

export interface RegistrationContent {
  platform: 'android' | 'ios';
  /** SHA-256 of the token, or null without one. The token itself never reaches this rule. */
  tokenDigest: string | null;
  osPermission: 'granted' | 'denied' | 'unknown' | 'unavailable';
  /** The zone as reported (validated separately); null when none was sent. */
  timeZone: string | null;
  language: 'en' | 'ar' | null;
  appVersion: string;
}

export interface AttachedBinding {
  id: string;
  customerId: string;
  sessionId: string;
  registrationSequence: number;
  content: RegistrationContent;
}

/** Another session recorded for the installation or for the request's push token, now or earlier. */
export interface RecordedSession {
  customerId: string;
  /** When the session began, by the server's clock, in milliseconds. */
  startedAt: number;
}

/**
 * Why a registration changed nothing. `superseded`: a session that began later owns, or owned, this
 * installation or token; the app stops registering for this session. `sequence_behind`: this session may
 * still register, but its number is not above the installation's highest one; the app continues above it.
 */
export type StaleReason = 'superseded' | 'sequence_behind';

export type RegistrationOutcome =
  | { kind: 'stale'; reason: StaleReason }
  /** The same sequence and contents already applied: nothing changes, the stored binding is the answer. */
  | { kind: 'replay'; bindingId: string }
  /** Same installation, customer and session: the binding is updated in place. */
  | { kind: 'update'; bindingId: string; tokenChanged: boolean }
  /** A new binding; an attached binding of this installation (if any) is detached first, with the reason. */
  | {
      kind: 'attach';
      detach: { bindingId: string; reason: 'installation_reassigned' | 'session_replaced' } | null;
    };

/**
 * Whether a request's contents are what the stored binding already holds. A request without a (valid) zone or
 * language leaves the stored one, so it matches whatever is stored there.
 */
function sameContent(stored: RegistrationContent, request: RegistrationContent): boolean {
  return (
    stored.platform === request.platform &&
    stored.tokenDigest === request.tokenDigest &&
    stored.osPermission === request.osPermission &&
    (request.timeZone === null || stored.timeZone === request.timeZone) &&
    (request.language === null || stored.language === request.language) &&
    stored.appVersion === request.appVersion
  );
}

/**
 * What one registration does to its installation's bindings.
 *
 * @param startedAt when the acting session began (server time, milliseconds).
 * @param others every other session recorded for the installation or for the request's token on any
 *   installation, whether or not it still holds them. Two sessions of different customers that began at the
 *   same instant have no order: the one already recorded keeps the installation or token.
 * @param highWaterMark the highest registration sequence on the installation's stored bindings, attached or
 *   detached; null if none is stored.
 * @param attached the installation's attached binding, if any (at most one, by the unique key).
 */
export function registrationOutcome(input: {
  customerId: string;
  sessionId: string;
  startedAt: number;
  others: readonly RecordedSession[];
  registrationSequence: number;
  content: RegistrationContent;
  highWaterMark: number | null;
  attached: AttachedBinding | null;
}): RegistrationOutcome {
  const { attached, highWaterMark } = input;
  if (
    input.others.some(
      (other) =>
        other.startedAt > input.startedAt ||
        (other.startedAt === input.startedAt && other.customerId !== input.customerId),
    )
  )
    return { kind: 'stale', reason: 'superseded' };
  if (highWaterMark !== null && input.registrationSequence < highWaterMark)
    return { kind: 'stale', reason: 'sequence_behind' };
  if (highWaterMark !== null && input.registrationSequence === highWaterMark) {
    // The same request again (a lost answer or a resend) is a replay of what it already did, but only on the
    // binding it created or updated: same customer, session and contents.
    if (
      attached &&
      attached.registrationSequence === input.registrationSequence &&
      attached.customerId === input.customerId &&
      attached.sessionId === input.sessionId &&
      sameContent(attached.content, input.content)
    )
      return { kind: 'replay', bindingId: attached.id };
    return { kind: 'stale', reason: 'sequence_behind' };
  }
  if (!attached) return { kind: 'attach', detach: null };
  if (attached.customerId !== input.customerId)
    return { kind: 'attach', detach: { bindingId: attached.id, reason: 'installation_reassigned' } };
  if (attached.sessionId !== input.sessionId)
    return { kind: 'attach', detach: { bindingId: attached.id, reason: 'session_replaced' } };
  return {
    kind: 'update',
    bindingId: attached.id,
    tokenChanged: attached.content.tokenDigest !== input.content.tokenDigest,
  };
}

/** The token generation after a change: +1 exactly when the stored token value changes, never otherwise. */
export function nextTokenGeneration(current: number, tokenChanged: boolean): number {
  return tokenChanged ? current + 1 : current;
}

/** The token state a registration leaves: none without a token, active for a new or unchanged active one. */
export function tokenStateAfter(input: {
  previous: 'none' | 'active' | 'invalid' | null;
  tokenChanged: boolean;
  hasToken: boolean;
}): 'none' | 'active' | 'invalid' {
  if (!input.hasToken) return 'none';
  // An invalid token stays invalid until the app reports a different one: it is never used again.
  if (!input.tokenChanged && input.previous === 'invalid') return 'invalid';
  return 'active';
}

/**
 * Whether a binding could carry marketing at all (the checkpoint 5 engine rechecks it at every lease):
 * attached, its session usable, and an active token with OS permission granted, or `unknown` with a token
 * (0022, section 5.1). `unavailable` (no notification capability in this build) and `denied` never qualify.
 */
export function bindingDeliverable(input: {
  attached: boolean;
  sessionActive: boolean;
  tokenState: 'none' | 'active' | 'invalid';
  osPermission: 'granted' | 'denied' | 'unknown' | 'unavailable';
}): boolean {
  if (!input.attached || !input.sessionActive || input.tokenState !== 'active') return false;
  return input.osPermission === 'granted' || input.osPermission === 'unknown';
}
