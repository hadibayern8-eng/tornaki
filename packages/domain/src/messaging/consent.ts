/**
 * Brand marketing consent and mutes (owner decision 61, D7 to D10; business-flow revision R29;
 * docs/decisions/0022, sections 5 and 5.1; docs/product/notifications.md). Pure rules: the API applies them
 * under the customer's anchor lock, and the checkpoint 5 dispatch engine will apply `marketingPermission`
 * at authorization and at every lease.
 *
 * - Consent is explicit, per brand, off by default, and only the customer changes it. Explicitly opting in
 *   to a brand's marketing is following it for marketing; there is no separate follow state (D7).
 * - Nothing else grants it: membership, enrollment, purchases, QR claims, discovery, location or
 *   notification permission, or installing the app (D8). No code path outside the consent command writes
 *   it (verified by MSG-02).
 * - A brand mute and a program mute suppress marketing without touching consent; unmuting never creates
 *   consent, and granting consent never lifts a mute.
 * - Transactional communication never passes through these rules (D10).
 */

/** The approved marketing delivery channels (D9). Email, WhatsApp and SMS marketing are not authorized. */
export const MARKETING_CHANNELS = ['push', 'in_app_list'] as const;
export type MarketingChannel = (typeof MARKETING_CHANNELS)[number];

/** Where a consent change was made. Only `settings` exists before discovery (checkpoint 4). */
export const CONSENT_SURFACES = ['brand_page', 'after_enrollment', 'claim_result', 'settings'] as const;
export type ConsentSurface = (typeof CONSENT_SURFACES)[number];
/** The surfaces a customer can use in checkpoint 3. */
export const CHECKPOINT3_CONSENT_SURFACES = ['settings'] as const;

export type ConsentChange = 'grant' | 'withdraw' | 'unchanged';

/**
 * What an explicit desired-state command does: the customer says "on" or "off", never "toggle", so a retry
 * of an uncertain request can never send the opposite instruction. An unchanged state records nothing.
 * A missing preference is "not consented".
 */
export function consentChange(current: { consented: boolean } | null, desired: boolean): ConsentChange {
  const consented = current?.consented ?? false;
  if (consented === desired) return 'unchanged';
  return desired ? 'grant' : 'withdraw';
}

export type WordingStatus = 'synthetic_v0' | 'approved';

/**
 * Whether a consent wording may be shown and recorded in an environment. Synthetic wording exists only for
 * local development and tests and is refused everywhere else, so it can never become production legal
 * wording; approved wording waits for P06-D19.
 */
export function wordingUsable(
  legalStatus: WordingStatus,
  environment: 'local' | 'test' | 'staging' | 'production' | string,
): boolean {
  if (legalStatus === 'approved') return true;
  return environment === 'local' || environment === 'test';
}

export type MarketingRefusal = 'no_consent' | 'brand_muted' | 'program_muted';

/**
 * The customer's own marketing permission for one source (0022, section 5.1: consent, brand mute and
 * program mute, each checked independently). Null means permitted by the customer; the engine still checks
 * the device (OS permission, an attached binding with an active session), the audience, the plan and
 * subscription, quiet hours and the allowances. A missing preference is no consent.
 */
export function marketingPermission(input: {
  preference: { consented: boolean; brandMuted: boolean } | null;
  /** The program the message is about, if any, and whether the customer muted it. */
  programMuted?: boolean;
}): MarketingRefusal | null {
  if (!input.preference?.consented) return 'no_consent';
  if (input.preference.brandMuted) return 'brand_muted';
  if (input.programMuted) return 'program_muted';
  return null;
}
