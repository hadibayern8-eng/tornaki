import type {
  BrandPreferenceView,
  MarketingPageView,
  PreferenceCommand,
  ProgramPreferenceView,
} from './answers.js';

/**
 * What a preferences screen shows when several answers about the same brand arrive (owner decision 62,
 * P06-11). Pure and shared by the web and the app. The caller numbers its events in order: a list read when it
 * begins, a command's answer when it arrives. A command's answer is then never overwritten by a read that began
 * before it, and never covers a read that began after it. Consent and brand mute (one record on the server)
 * and each program's mute are kept apart, so an answer about one never hides news about another.
 */
export interface ConfirmedPreferences {
  readonly brands: Readonly<Record<string, { at: number; value: BrandPreferenceView }>>;
  readonly programs: Readonly<Record<string, { at: number; muted: boolean }>>;
}

export const NOTHING_CONFIRMED: ConfirmedPreferences = { brands: {}, programs: {} };

type BrandWithPrograms = MarketingPageView['brands'][number];

/** Remember an authoritative state: a command's accepted answer, or a brand that a Check read. */
export function confirmPreferences(
  known: ConfirmedPreferences,
  answer: { brand?: BrandPreferenceView; programs?: readonly ProgramPreferenceView[] },
  at: number,
): ConfirmedPreferences {
  const brands = { ...known.brands };
  const programs = { ...known.programs };
  const { brand } = answer;
  if (brand && at >= (brands[brand.brandId]?.at ?? 0))
    brands[brand.brandId] = {
      at,
      value: {
        brandId: brand.brandId,
        brandName: brand.brandName,
        consented: brand.consented,
        consentedAt: brand.consentedAt,
        brandMuted: brand.brandMuted,
      },
    };
  for (const program of answer.programs ?? [])
    if (at >= (programs[program.programId]?.at ?? 0))
      programs[program.programId] = { at, muted: program.muted };
  return { brands, programs };
}

/** A brand from a list read that began at `readAt`, with everything known to be newer than that read. */
export function latestPreference<B extends BrandWithPrograms>(
  read: B,
  readAt: number,
  known: ConfirmedPreferences,
): B {
  const brand = known.brands[read.brandId];
  return {
    ...read,
    ...(brand && brand.at > readAt ? brand.value : {}),
    programs: read.programs.map((program) => {
      const newer = known.programs[program.programId];
      return newer && newer.at > readAt ? { ...program, muted: newer.muted } : program;
    }),
  };
}

export type PreferenceState =
  'consentOn' | 'consentOff' | 'brandMuted' | 'brandUnmuted' | 'programMuted' | 'programUnmuted';

/**
 * What to tell the customer after an accepted answer: the state now, and whether this command left it, found
 * it already so (`unchanged`), or was completed earlier and replaced by a newer change (`superseded`).
 */
export function preferenceResult(
  command: PreferenceCommand,
  answer: { changed: boolean; superseded: boolean },
): { outcome: 'saved' | 'unchanged' | 'superseded'; state: PreferenceState } {
  const asked = command.kind === 'consent' ? command.granted : command.muted;
  const now = answer.superseded ? !asked : asked;
  const state: PreferenceState =
    command.kind === 'consent'
      ? now
        ? 'consentOn'
        : 'consentOff'
      : command.kind === 'brandMute'
        ? now
          ? 'brandMuted'
          : 'brandUnmuted'
        : now
          ? 'programMuted'
          : 'programUnmuted';
  return { outcome: answer.superseded ? 'superseded' : answer.changed ? 'saved' : 'unchanged', state };
}
