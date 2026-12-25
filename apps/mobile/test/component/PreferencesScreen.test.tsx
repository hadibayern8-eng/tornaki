import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { t } from '@tornaki/i18n';
import type { CheckoutCall } from '../../src/checkout-flow';
import { FakeNotificationAdapter } from '../../src/notifications';
import { createPreferencesFlow } from '../../src/preferences-flow';
import { PreferencesScreen } from '../../src/PreferencesScreen';

/**
 * Owner decision 61, as rendered: Profile · Preferences in English and Arabic. Consent is off by default; the
 * device's permission is shown as the adapter reports it (this build: unavailable, never granted); a
 * withdrawal whose answer is lost is held, every control is disabled, and Retry resends the same withdrawal
 * under the same key. Synthetic data only.
 */
const BRAND = '00000000-0000-4000-8000-00000000b001';
const PROGRAM = '00000000-0000-4000-8000-00000000c001';

function api(options: {
  consented: boolean;
  loseFirstPost: boolean;
  noWording?: boolean;
  /** Another device changes consent back after this one's change was committed. */
  replaced?: boolean;
}) {
  const posts: { path: string; key?: string; body: unknown }[] = [];
  let consented = options.consented;
  let lose = options.loseFirstPost;
  const brand = () => ({
    brandId: BRAND,
    brandName: 'Cedar Cup',
    consented,
    consentedAt: consented ? '2027-01-12T08:00:00.000Z' : null,
    brandMuted: false,
  });
  const call: CheckoutCall = async <T,>(
    method: string,
    path: string,
    headers?: Record<string, string>,
    body?: unknown,
  ) => {
    if (method === 'POST') {
      posts.push({ path, key: headers?.['idempotency-key'], body });
      consented = (body as { granted: boolean }).granted;
      if (lose) {
        lose = false;
        throw { code: 'bad_gateway', status: 502 };
      }
      if (options.replaced) consented = !consented;
      return { brand: brand(), changed: true, eventId: null, superseded: options.replaced === true } as T;
    }
    return {
      brands: [
        { ...brand(), programs: [{ programId: PROGRAM, brandId: BRAND, name: 'Coffee card', muted: false }] },
      ],
      wordings: options.noWording
        ? []
        : [
            {
              id: '00000000-0000-4000-8000-0000000c0001',
              language: 'en',
              version: 0,
              body: 'Synthetic English wording',
              legalStatus: 'synthetic_v0',
            },
            {
              id: '00000000-0000-4000-8000-0000000c0002',
              language: 'ar',
              version: 0,
              body: 'صياغة عربية تجريبية',
              legalStatus: 'synthetic_v0',
            },
          ],
      consentAvailable: !options.noWording,
      channels: ['push', 'in_app_list'],
      nextCursor: null,
    } as T;
  };
  return { call, posts };
}

jest.setTimeout(30_000);

describe('PreferencesScreen (owner decision 61)', () => {
  for (const locale of ['en', 'ar'] as const)
    it(`${locale}: off by default, the wording shown, the device state as the adapter reports it`, async () => {
      const first = api({ consented: false, loseFirstPost: false });
      const flow = createPreferencesFlow({ call: first.call });
      await render(
        <PreferencesScreen
          locale={locale}
          flow={flow}
          notifications={new FakeNotificationAdapter('unavailable')}
          onBack={() => {}}
        />,
      );
      expect(await screen.findByText(t(locale, 'prefs.consent.off'))).toBeTruthy();
      expect(await screen.findByText(t(locale, 'prefs.device.unavailable'))).toBeTruthy();
      expect(
        screen.getByText(locale === 'en' ? 'Synthetic English wording' : 'صياغة عربية تجريبية'),
      ).toBeTruthy();
      expect(screen.getByText(t(locale, 'prefs.wording.synthetic'))).toBeTruthy();
      expect(first.posts).toEqual([]);
    });

  for (const locale of ['en', 'ar'] as const)
    it(`${locale}: a withdrawal whose answer is lost is held and retried as the same withdrawal`, async () => {
      const second = api({ consented: true, loseFirstPost: true });
      const held = createPreferencesFlow({ call: second.call });
      await render(
        <PreferencesScreen
          locale={locale}
          flow={held}
          notifications={new FakeNotificationAdapter('granted')}
          onBack={() => {}}
        />,
      );
      expect(await screen.findByText(t(locale, 'prefs.device.granted'))).toBeTruthy();
      expect(screen.getByText(t(locale, 'prefs.device.note'))).toBeTruthy();
      const turnOff = new RegExp(t(locale, 'prefs.consent.turnOff', { brand: '.*' }).replace(/[()]/g, '.'));
      fireEvent.press(await screen.findByText(turnOff));
      expect(await screen.findByTestId('prefs-uncertain')).toBeTruthy();
      // Held: still shown as on; the mute buttons send nothing.
      expect(screen.getByText(t(locale, 'prefs.consent.on'))).toBeTruthy();
      fireEvent.press(
        screen.getAllByText(new RegExp(t(locale, 'prefs.program.mute', { program: '.*' })))[0] as never,
      );
      expect(second.posts).toHaveLength(1);
      fireEvent.press(screen.getByText(t(locale, 'prefs.retry')));
      expect(await screen.findByText(t(locale, 'prefs.consent.off'))).toBeTruthy();
      await waitFor(() => expect(screen.queryByTestId('prefs-uncertain')).toBeNull());
      expect(second.posts.map((post) => [post.key, (post.body as { granted: boolean }).granted])).toEqual([
        [second.posts[0]?.key, false],
        [second.posts[0]?.key, false],
      ]);
    });

  for (const locale of ['en', 'ar'] as const)
    it(`${locale}: without a usable wording marketing can be turned off and not on (decision 62, P06-09)`, async () => {
      const server = api({ consented: true, loseFirstPost: false, noWording: true });
      await render(
        <PreferencesScreen
          locale={locale}
          flow={createPreferencesFlow({ call: server.call })}
          notifications={new FakeNotificationAdapter('unavailable')}
          onBack={() => {}}
        />,
      );
      const button = (key: 'prefs.consent.turnOff' | 'prefs.consent.turnOn') =>
        new RegExp(t(locale, key, { brand: '.*' }));
      expect(await screen.findByText(t(locale, 'prefs.wording.unavailable'))).toBeTruthy();
      fireEvent.press(await screen.findByText(button('prefs.consent.turnOff')));
      expect(await screen.findByText(t(locale, 'prefs.consent.off'))).toBeTruthy();
      expect(server.posts.map((post) => post.body)).toEqual([{ granted: false, surface: 'settings' }]);
      fireEvent.press(screen.getByText(button('prefs.consent.turnOn')));
      expect(server.posts).toHaveLength(1);
    });

  for (const locale of ['en', 'ar'] as const)
    it(`${locale}: a retry that a newer change replaced shows the newer state and explains it (P06-11)`, async () => {
      const server = api({ consented: true, loseFirstPost: true, replaced: true });
      await render(
        <PreferencesScreen
          locale={locale}
          flow={createPreferencesFlow({ call: server.call })}
          notifications={new FakeNotificationAdapter('unavailable')}
          onBack={() => {}}
        />,
      );
      fireEvent.press(
        await screen.findByText(new RegExp(t(locale, 'prefs.consent.turnOff', { brand: '.*' }))),
      );
      expect(await screen.findByTestId('prefs-uncertain')).toBeTruthy();
      fireEvent.press(screen.getByText(t(locale, 'prefs.retry')));
      expect(
        await screen.findByText(new RegExp(t(locale, 'prefs.superseded.consentOn', { brand: '.*' }))),
      ).toBeTruthy();
      expect(screen.getByText(t(locale, 'prefs.consent.on'))).toBeTruthy();
      await waitFor(() => expect(screen.queryByTestId('prefs-uncertain')).toBeNull());
    });
});
