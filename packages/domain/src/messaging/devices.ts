/**
 * Device registration (owner decision 58, P06-02; decision 61, D11; docs/decisions/0022, section 7.9). Pure:
 * the API calls `registrationOutcome` with the bindings it has locked under the customers' anchors and
 * applies the answer in the same transaction.
 *
 * Identities: the customer, the installation (a random identifier the app creates; never a hardware,
 * advertising or telephone identifier, and never a credential), the binding (one installation signed into
 * one customer through one session; all three fixed for its life), the provider token and its generation.
 *
 * Order: the app numbers its registrations per installation (`registrationSequence`). The installation's
 * highest stored number is its high-water mark across every binding it ever had, so a delayed or replayed
 * registration from an earlier account or session can never change, create or reattach anything.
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

export type RegistrationOutcome =
  /** Older than what the installation already stored (or equal with other contents): nothing changes. */
  | { kind: 'stale' }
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
 * @param highWaterMark the highest registration sequence stored for the installation on any binding,
 *   attached or detached; null if the installation was never seen.
 * @param attached the installation's attached binding, if any (at most one, by the unique key).
 */
export function registrationOutcome(input: {
  customerId: string;
  sessionId: string;
  registrationSequence: number;
  content: RegistrationContent;
  highWaterMark: number | null;
  attached: AttachedBinding | null;
}): RegistrationOutcome {
  const { attached, highWaterMark } = input;
  if (highWaterMark !== null && input.registrationSequence < highWaterMark) return { kind: 'stale' };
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
    return { kind: 'stale' };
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
