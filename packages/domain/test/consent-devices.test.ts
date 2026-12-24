import { describe, expect, it } from 'vitest';
import {
  MARKETING_CHANNELS,
  NOTHING_CONFIRMED,
  bindingDeliverable,
  confirmPreferences,
  consentChange,
  isBrandMuteAnswer,
  isConsentAnswer,
  isDeviceAnswer,
  isMarketingPage,
  isProgramMuteAnswer,
  latestPreference,
  marketingPermission,
  nextTokenGeneration,
  preferenceAccepted,
  preferenceRequest,
  preferenceResult,
  registrationOutcome,
  tokenStateAfter,
  wordingUsable,
  type RegistrationContent,
} from '../src/index.js';

/** Owner decision 61: consent, mutes and device registration as pure rules (checkpoint 3). */
const BRAND = '00000000-0000-4000-8000-00000000b001';
const OTHER = '00000000-0000-4000-8000-00000000b002';
const PROGRAM = '00000000-0000-4000-8000-00000000c001';

describe('consent (D7 to D10)', () => {
  it('the approved channels are push and the in-app list only (D9)', () => {
    expect(MARKETING_CHANNELS).toEqual(['push', 'in_app_list']);
  });

  it('explicit desired states: absent means not consented; an unchanged state changes nothing', () => {
    expect(consentChange(null, false)).toBe('unchanged');
    expect(consentChange(null, true)).toBe('grant');
    expect(consentChange({ consented: true }, true)).toBe('unchanged');
    expect(consentChange({ consented: true }, false)).toBe('withdraw');
    expect(consentChange({ consented: false }, false)).toBe('unchanged');
  });

  it('marketing permission: consent first, then the brand mute, then the program mute; nothing else implies it', () => {
    expect(marketingPermission({ preference: null })).toBe('no_consent');
    expect(marketingPermission({ preference: { consented: false, brandMuted: false } })).toBe('no_consent');
    expect(marketingPermission({ preference: { consented: false, brandMuted: true } })).toBe('no_consent');
    expect(marketingPermission({ preference: { consented: true, brandMuted: true } })).toBe('brand_muted');
    expect(
      marketingPermission({ preference: { consented: true, brandMuted: false }, programMuted: true }),
    ).toBe('program_muted');
    expect(
      marketingPermission({ preference: { consented: true, brandMuted: false }, programMuted: false }),
    ).toBeNull();
  });

  it('synthetic wording only in local and test; approved wording everywhere', () => {
    for (const env of ['local', 'test']) expect(wordingUsable('synthetic_v0', env)).toBe(true);
    for (const env of ['staging', 'production', 'anything'])
      expect(wordingUsable('synthetic_v0', env)).toBe(false);
    for (const env of ['local', 'production']) expect(wordingUsable('approved', env)).toBe(true);
  });
});

const content = (overrides: Partial<RegistrationContent> = {}): RegistrationContent => ({
  platform: 'android',
  tokenDigest: 'a'.repeat(64),
  osPermission: 'unknown',
  timeZone: 'Asia/Beirut',
  language: 'en',
  appVersion: '1.0.0',
  ...overrides,
});
const attached = (overrides: Record<string, unknown> = {}) => ({
  id: 'binding-1',
  customerId: 'customer-a',
  sessionId: 'session-1',
  registrationSequence: 5,
  content: content(),
  ...overrides,
});

describe('registration outcome (DEV-01, DEV-06, DEV-07; 0022, section 7.9)', () => {
  const base = {
    customerId: 'customer-a',
    sessionId: 'session-1',
    startedAt: 1_000,
    others: [],
    content: content(),
  };
  const behind = { kind: 'stale', reason: 'sequence_behind' };
  const superseded = { kind: 'stale', reason: 'superseded' };

  it('first registration of an installation attaches', () => {
    expect(
      registrationOutcome({ ...base, registrationSequence: 0, highWaterMark: null, attached: null }),
    ).toEqual({
      kind: 'attach',
      detach: null,
    });
  });

  it('a lower sequence is stale, whatever the account; the high-water mark covers detached bindings too', () => {
    expect(
      registrationOutcome({ ...base, registrationSequence: 4, highWaterMark: 5, attached: attached() }),
    ).toEqual(behind);
    expect(
      registrationOutcome({
        ...base,
        customerId: 'customer-b',
        registrationSequence: 4,
        highWaterMark: 5,
        attached: null,
      }),
    ).toEqual(behind);
  });

  it('a session older than another recorded one is superseded whatever its sequence (decision 62, P06-10)', () => {
    const later = { customerId: 'customer-b', startedAt: 1_001 };
    for (const registrationSequence of [4, 5, 6, Number.MAX_SAFE_INTEGER])
      for (const stored of [attached({ customerId: 'customer-b', sessionId: 'session-9' }), attached(), null])
        expect(
          registrationOutcome({
            ...base,
            others: [later],
            registrationSequence,
            highWaterMark: 5,
            attached: stored,
          }),
        ).toEqual(superseded);
    // Also a later session of the same customer, and one among several.
    expect(
      registrationOutcome({
        ...base,
        others: [
          { customerId: 'customer-b', startedAt: 1 },
          { customerId: 'customer-a', startedAt: 1_001 },
        ],
        registrationSequence: 6,
        highWaterMark: 5,
        attached: null,
      }),
    ).toEqual(superseded);
    // Earlier sessions never hold a newer one back.
    expect(
      registrationOutcome({
        ...base,
        others: [{ customerId: 'customer-b', startedAt: 999 }],
        registrationSequence: 6,
        highWaterMark: 5,
        attached: attached({ customerId: 'customer-b', sessionId: 'session-0' }),
      }),
    ).toMatchObject({ kind: 'attach', detach: { reason: 'installation_reassigned' } });
    // Begun at the same instant: another customer's recorded session stays; the same customer's gives way.
    const tie = (customerId: string) =>
      registrationOutcome({
        ...base,
        others: [{ customerId, startedAt: 1_000 }],
        registrationSequence: 6,
        highWaterMark: 5,
        attached: null,
      });
    expect(tie('customer-b')).toEqual(superseded);
    expect(tie('customer-a')).toEqual({ kind: 'attach', detach: null });
  });

  it('an identical replay is a replay; equal but different, or another account or session, is stale', () => {
    expect(
      registrationOutcome({ ...base, registrationSequence: 5, highWaterMark: 5, attached: attached() }),
    ).toEqual({
      kind: 'replay',
      bindingId: 'binding-1',
    });
    // A resend without a zone or language matches the stored ones (they are kept).
    expect(
      registrationOutcome({
        ...base,
        content: content({ timeZone: null, language: null }),
        registrationSequence: 5,
        highWaterMark: 5,
        attached: attached(),
      }).kind,
    ).toBe('replay');
    for (const variant of [
      { content: content({ tokenDigest: 'b'.repeat(64) }) },
      { content: content({ osPermission: 'granted' }) },
      { customerId: 'customer-b' },
      { sessionId: 'session-2' },
    ])
      expect(
        registrationOutcome({
          ...base,
          ...variant,
          registrationSequence: 5,
          highWaterMark: 5,
          attached: attached(),
        }).kind,
      ).toBe('stale');
  });

  it('same installation: update in place for the same session; replace for another session or account', () => {
    expect(
      registrationOutcome({ ...base, registrationSequence: 6, highWaterMark: 5, attached: attached() }),
    ).toEqual({
      kind: 'update',
      bindingId: 'binding-1',
      tokenChanged: false,
    });
    expect(
      registrationOutcome({
        ...base,
        content: content({ tokenDigest: null }),
        registrationSequence: 6,
        highWaterMark: 5,
        attached: attached(),
      }),
    ).toEqual({ kind: 'update', bindingId: 'binding-1', tokenChanged: true });
    expect(
      registrationOutcome({
        ...base,
        sessionId: 'session-2',
        registrationSequence: 6,
        highWaterMark: 5,
        attached: attached(),
      }),
    ).toEqual({ kind: 'attach', detach: { bindingId: 'binding-1', reason: 'session_replaced' } });
    expect(
      registrationOutcome({
        ...base,
        customerId: 'customer-b',
        sessionId: 'session-9',
        registrationSequence: 6,
        highWaterMark: 5,
        attached: attached(),
      }),
    ).toEqual({ kind: 'attach', detach: { bindingId: 'binding-1', reason: 'installation_reassigned' } });
  });

  it('sequences 4 and 5 in either order end with 5 applied', () => {
    let stored = {
      highWaterMark: null as number | null,
      attached: null as ReturnType<typeof attached> | null,
    };
    const apply = (sequence: number) => {
      const outcome = registrationOutcome({ ...base, registrationSequence: sequence, ...stored });
      if (outcome.kind === 'attach' || outcome.kind === 'update')
        stored = { highWaterMark: sequence, attached: attached({ registrationSequence: sequence }) };
      return outcome.kind;
    };
    expect([apply(4), apply(5)]).toEqual(['attach', 'update']);
    expect(stored.highWaterMark).toBe(5);
    stored = { highWaterMark: null, attached: null };
    expect([apply(5), apply(4)]).toEqual(['attach', 'stale']);
    expect(stored.highWaterMark).toBe(5);
  });

  it('token generations and states', () => {
    expect(nextTokenGeneration(3, false)).toBe(3);
    expect(nextTokenGeneration(3, true)).toBe(4);
    expect(tokenStateAfter({ previous: null, tokenChanged: true, hasToken: true })).toBe('active');
    expect(tokenStateAfter({ previous: 'active', tokenChanged: true, hasToken: false })).toBe('none');
    expect(tokenStateAfter({ previous: 'invalid', tokenChanged: false, hasToken: true })).toBe('invalid');
    expect(tokenStateAfter({ previous: 'invalid', tokenChanged: true, hasToken: true })).toBe('active');
  });

  it('a binding is deliverable only attached, with an active session and token, and permission granted or unknown', () => {
    const ok = {
      attached: true,
      sessionActive: true,
      tokenState: 'active' as const,
      osPermission: 'granted' as const,
    };
    expect(bindingDeliverable(ok)).toBe(true);
    expect(bindingDeliverable({ ...ok, osPermission: 'unknown' })).toBe(true);
    expect(bindingDeliverable({ ...ok, osPermission: 'unavailable' })).toBe(false);
    expect(bindingDeliverable({ ...ok, osPermission: 'denied' })).toBe(false);
    expect(bindingDeliverable({ ...ok, attached: false })).toBe(false);
    expect(bindingDeliverable({ ...ok, sessionActive: false })).toBe(false);
    expect(bindingDeliverable({ ...ok, tokenState: 'invalid' })).toBe(false);
    expect(bindingDeliverable({ ...ok, tokenState: 'none' })).toBe(false);
  });
});

describe('client answer validation (section 13)', () => {
  const brand = {
    brandId: BRAND,
    brandName: 'Cedar Cup',
    consented: true,
    consentedAt: '2027-01-12T08:00:00.000Z',
    brandMuted: false,
  };

  it('accepts a confirmation only for the requested brand and state', () => {
    const saved = { changed: true, superseded: false };
    expect(isConsentAnswer({ brand, ...saved, eventId: 'x' }, BRAND, true)).toBe(true);
    expect(isConsentAnswer({ brand, ...saved }, BRAND, false)).toBe(false);
    expect(isConsentAnswer({ brand: { ...brand, brandId: OTHER }, ...saved }, BRAND, true)).toBe(false);
    // Replaced by a newer change: the other state, and the answer says so. A contradiction confirms nothing.
    expect(isConsentAnswer({ brand, changed: true, superseded: true }, BRAND, false)).toBe(true);
    expect(isConsentAnswer({ brand, changed: true, superseded: true }, BRAND, true)).toBe(false);
    expect(isConsentAnswer({ brand, changed: true }, BRAND, true)).toBe(false);
    expect(isConsentAnswer({ brand, changed: true, superseded: 'no' }, BRAND, true)).toBe(false);
    for (const bad of [
      {},
      null,
      undefined,
      '',
      [],
      { brand },
      { brand: { ...brand, consentedAt: null }, ...saved },
    ])
      expect(isConsentAnswer(bad, BRAND, true)).toBe(false);
    const same = { changed: false, superseded: false };
    expect(isBrandMuteAnswer({ brand: { ...brand, brandMuted: true }, ...same }, BRAND, true)).toBe(true);
    expect(isBrandMuteAnswer({ brand, ...same }, BRAND, true)).toBe(false);
  });

  it('a program answer must name the program and its state', () => {
    const program = { programId: PROGRAM, brandId: BRAND, name: 'Coffee card', muted: true };
    expect(isProgramMuteAnswer({ program, changed: true, superseded: false }, PROGRAM, true)).toBe(true);
    expect(isProgramMuteAnswer({ program, changed: true, superseded: false }, PROGRAM, false)).toBe(false);
    expect(
      isProgramMuteAnswer(
        { program: { ...program, programId: BRAND }, changed: true, superseded: false },
        PROGRAM,
        true,
      ),
    ).toBe(false);
  });

  it('a page must be complete, with each program under its own brand and no brand twice', () => {
    const page = {
      brands: [
        { ...brand, programs: [{ programId: PROGRAM, brandId: BRAND, name: 'Coffee card', muted: false }] },
      ],
      wordings: [{ id: PROGRAM, language: 'en', version: 0, body: 'Text', legalStatus: 'synthetic_v0' }],
      consentAvailable: true,
      channels: ['push', 'in_app_list'],
      nextCursor: null,
    };
    expect(isMarketingPage(page)).toBe(true);
    expect(isMarketingPage({ ...page, brands: [...page.brands, ...page.brands] })).toBe(false);
    expect(
      isMarketingPage({
        ...page,
        brands: [{ ...brand, programs: [{ programId: PROGRAM, brandId: OTHER, name: 'X', muted: false }] }],
      }),
    ).toBe(false);
    expect(isMarketingPage({ ...page, wordings: [{ id: 'x' }] })).toBe(false);
    expect(isMarketingPage({})).toBe(false);
  });

  it('a device answer must name the installation and never carry a token', () => {
    const answer = {
      installationId: 'install-1',
      stale: false,
      staleReason: null,
      registrationSequence: 3,
      zone: 'accepted',
      binding: { id: 'binding-1' },
    };
    expect(isDeviceAnswer(answer, 'install-1', 3)).toBe(true);
    expect(isDeviceAnswer(answer, 'install-2', 3)).toBe(false);
    expect(isDeviceAnswer({ ...answer, registrationSequence: 2 }, 'install-1', 3)).toBe(false);
    expect(isDeviceAnswer({ ...answer, pushToken: 'x' }, 'install-1', 3)).toBe(false);
    expect(isDeviceAnswer({ ...answer, binding: { pushToken: 'x' } }, 'install-1', 3)).toBe(false);
    for (const broken of [
      { binding: null },
      { staleReason: 'superseded' },
      { zone: 'ignored' },
      { stale: 0 },
    ])
      expect(isDeviceAnswer({ ...answer, ...broken }, 'install-1', 3)).toBe(false);
  });

  it('a stale device answer must agree with its own reason, or it is no answer (decision 62, P06-10)', () => {
    const stale = {
      installationId: 'install-1',
      stale: true,
      staleReason: 'sequence_behind',
      registrationSequence: 9,
      zone: 'ignored',
      binding: null,
    };
    const check = (overrides: Record<string, unknown>) =>
      isDeviceAnswer({ ...stale, ...overrides }, 'install-1', 3);
    expect(check({})).toBe(true);
    expect(check({ registrationSequence: 3 })).toBe(true);
    expect(check({ staleReason: 'superseded', registrationSequence: 3 })).toBe(true);
    for (const misleading of [
      { staleReason: 'superseded' }, // another registration's number
      { staleReason: undefined },
      { staleReason: null },
      { staleReason: 'other' },
      { registrationSequence: 2 },
      { registrationSequence: Number.MAX_SAFE_INTEGER },
      { registrationSequence: 9.5 },
      { registrationSequence: '9' },
      { binding: { id: 'binding-1' } },
      { binding: undefined },
      { zone: 'accepted' },
      { installationId: 'install-2' },
      { pushToken: 'x' },
    ])
      expect(check(misleading)).toBe(false);
  });
});

describe('the newest known preference is shown (decision 62, P06-11)', () => {
  const programs = [{ programId: PROGRAM, brandId: BRAND, name: 'Coffee card', muted: false }];
  const view = (consented: boolean, brandMuted = false) => ({
    brandId: BRAND,
    brandName: 'Cedar Cup',
    consented,
    consentedAt: consented ? '2027-01-12T08:00:00.000Z' : null,
    brandMuted,
  });

  it('a read begun before an answer never overwrites it; one begun after it wins, in either arrival order', () => {
    const known = confirmPreferences(NOTHING_CONFIRMED, { brand: view(false) }, 5);
    const listed = { ...view(true), programs };
    expect(latestPreference(listed, 4, known).consented).toBe(false);
    expect(latestPreference(listed, 6, known).consented).toBe(true);
    // An older answer never replaces a newer one.
    const late = confirmPreferences(known, { brand: view(true) }, 3);
    expect(latestPreference(listed, 1, late).consented).toBe(false);
  });

  it('a program answer and a brand answer never hide newer news about each other', () => {
    const known = confirmPreferences(
      NOTHING_CONFIRMED,
      { programs: [{ programId: PROGRAM, brandId: BRAND, name: 'Coffee card', muted: true }] },
      5,
    );
    const shown = latestPreference({ ...view(true, true), programs }, 4, known);
    expect(shown).toMatchObject({ consented: true, brandMuted: true, programs: [{ muted: true }] });
    const both = confirmPreferences(known, { brand: view(false) }, 6);
    expect(latestPreference({ ...view(true), programs }, 5, both)).toMatchObject({
      consented: false,
      programs: [{ muted: false }],
    });
  });

  it('names the state now and how the command ended; a withdrawal never sends a wording', () => {
    const on = {
      kind: 'consent',
      brandId: BRAND,
      brandName: 'C',
      granted: true,
      wordingId: PROGRAM,
    } as const;
    const off = { kind: 'consent', brandId: BRAND, brandName: 'C', granted: false } as const;
    const mute = { kind: 'brandMute', brandId: BRAND, brandName: 'C', muted: true } as const;
    const program = {
      kind: 'programMute',
      programId: PROGRAM,
      programName: 'P',
      brandId: BRAND,
      muted: false,
    } as const;
    const replaced = { changed: true, superseded: true };
    const saved = { changed: true, superseded: false };
    expect(preferenceResult(on, saved)).toEqual({ outcome: 'saved', state: 'consentOn' });
    expect(preferenceResult(on, replaced)).toEqual({ outcome: 'superseded', state: 'consentOff' });
    expect(preferenceResult(off, replaced)).toEqual({ outcome: 'superseded', state: 'consentOn' });
    expect(preferenceResult(mute, replaced)).toEqual({ outcome: 'superseded', state: 'brandUnmuted' });
    expect(preferenceResult(program, replaced)).toEqual({ outcome: 'superseded', state: 'programMuted' });
    expect(preferenceResult(off, { changed: false, superseded: false }).outcome).toBe('unchanged');
    expect(preferenceRequest(on).body).toEqual({ granted: true, wordingId: PROGRAM, surface: 'settings' });
    expect(preferenceRequest(off).body).toEqual({ granted: false, surface: 'settings' });
    expect(preferenceAccepted(off, { brand: view(true), ...replaced })).toBe(true);
    expect(preferenceAccepted(off, { brand: view(true), ...saved })).toBe(false);
  });
});
