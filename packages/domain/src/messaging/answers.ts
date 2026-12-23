/**
 * Validation of the preference API's answers before a client shows them as confirmed (owner decision 61,
 * section 13 of the assignment; the decision 53 lesson, P05-16): an empty, cut-off or malformed body, or one
 * about another brand, program or installation, is not a confirmation. A command's answer is accepted only
 * if it names the requested record and shows the requested state. Shared by the web and the app.
 */

export interface BrandPreferenceView {
  brandId: string;
  brandName: string;
  consented: boolean;
  consentedAt: string | null;
  brandMuted: boolean;
}

export interface ProgramPreferenceView {
  programId: string;
  brandId: string;
  name: string;
  muted: boolean;
}

export interface MarketingWordingView {
  id: string;
  language: 'en' | 'ar';
  version: number;
  body: string;
  legalStatus: 'synthetic_v0' | 'approved';
}

export interface MarketingPageView {
  brands: (BrandPreferenceView & { programs: ProgramPreferenceView[] })[];
  wordings: MarketingWordingView[];
  /** False when no wording may be used here (none approved outside local and test): consent cannot be changed. */
  consentAvailable: boolean;
  channels: string[];
  nextCursor: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const isInstant = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isText = (value: unknown, max = 500): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

export function isBrandPreference(value: unknown): value is BrandPreferenceView {
  if (!isObject(value)) return false;
  return (
    isUuid(value.brandId) &&
    isText(value.brandName, 200) &&
    typeof value.consented === 'boolean' &&
    (value.consented ? isInstant(value.consentedAt) : value.consentedAt === null) &&
    typeof value.brandMuted === 'boolean'
  );
}

export function isProgramPreference(value: unknown): value is ProgramPreferenceView {
  if (!isObject(value)) return false;
  return (
    isUuid(value.programId) &&
    isUuid(value.brandId) &&
    isText(value.name, 200) &&
    typeof value.muted === 'boolean'
  );
}

function isWording(value: unknown): value is MarketingWordingView {
  if (!isObject(value)) return false;
  return (
    isUuid(value.id) &&
    (value.language === 'en' || value.language === 'ar') &&
    Number.isInteger(value.version) &&
    isText(value.body, 2000) &&
    (value.legalStatus === 'synthetic_v0' || value.legalStatus === 'approved')
  );
}

/** One page of `GET /v1/me/marketing`: every brand complete, its programs its own, no brand twice. */
export function isMarketingPage(value: unknown): value is MarketingPageView {
  if (!isObject(value) || !Array.isArray(value.brands) || !Array.isArray(value.wordings)) return false;
  if (typeof value.consentAvailable !== 'boolean' || !Array.isArray(value.channels)) return false;
  if (!(value.nextCursor === null || isText(value.nextCursor, 200))) return false;
  if (!value.wordings.every(isWording)) return false;
  const seen = new Set<string>();
  for (const brand of value.brands as unknown[]) {
    if (!isBrandPreference(brand)) return false;
    const programs = (brand as unknown as { programs?: unknown }).programs;
    if (!Array.isArray(programs) || seen.has(brand.brandId)) return false;
    seen.add(brand.brandId);
    for (const program of programs)
      if (!isProgramPreference(program) || program.brandId !== brand.brandId) return false;
  }
  return true;
}

/** The answer to `POST …/brands/{brandId}/marketing-consent {granted}`: this brand, in the requested state. */
export function isConsentAnswer(value: unknown, brandId: string, granted: boolean): boolean {
  return (
    isObject(value) &&
    isBrandPreference(value.brand) &&
    value.brand.brandId === brandId &&
    value.brand.consented === granted &&
    typeof value.changed === 'boolean'
  );
}

/** The answer to `POST …/brands/{brandId}/mute {muted}`. */
export function isBrandMuteAnswer(value: unknown, brandId: string, muted: boolean): boolean {
  return (
    isObject(value) &&
    isBrandPreference(value.brand) &&
    value.brand.brandId === brandId &&
    value.brand.brandMuted === muted &&
    typeof value.changed === 'boolean'
  );
}

/** The answer to `POST …/programs/{programId}/mute {muted}`. */
export function isProgramMuteAnswer(value: unknown, programId: string, muted: boolean): boolean {
  return (
    isObject(value) &&
    isProgramPreference(value.program) &&
    value.program.programId === programId &&
    value.program.muted === muted &&
    typeof value.changed === 'boolean'
  );
}

/**
 * One explicit desired-state preference command, as both clients send it (section 13 of the assignment). It is
 * never a toggle: a retry of an uncertain command sends the same desired state, so it can never become the
 * opposite instruction. `applied` reconciles it with an authoritative read.
 */
export type PreferenceCommand =
  | { kind: 'consent'; brandId: string; brandName: string; granted: boolean; wordingId: string }
  | { kind: 'brandMute'; brandId: string; brandName: string; muted: boolean }
  | { kind: 'programMute'; programId: string; programName: string; brandId: string; muted: boolean };

export function preferenceRequest(command: PreferenceCommand): {
  path: string;
  body: Record<string, unknown>;
} {
  switch (command.kind) {
    case 'consent':
      return {
        path: `/v1/me/brands/${command.brandId}/marketing-consent`,
        body: { granted: command.granted, wordingId: command.wordingId, surface: 'settings' },
      };
    case 'brandMute':
      return { path: `/v1/me/brands/${command.brandId}/mute`, body: { muted: command.muted } };
    case 'programMute':
      return { path: `/v1/me/programs/${command.programId}/mute`, body: { muted: command.muted } };
  }
}

/** Whether an answer confirms this command (the requested record, in the requested state). */
export function preferenceAccepted(command: PreferenceCommand, value: unknown): boolean {
  switch (command.kind) {
    case 'consent':
      return isConsentAnswer(value, command.brandId, command.granted);
    case 'brandMute':
      return isBrandMuteAnswer(value, command.brandId, command.muted);
    case 'programMute':
      return isProgramMuteAnswer(value, command.programId, command.muted);
  }
}

/**
 * Whether an authoritative read shows the command's desired state: true or false, or null when the read does
 * not contain the record (it is then neither confirmed nor refuted).
 */
export function preferenceApplied(
  command: PreferenceCommand,
  brands: MarketingPageView['brands'],
): boolean | null {
  const brand = brands.find((candidate) => candidate.brandId === command.brandId);
  if (!brand) return null;
  if (command.kind === 'consent') return brand.consented === command.granted;
  if (command.kind === 'brandMute') return brand.brandMuted === command.muted;
  const program = brand.programs.find((candidate) => candidate.programId === command.programId);
  return program ? program.muted === command.muted : null;
}

export interface DeviceAnswer {
  installationId: string;
  stale: boolean;
  registrationSequence: number;
  zone: 'accepted' | 'invalid' | 'absent' | 'ignored';
}

/** The answer to `POST /v1/me/devices`: this installation, the sequence sent or a newer one stored. */
export function isDeviceAnswer(
  value: unknown,
  installationId: string,
  sequence: number,
): value is DeviceAnswer {
  if (!isObject(value)) return false;
  return (
    value.installationId === installationId &&
    typeof value.stale === 'boolean' &&
    Number.isSafeInteger(value.registrationSequence) &&
    (value.stale
      ? (value.registrationSequence as number) >= sequence
      : value.registrationSequence === sequence) &&
    (value.zone === 'accepted' ||
      value.zone === 'invalid' ||
      value.zone === 'absent' ||
      value.zone === 'ignored') &&
    !('pushToken' in value)
  );
}
