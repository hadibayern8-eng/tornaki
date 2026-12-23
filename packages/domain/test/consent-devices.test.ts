import { describe, expect, it } from 'vitest';
import {
  MARKETING_CHANNELS,
  bindingDeliverable,
  consentChange,
  isBrandMuteAnswer,
  isConsentAnswer,
  isDeviceAnswer,
  isMarketingPage,
  isProgramMuteAnswer,
  marketingPermission,
  nextTokenGeneration,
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
  const base = { customerId: 'customer-a', sessionId: 'session-1', content: content() };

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
    ).toEqual({
      kind: 'stale',
    });
    expect(
      registrationOutcome({
        ...base,
        customerId: 'customer-b',
        registrationSequence: 4,
        highWaterMark: 5,
        attached: null,
      }),
    ).toEqual({ kind: 'stale' });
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
    expect(isConsentAnswer({ brand, changed: true, eventId: 'x' }, BRAND, true)).toBe(true);
    expect(isConsentAnswer({ brand, changed: true }, BRAND, false)).toBe(false);
    expect(isConsentAnswer({ brand: { ...brand, brandId: OTHER }, changed: true }, BRAND, true)).toBe(false);
    for (const bad of [
      {},
      null,
      undefined,
      '',
      [],
      { brand },
      { brand: { ...brand, consentedAt: null }, changed: true },
    ])
      expect(isConsentAnswer(bad, BRAND, true)).toBe(false);
    expect(isBrandMuteAnswer({ brand: { ...brand, brandMuted: true }, changed: false }, BRAND, true)).toBe(
      true,
    );
    expect(isBrandMuteAnswer({ brand, changed: false }, BRAND, true)).toBe(false);
  });

  it('a program answer must name the program and its state', () => {
    const program = { programId: PROGRAM, brandId: BRAND, name: 'Coffee card', muted: true };
    expect(isProgramMuteAnswer({ program, changed: true }, PROGRAM, true)).toBe(true);
    expect(isProgramMuteAnswer({ program, changed: true }, PROGRAM, false)).toBe(false);
    expect(
      isProgramMuteAnswer({ program: { ...program, programId: BRAND }, changed: true }, PROGRAM, true),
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
      registrationSequence: 3,
      zone: 'accepted',
      binding: null,
    };
    expect(isDeviceAnswer(answer, 'install-1', 3)).toBe(true);
    expect(isDeviceAnswer(answer, 'install-2', 3)).toBe(false);
    expect(isDeviceAnswer({ ...answer, registrationSequence: 2 }, 'install-1', 3)).toBe(false);
    expect(isDeviceAnswer({ ...answer, stale: true, registrationSequence: 9 }, 'install-1', 3)).toBe(true);
    expect(isDeviceAnswer({ ...answer, pushToken: 'x' }, 'install-1', 3)).toBe(false);
  });
});
