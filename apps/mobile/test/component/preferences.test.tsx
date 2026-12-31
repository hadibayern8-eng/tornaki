import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { t, type Locale, type MessageKey } from '@tornaki/i18n';
import { SessionProvider } from '../../src/AppScreen';
import type { CheckoutCall } from '../../src/checkout-flow';
import { customerUi } from '../../src/customer-page';
import { CustomerHome } from '../../src/CustomerHome';
import { FakeNotificationAdapter, type OsPermission } from '../../src/notifications';
import { createPreferencesFlow } from '../../src/preferences-flow';
import { PreferencesPages } from '../../src/preferences/PreferencesPages';
import type { Gate } from '../support/controls';
import { brandId, brandName, preferencesServer, wordingBody, wordingId } from '../support/preferences-server';

/**
 * *Messages from shops* as rendered, in English and Arabic (owner decisions 61, 62 and 80): the list, the page of a brand
 * and the page about the phone; what became of a change beside its switch; and the hints on Profile and before signing
 * out. The flow itself: preferences-devices.test.ts and preferences-corrections.test.ts. Synthetic data only.
 */
jest.setTimeout(30_000);
const LOCALES: Locale[] = ['en', 'ar'];

let foreground: ((status: 'active' | 'background') => void)[] = [];
beforeEach(() => {
  foreground = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: never) => {
    foreground.push(listener);
    return { remove: () => void (foreground = foreground.filter((other) => other !== listener)) };
  }) as never);
});
afterEach(() => void jest.restoreAllMocks());

const returnToApp = () => act(async () => foreground.forEach((listener) => listener('active')));
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const texts = (locale: Locale) => (key: MessageKey, params?: Record<string, string | number>) =>
  t(locale, key, params);

/** The pages over a stand-in for the API, with the list read. */
async function open(
  locale: Locale = 'en',
  {
    brands = 1,
    prepare,
    notifications = new FakeNotificationAdapter('unavailable'),
  }: {
    brands?: number;
    prepare?: (server: ReturnType<typeof preferencesServer>) => void;
    notifications?: FakeNotificationAdapter;
  } = {},
) {
  const server = preferencesServer(brands);
  prepare?.(server);
  const flow = createPreferencesFlow({ call: server.call });
  const onBack = jest.fn();
  const page = (l: Locale) => (
    <PreferencesPages ui={customerUi(l)} flow={flow} notifications={notifications} onBack={onBack} />
  );
  const view = await render(page(locale));
  const { name } = customerUi(locale);
  return {
    server,
    flow,
    onBack,
    text: texts(locale),
    name,
    speak: (l: Locale) => view.rerender(page(l)),
    leave: () => view.unmount(),
    again: () => render(page(locale)),
    /** The row of a brand, opened. */
    brand: (n = 1) => fireEvent.press(screen.getByRole('button', { name: new RegExp(`^.?${brandName(n)}`) })),
    consent: () => screen.getByRole('switch', { name: new RegExp(t(locale, 'messages.consent.label')) }),
    muteBrand: (n = 1) =>
      screen.getByRole('switch', { name: t(locale, 'prefs.brand.mute', { brand: name(brandName(n)) }) }),
    muteProgram: (n = 1) =>
      screen.getByRole('switch', {
        name: t(locale, 'prefs.program.mute', { program: name(`Program ${n}`) }),
      }),
  };
}
type Control = { props: { accessibilityState: object } };
const state = (control: unknown) => (control as Control).props.accessibilityState;
/** Where a text or mark stands in the page as drawn. */
const place = (mark: string) => {
  const marks: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') return void marks.push(node);
    if (Array.isArray(node)) return node.forEach(walk);
    const { props, children } = (node ?? {}) as { props?: Record<string, unknown>; children?: unknown[] };
    marks.push(String(props?.testID ?? ''), String(props?.accessibilityRole ?? ''));
    children?.forEach(walk);
  };
  walk(screen.toJSON());
  return marks.indexOf(mark);
};

describe.each(LOCALES)('the list (%s)', (locale) => {
  it('says the state of every brand, and opens only the one chosen', async () => {
    const { server, text, brand, name } = await open(locale, {
      brands: 3,
      prepare: (one) => {
        one.brand(2).consented = true;
        one.brand(2).brandMuted = true;
        one.brand(3).consented = true;
        for (const program of one.brand(3).programs) program.muted = true;
      },
    });
    expect(screen.getByRole('header', { name: text('profile.messages') })).toBeTruthy();
    const muted = text('messages.row.programs', { count: 1 });
    for (const [n, saved] of [
      [1, text('prefs.consent.off')],
      [2, text('messages.row.mutedOn')],
      [3, `${text('prefs.consent.on')} · ${muted}`],
    ] as const)
      expect(screen.getByRole('button', { name: `${name(brandName(n))}, ${saved}` })).toBeTruthy();
    // No consent for all shops: the list has no switch.
    expect(screen.queryByRole('switch')).toBeNull();
    await brand(2);
    expect(
      screen.getByRole('header', { name: text('messages.brand.title', { brand: name('Olive Crumb') }) }),
    ).toBeTruthy();
    expect(screen.queryByText(new RegExp('Cedar Cup'))).toBeNull();
    expect(server.posts).toEqual([]);
  });

  it('says that it is loading while the first read runs', async () => {
    const held: Gate[] = [];
    const { text, server } = await open(locale, { prepare: (one) => void held.push(one.holdRead()) });
    expect(screen.getByLabelText(text('prefs.loading'))).toBeTruthy();
    await act(async () => held[0]?.release());
    expect(screen.queryByLabelText(text('prefs.loading'))).toBeNull();
    expect(server.reads).toHaveLength(1);
  });

  it('says that there are no brands, that the first read failed, and reads again on request', async () => {
    const { text, server } = await open(locale, { brands: 0, prepare: (one) => one.failRead() });
    expect(screen.getByRole('alert')).toBeTruthy();
    await press(text('signIn.retry'));
    expect(screen.getByText(text('prefs.empty'))).toBeTruthy();
    expect(server.reads).toHaveLength(2);
  });
});

describe.each(LOCALES)('the page of a brand (%s)', (locale) => {
  it('is off by default, with the text to agree to directly above its switch; one press sends one change', async () => {
    const { server, text, brand, consent, muteBrand, muteProgram } = await open(locale);
    await brand();
    expect(state(consent())).toMatchObject({ checked: false, disabled: false });
    expect(screen.getByText(text('prefs.wording.synthetic'))).toBeTruthy();
    expect(place(wordingBody(locale))).toBeGreaterThan(0);
    expect(place(wordingBody(locale))).toBeLessThan(place('switch'));
    const held = server.holdPost();
    await fireEvent.press(consent());
    // On its way: not shown as on, and nothing else can be sent.
    expect(state(consent())).toMatchObject({ checked: false, busy: true, disabled: true });
    expect(screen.getByText(text('prefs.saving'))).toBeTruthy();
    for (const control of [consent(), muteBrand(), muteProgram()]) await fireEvent.press(control);
    expect(server.posts).toHaveLength(1);
    await act(async () => held.release());
    expect(state(consent())).toMatchObject({ checked: true, busy: false });
    expect(server.posts[0]?.body).toMatchObject({ granted: true });
    // The wording sent is the one in this language.
    expect(server.posts[0]?.body.wordingId).toMatch(locale === 'en' ? /-0000e0/ : /-0000a0/);
    expect(server.brands[0]).toMatchObject({ brandMuted: false, programs: [{ muted: false }] });
  });

  it('says that nothing had to change when another device was first', async () => {
    const { server, text, brand, consent, name } = await open(locale);
    await brand();
    server.brand(1).consented = true;
    await fireEvent.press(consent());
    expect(screen.getByText(text('prefs.saved.unchanged', { brand: name('Cedar Cup') }))).toBeTruthy();
    expect(state(consent())).toMatchObject({ checked: true });
  });

  it('turns marketing off without any wording and says that earning and collecting go on', async () => {
    const { server, text, brand, consent, name } = await open(locale, {
      prepare: (one) => {
        one.wordings = false;
        one.brand(1).consented = true;
      },
    });
    await brand();
    expect(screen.getByText(text('messages.brand.on', { brand: name('Cedar Cup') }))).toBeTruthy();
    await fireEvent.press(consent());
    expect(server.posts.map(({ body }) => body)).toEqual([{ granted: false, surface: 'settings' }]);
    const saved = text('prefs.saved.consentOff', { brand: name('Cedar Cup') });
    expect(screen.getByText(`${saved} ${text('messages.stillEarn')}`)).toBeTruthy();
    // Off now, and without a usable wording it stays off.
    expect(screen.getByText(text('prefs.wording.unavailable'))).toBeTruthy();
    expect(state(consent())).toMatchObject({ checked: false, disabled: true });
    await fireEvent.press(consent());
    expect(server.posts).toHaveLength(1);
  });

  it('mutes the brand and one program without touching the consent, and unmuting gives none', async () => {
    const { server, brand, consent, muteBrand, muteProgram } = await open(locale);
    await brand();
    for (const control of [muteBrand, muteProgram])
      for (const checked of [true, false]) {
        await fireEvent.press(control());
        expect(state(control())).toMatchObject({ checked });
        expect(state(consent())).toMatchObject({ checked: false });
      }
    expect(server.posts.map(({ body }) => body)).toEqual(
      [true, false, true, false].map((muted) => ({ muted })),
    );
  });

  it('keeps a withdrawal without an answer in doubt; Retry sends the same one again', async () => {
    const { server, text, brand, consent, muteBrand } = await open(locale, {
      prepare: (one) => {
        one.brand(1).consented = true;
        one.loseAnswer();
      },
    });
    await brand();
    await fireEvent.press(consent());
    expect(screen.getByTestId('prefs-uncertain')).toBeTruthy();
    // Never shown as confirmed.
    expect(state(consent())).toMatchObject({ checked: true, disabled: true });
    expect(screen.queryByText(new RegExp(text('messages.stillEarn')))).toBeNull();
    expect(consentHint(consent())).toBe(text('prefs.locked'));
    await fireEvent.press(muteBrand());
    expect(server.posts).toHaveLength(1);
    await press(text('prefs.retry'));
    expect(server.posts).toHaveLength(2);
    expect(server.posts[1]).toEqual(server.posts[0]);
    expect(state(consent())).toMatchObject({ checked: false });
    expect(screen.queryByTestId('prefs-uncertain')).toBeNull();
    expect(screen.getByText(new RegExp(text('messages.stillEarn')))).toBeTruthy();
  });

  it('shows the newer state when a newer change replaced the repeated one', async () => {
    const { server, text, brand, consent, name } = await open(locale, {
      prepare: (one) => {
        one.brand(1).consented = true;
        one.loseAnswer();
      },
    });
    await brand();
    await fireEvent.press(consent());
    server.brand(1).consented = true;
    await press(text('prefs.retry'));
    expect(screen.getByText(text('prefs.superseded.consentOn', { brand: name('Cedar Cup') }))).toBeTruthy();
    expect(state(consent())).toMatchObject({ checked: true });
  });

  it('checks what is saved by reading only, and then allows to dismiss', async () => {
    const { server, text, brand, muteBrand } = await open(locale, { prepare: (one) => one.dropRequest() });
    await brand();
    await fireEvent.press(muteBrand());
    expect(screen.queryByRole('button', { name: text('prefs.dismiss') })).toBeNull();
    await press(text('prefs.check'));
    expect(server.posts).toHaveLength(1);
    expect(screen.getByText(text('prefs.checked.notApplied'))).toBeTruthy();
    await press(text('prefs.dismiss'));
    expect(screen.queryByTestId('prefs-uncertain')).toBeNull();
    expect(state(muteBrand())).toMatchObject({ checked: false, disabled: false });
    expect(server.posts).toHaveLength(1);
  });
});
const consentHint = (control: unknown) =>
  (control as { props: { accessibilityHint?: string } }).props.accessibilityHint;

describe('C5-F01 and C5-F06: the wording on the page', () => {
  it('a failed read takes the text away and locks turning on; the mutes stay; reading again gives both back', async () => {
    const { server, text, brand, consent, muteBrand } = await open();
    await brand();
    server.failRead();
    await returnToApp();
    expect(screen.queryByText(wordingBody('en'))).toBeNull();
    expect(state(consent())).toMatchObject({ checked: false, disabled: true });
    expect(consentHint(consent())).toBe(text('messages.wording.failed'));
    await fireEvent.press(consent());
    expect(server.posts).toHaveLength(0);
    expect(state(muteBrand())).toMatchObject({ disabled: false });
    await press(text('signIn.retry'));
    expect(screen.getByText(wordingBody('en'))).toBeTruthy();
    expect(state(consent())).toMatchObject({ disabled: false });
    expect(server.posts).toHaveLength(0);
  });

  it('cannot be agreed to while it is read again', async () => {
    const { server, brand, consent } = await open();
    await brand();
    const held = server.holdRead();
    await returnToApp();
    expect(state(consent())).toMatchObject({ disabled: true });
    await fireEvent.press(consent());
    expect(server.posts).toHaveLength(0);
    await act(async () => held.release());
    expect(state(consent())).toMatchObject({ disabled: false });
  });

  it('follows the language, and sends the text then shown', async () => {
    const { server, brand, speak } = await open('en');
    await brand();
    await speak('ar');
    expect(screen.getByText(wordingBody('ar'))).toBeTruthy();
    expect(screen.queryByText(wordingBody('en'))).toBeNull();
    await fireEvent.press(
      screen.getByRole('switch', { name: new RegExp(t('ar', 'messages.consent.label')) }),
    );
    expect(server.posts[0]?.body.wordingId).toMatch(/-0000a0/);
  });

  it('refused by the server: says so, loads the current one on request, and sends only after a new press', async () => {
    const { server, text, brand, consent } = await open();
    await brand();
    server.refuse = { code: 'wording_unknown', status: 422 };
    await fireEvent.press(consent());
    server.refuse = null;
    server.version = 2;
    expect(screen.getByText(text('messages.wording.refused'))).toBeTruthy();
    expect(screen.queryByText(wordingBody('en', 1))).toBeNull();
    expect(state(consent())).toMatchObject({ disabled: true });
    await press(text('messages.wording.reload'));
    expect(screen.getByText(wordingBody('en', 2))).toBeTruthy();
    expect(screen.queryByTestId('prefs-notice')).toBeNull();
    expect(server.posts).toHaveLength(1);
    await fireEvent.press(consent());
    expect(server.posts[1]?.body.wordingId).not.toBe(server.posts[0]?.body.wordingId);
    expect(server.brands[0]?.consented).toBe(true);
  });
});

describe.each(LOCALES)('80A: what the page shows is what may be agreed to (%s)', (locale) => {
  it('C5-01: Check shows the new text, and only a press after it agrees to that one', async () => {
    const { server, text, brand, consent, muteBrand } = await open(locale, {
      prepare: (one) => one.loseAnswer(),
    });
    await brand();
    await fireEvent.press(muteBrand());
    server.version = 2;
    await press(text('prefs.check'));
    expect(screen.queryByText(wordingBody(locale, 1))).toBeNull();
    expect(screen.getByText(wordingBody(locale, 2))).toBeTruthy();
    expect(server.posts).toHaveLength(1);
    await fireEvent.press(consent());
    expect(server.posts[1]?.body.wordingId).toBe(wordingId(locale, 2));
  });

  it('C5-04: the page tells the flow its language, so the text of the other one can no longer be agreed to', async () => {
    const { server, brand, speak, flow, leave } = await open(locale);
    await brand();
    const other = locale === 'en' ? 'ar' : 'en';
    const earlier = {
      kind: 'consent',
      brandId: brandId(1),
      brandName: brandName(1),
      granted: true,
      wordingId: wordingId(locale),
    } as const;
    await speak(other);
    // A press on the page as it was before.
    await act(() => flow.send(earlier));
    expect(server.posts).toHaveLength(0);
    await fireEvent.press(
      screen.getByRole('switch', { name: new RegExp(t(other, 'messages.consent.label')) }),
    );
    expect(server.posts.map(({ body }) => body.wordingId)).toEqual([wordingId(other)]);
    server.brand(1).consented = false;
    await leave();
    await act(() => flow.send({ ...earlier, wordingId: wordingId(other) }));
    expect(server.posts).toHaveLength(1);
  });

  it('C5-02: no Saved beside the opposite switch, nor beside a failed read', async () => {
    for (const fails of [false, true]) {
      const { server, brand, consent, leave } = await open(locale);
      await brand();
      const answer = server.holdPost();
      await fireEvent.press(consent());
      await returnToApp();
      if (fails) server.failRead();
      else server.brand(1).consented = false;
      await act(async () => answer.release());
      expect(server.reads).toHaveLength(2);
      expect(screen.queryByTestId('prefs-notice')).toBeNull();
      expect(state(consent())).toMatchObject({ checked: fails });
      expect(screen.queryAllByTestId('prefs-outdated')).toHaveLength(fails ? 1 : 0);
      await leave();
    }
  });
});

describe('C5-F02: visits', () => {
  it('each reads once and shows what was changed elsewhere; opening a brand reads nothing', async () => {
    const { server, brand, flow, leave, again, text, name } = await open('en', { brands: 2 });
    expect(server.reads).toHaveLength(1);
    await brand(2);
    await act(async () => void flow.back());
    await brand(1);
    expect(server.reads).toHaveLength(1);
    await leave();
    server.brand(1).consented = true;
    await again();
    expect(server.reads).toHaveLength(2);
    // The visit begins with the list.
    expect(
      screen.getByRole('button', { name: `${name('Cedar Cup')}, ${text('prefs.consent.on')}` }),
    ).toBeTruthy();
  });

  it('keep an unresolved change with its request, and read once it is settled', async () => {
    const { server, brand, muteBrand, leave, again, text } = await open('en', {
      brands: 2,
      prepare: (one) => one.loseAnswer(),
    });
    await brand();
    await fireEvent.press(muteBrand());
    await leave();
    server.brand(2).consented = true;
    await again();
    expect(server.reads).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: `Cedar Cup, ${text('messages.row.unconfirmed')}` }),
    ).toBeTruthy();
    // It can be settled on the list as well.
    await press(text('prefs.retry'));
    expect(server.posts[1]).toEqual(server.posts[0]);
    expect(server.reads).toHaveLength(2);
    expect(screen.getByText('Saved: Cedar Cup is muted.')).toBeTruthy();
    expect(screen.getByRole('button', { name: `Olive Crumb, ${text('prefs.consent.on')}` })).toBeTruthy();
  });

  it('80A, C5-03: opened again while the earlier read is out, the page reads for itself', async () => {
    const { server, leave, again, text } = await open();
    const held = server.holdRead();
    await returnToApp();
    await leave();
    server.brand(1).consented = true;
    await again();
    const row = { name: `Cedar Cup, ${text('prefs.consent.on')}` };
    expect(screen.getByRole('button', row)).toBeTruthy();
    await act(async () => held.release());
    expect(screen.getByRole('button', row)).toBeTruthy();
    expect(server.reads).toHaveLength(3);
  });

  it('say after a failed read that the page may be out of date, and offer to read again', async () => {
    const { server, text, leave, again } = await open();
    await leave();
    server.failRead();
    await again();
    expect(within(screen.getByTestId('prefs-outdated')).getByRole('alert')).toBeTruthy();
    await press(text('signIn.retry'));
    expect(screen.queryByTestId('prefs-outdated')).toBeNull();
  });
});

describe('C5-F03 and C5-F08: where a result stands', () => {
  it('under the switch it is about, and not on the page of another brand', async () => {
    const { brand, muteBrand, muteProgram, consent, flow } = await open('en', { brands: 2 });
    await brand(2);
    await fireEvent.press(muteProgram(2));
    expect(place('prefs-notice')).toBeGreaterThan(place('Mute Program 2'));
    await fireEvent.press(muteBrand(2));
    expect(screen.getAllByTestId('prefs-notice')).toHaveLength(1);
    expect(place('prefs-notice')).toBeLessThan(place('Mute Program 2'));
    await fireEvent.press(consent());
    expect(place('prefs-notice')).toBeLessThan(place('Mute Olive Crumb'));
    await act(async () => void flow.back());
    await brand(1);
    expect(screen.queryByTestId('prefs-notice')).toBeNull();
  });

  it('of a change that was answered after the customer went on: on the page then open, with its name', async () => {
    const { server, brand, muteBrand, flow } = await open('en', { brands: 2 });
    await brand(1);
    const held = server.holdPost();
    await fireEvent.press(muteBrand(1));
    await act(async () => void flow.back());
    await brand(2);
    await act(async () => held.release());
    expect(screen.getByText('Saved: Cedar Cup is muted.')).toBeTruthy();
    expect(state(muteBrand(2))).toMatchObject({ checked: false, disabled: false });
    expect(server.posts).toHaveLength(1);
  });

  it('a doubt about one brand locks the others, says which it is, and is never sent for another', async () => {
    const { server, text, brand, muteBrand, consent, flow } = await open('en', {
      brands: 2,
      prepare: (one) => one.loseAnswer(),
    });
    await brand(1);
    await fireEvent.press(muteBrand(1));
    await act(async () => void flow.back());
    await brand(2);
    expect(screen.getByText(text('messages.unconfirmed', { action: 'mute Cedar Cup' }))).toBeTruthy();
    for (const control of [consent(), muteBrand(2)]) await fireEvent.press(control);
    expect(server.posts).toHaveLength(1);
    await press(text('prefs.retry'));
    expect(server.posts[1]).toEqual(server.posts[0]);
    expect(server.brands.map(({ brandMuted }) => brandMuted)).toEqual([true, false]);
  });
});

describe('C5-F04 and C5-F05: many brands', () => {
  it('a failed page is said beside its button, and read again from the same place', async () => {
    const { server, text, flow } = await open('en', { brands: 25 });
    server.failRead();
    await press(text('prefs.more'));
    expect(screen.getByRole('alert')).toBeTruthy();
    await press(`${text('signIn.retry')}, ${text('prefs.more')}`);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(server.reads[2]).toBe(server.reads[1]);
    expect(flow.getState().brands).toHaveLength(25);
  });

  it('the list stays drawn under the page of a brand, and that page through a return to the app', async () => {
    const { text, server, flow } = await open('en', { brands: 45 });
    await press(text('prefs.more'));
    await press(text('prefs.more'));
    await act(async () => flow.openBrand(brandId(43)));
    await returnToApp();
    expect(screen.getByRole('header', { name: 'Brand 43 messages' })).toBeTruthy();
    expect(server.reads).toHaveLength(4);
    await act(async () => void flow.back());
    expect(flow.getState().brands).toHaveLength(45);
  });

  it('a brand that is gone closes its page and says so', async () => {
    const { server, brand } = await open('en', { brands: 2 });
    await brand(2);
    server.brands.pop();
    await returnToApp();
    expect(screen.getByRole('header', { name: 'Messages from shops' })).toBeTruthy();
    expect(screen.getByText('Olive Crumb is no longer in your list.')).toBeTruthy();
  });
});

describe.each(LOCALES)('the page about the phone (%s)', (locale) => {
  const openDevice = async (
    permission: OsPermission,
    notifications = new FakeNotificationAdapter(permission),
  ) => {
    const page = await open(locale, { notifications });
    await press(page.text('messages.device.row'));
    return { ...page, notifications };
  };
  it.each<[OsPermission, MessageKey]>([
    ['unavailable', 'prefs.device.unavailable'],
    ['granted', 'prefs.device.granted'],
    ['unknown', 'prefs.device.unknown'],
    ['denied', 'messages.device.denied'],
  ])('%s: says what the adapter reports, opens the settings, and sends nothing', async (permission, key) => {
    const { text, notifications, server } = await openDevice(permission);
    const title = permission === 'denied' ? 'messages.device.deniedTitle' : 'privacy.notifications';
    expect(screen.getByRole('header', { name: text(title) })).toBeTruthy();
    expect(screen.getByText(text(key))).toBeTruthy();
    expect(screen.getByText(text('prefs.device.note'))).toBeTruthy();
    await press(text('messages.device.settings'));
    expect(notifications.opened).toBe(1);
    expect(screen.queryByRole('alert')).toBeNull();
    // Allowed or not: no marketing changes with it.
    notifications.current = 'granted';
    await returnToApp();
    expect(screen.getByText(text('prefs.device.granted'))).toBeTruthy();
    expect(server.posts).toEqual([]);
  });

  it('denied: says only what is known, in the words approved by decision 80A, also with a change in doubt', async () => {
    const approved = {
      en: 'Notifications are disabled on this device. You can enable them in your device settings.',
      ar: 'الإشعارات معطّلة على هذا الجهاز. يمكنك تفعيلها من إعدادات الجهاز.',
    };
    const { text, server, brand, muteBrand } = await open(locale, {
      notifications: new FakeNotificationAdapter('denied'),
      prepare: (one) => one.loseAnswer(),
    });
    await brand();
    await fireEvent.press(muteBrand());
    await press(text('messages.device.row'));
    expect(screen.getByText(approved[locale])).toBeTruthy();
    expect(server.posts).toHaveLength(1);
  });

  it('says when the settings cannot be opened, and when the setting cannot be read (C5-F07)', async () => {
    const broken = new FakeNotificationAdapter();
    broken.permission = async () => Promise.reject(new Error('no answer'));
    broken.openSettings = async () => Promise.reject(new Error('refused'));
    const { text } = await openDevice('unknown', broken);
    expect(screen.getByText(text('messages.device.unread'))).toBeTruthy();
    await press(text('messages.device.settings'));
    expect(screen.getByRole('alert')).toHaveTextContent(text('privacy.settingsFailed'));
  });

  it('goes back to the brand it was opened from, then to the list, then to Profile', async () => {
    const { brand, flow, text, name, onBack } = await open(locale);
    await brand();
    await press(text('messages.device.row'));
    await press(text('signIn.cancel'));
    expect(
      screen.getByRole('header', { name: text('messages.brand.title', { brand: name('Cedar Cup') }) }),
    ).toBeTruthy();
    await press(text('signIn.cancel'));
    expect(flow.getState().page).toEqual({ kind: 'list' });
    expect(onBack).not.toHaveBeenCalled();
    await press(text('signIn.cancel'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe.each(LOCALES)('C5-D08: an unconfirmed change outside its pages (%s)', (locale) => {
  const text = texts(locale);
  const row = (open: boolean) =>
    open ? `${text('profile.messages')}, ${text('messages.profile.unconfirmed')}` : text('profile.messages');

  it('is said on Profile and before signing out, leads back, and stops nobody', async () => {
    const server = preferencesServer(1);
    server.brand(1).consented = true;
    const onSignOut = jest.fn();
    const call = ((method: string, path: string, ...rest: []) =>
      path.startsWith('/v1/me/marketing') || method === 'POST'
        ? server.call(method, path, ...rest)
        : Promise.reject({ code: 'network' })) as CheckoutCall;
    await render(
      <SessionProvider value={{ name: null, busy: false, onLanguage: () => {}, onSignOut }}>
        <CustomerHome locale={locale} call={call} />
      </SessionProvider>,
    );
    await fireEvent.press(screen.getByRole('tab', { name: text('customer.tab.profile') }));
    await press(text('signIn.signOut'));
    expect(screen.queryByRole('alert')).toBeNull();
    await press(text('common.cancel'));
    await press(row(false));
    await fireEvent.press(screen.getByRole('button', { name: /Cedar Cup/ }));
    server.loseAnswer();
    await fireEvent.press(screen.getByRole('switch', { name: new RegExp(text('messages.consent.label')) }));
    await press(text('signIn.cancel'));
    await press(text('signIn.cancel'));

    expect(screen.getByRole('button', { name: row(true) })).toBeTruthy();
    await press(text('signIn.signOut'));
    const action = text('prefs.action.consentOff', { brand: customerUi(locale).name('Cedar Cup') });
    expect(screen.getByRole('alert')).toHaveTextContent(text('messages.signOut.warning', { action }));
    await press(text('common.cancel'));
    await press(text('signIn.signOut'));
    await press(text('messages.signOut.review'));
    // Nothing was sent or given up on the way.
    expect(server.posts).toHaveLength(1);
    await press(text('prefs.retry'));
    expect(server.posts[1]).toEqual(server.posts[0]);
    await press(text('signIn.cancel'));
    expect(screen.getByRole('button', { name: row(false) })).toBeTruthy();

    // In doubt again: signing out still works.
    await press(row(false));
    await fireEvent.press(screen.getByRole('button', { name: /Cedar Cup/ }));
    server.loseAnswer();
    await fireEvent.press(screen.getByRole('switch', { name: new RegExp(text('messages.consent.label')) }));
    await press(text('signIn.cancel'));
    await press(text('signIn.cancel'));
    await press(text('signIn.signOut'));
    await act(() => new Promise((done) => setTimeout(done, 350)));
    await press(text('signIn.signOut'));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
