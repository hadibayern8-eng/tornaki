import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, render, screen } from '@testing-library/react-native';
import { Pressable } from 'react-native';
import { encodeSession, SESSION_KEY } from '../../src/credential-format';
import { LANGUAGE_KEY } from '../../src/device-settings';
import { SignInScreen } from '../../src/SignInScreen';
import { BACK_REPEAT_MS } from '../../src/ui/back';
import { usedPhone } from '../support/controls';
import { FakeApi } from '../support/fake-api';
import { Finger, screenReaderPress } from '../support/finger';
import { REPORTS, reportPath, reportsPage, standing } from '../support/reports';

/**
 * Owner decision 73A, C4.1-02: a button that appears where the last one was pressed must not take the rest of that
 * gesture. Time stands still unless a test moves it, and every touch goes through React Native's own press handling
 * from its first contact to its end, so a gesture can cross the end of the protected time. Synthetic data only.
 */
const mockDevice = { api: new FakeApi(), storage: usedPhone() };
jest.mock('../../src/transport', () => ({
  createTransport: () => ({
    http: (...args: Parameters<FakeApi['http']>) => mockDevice.api.http(...args),
    call: (...args: Parameters<FakeApi['call']>) => mockDevice.api.call(...args),
  }),
}));
jest.mock('../../src/session', () => ({
  writtenToDisk: async () => {},
  secureStorage: {
    get: (key: string) => mockDevice.storage.get(key),
    set: (key: string, value: string) => mockDevice.storage.set(key, value),
    delete: (key: string) => mockDevice.storage.delete(key),
  },
}));

const DELETION = '/v1/me/deletion-request';
const ESCALATE = `POST ${reportPath(90)}/escalation`;
const ASSIGNMENTS = 'GET /v1/me/assignments';
const deletion = (request: object | null = null) => ({
  request,
  pending: { pendingRewards: 2, openComplaints: 1, pendingOutageClaims: 0 },
  processing: 'awaiting_retention_rules',
  recentlyAuthenticated: true,
});
const RECEIVED = deletion({
  reference: 'D7K2PX9Q',
  status: 'received',
  channel: 'app',
  receivedAt: '2026-12-14T09:30:00.000Z',
});

let api: FakeApi;
beforeEach(() => {
  jest.useFakeTimers();
  api = mockDevice.api = new FakeApi();
  mockDevice.storage = usedPhone();
  mockDevice.storage.entries.set(LANGUAGE_KEY, 'en');
  api.data.set(`GET ${DELETION}`, () => deletion());
  api.data.set(`POST ${DELETION}`, () => RECEIVED);
  api.data.set(`GET ${REPORTS}?limit=20`, () => reportsPage([standing('waiting')]));
  api.data.set(`GET ${reportPath(90)}`, () => standing('waiting'));
  api.data.set(ESCALATE, () => standing('support'));
});
afterEach(() => void jest.useRealTimers());

/** Every answer that is ready arrives; no time passes. */
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
  });
const pass = async (ms: number) => {
  await act(async () => jest.advanceTimersByTime(ms));
  await settle();
};
const named = (name: string | RegExp) => screen.getByRole('button', { name });
/** An ordinary tap, long after its page appeared. */
async function tap(name: string | RegExp) {
  await pass(1_000);
  const finger = new Finger(named(name));
  await finger.down();
  await finger.up();
  await settle();
}
async function openApp() {
  mockDevice.storage.entries.set(
    SESSION_KEY,
    encodeSession(FakeApi.stored(api.issue(), 'Synthetic Customer 1')),
  );
  await render(<SignInScreen />);
  await settle();
}
async function openProfile() {
  await openApp();
  const finger = new Finger(screen.getByRole('tab', { name: 'Profile' }));
  await finger.down();
  await finger.up();
  await settle();
}

interface Place {
  name: string;
  /** What the red or dark button is called. */
  button: string;
  /** Goes to the page before it. */
  before: () => Promise<void>;
  /** Opens it, by a tap that ends now: the time of the page starts here. */
  open: () => Promise<void>;
  /** The request that must not leave by accident. */
  request: string;
}
const PLACES: Place[] = [
  {
    name: 'the deletion request',
    button: 'Submit request',
    before: async () => {
      await tap('Privacy & permissions');
      await tap('Delete account');
    },
    open: () => tap('Continue'),
    request: `POST ${DELETION}`,
  },
  {
    name: 'the question before signing out',
    button: 'Sign out',
    before: async () => {},
    open: () => tap('Sign out'),
    request: 'DELETE /v1/session',
  },
  {
    // A report is never escalated by the press that opened the question, or by any before it (decision 85, C7-D04).
    name: 'the escalation of a report',
    button: 'Yes, escalate',
    before: async () => {
      await tap('Your reports');
      await tap(/^Coffee card/);
    },
    open: () => tap('Escalate to support'),
    request: ESCALATE,
  },
];

describe('what React Native makes of a touch', () => {
  /** What a plain Pressable reports, in order. */
  async function pressable() {
    const seen: string[] = [];
    await render(
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Plain"
        onPressIn={() => seen.push('in')}
        onPressOut={() => seen.push('out')}
        onPress={() => seen.push('press')}
      />,
    );
    return { seen, finger: new Finger(named('Plain')) };
  }

  it('a short tap: in, press, and out only later', async () => {
    const { seen, finger } = await pressable();
    await finger.down();
    expect(seen).toEqual(['in']);
    await pass(50);
    await finger.up();
    expect(seen).toEqual(['in', 'press']);
    await pass(80);
    expect(seen).toEqual(['in', 'press', 'out']);
  });

  it('a longer one: in, out, press, also after half a second', async () => {
    for (const held of [150, 900]) {
      const { seen, finger } = await pressable();
      await finger.down();
      await pass(held);
      await finger.up();
      expect(seen).toEqual(['in', 'out', 'press']);
      await screen.unmount();
    }
  });

  it('taken away by the system: in and out, no press', async () => {
    const { seen, finger } = await pressable();
    await finger.down();
    await pass(150);
    await finger.cancel();
    await pass(200);
    expect(seen).toEqual(['in', 'out']);
  });

  it('slid off and back on: a second in within the one touch', async () => {
    const { seen, finger } = await pressable();
    await finger.down();
    await pass(150);
    await finger.leave();
    await finger.enter();
    await pass(150);
    await finger.up();
    expect(seen).toEqual(['in', 'out', 'in', 'out', 'press']);
  });

  it('a screen reader: the press alone', async () => {
    const { seen } = await pressable();
    await screenReaderPress(named('Plain'));
    expect(seen).toEqual(['press']);
  });
});

describe.each(PLACES)('$name', ({ button, before, open, request }) => {
  const sent = () => api.count(request);
  const arrive = async () => {
    await openProfile();
    await before();
    await open();
    expect(named(button)).toBeTruthy();
    expect(sent()).toBe(0);
  };

  it.each<[string, number, number, number]>([
    // What it is, when the finger comes down, when it goes up, requests.
    ['a second press at once', 0, 50, 0],
    ['down and up before the time is over', 100, 250, 0],
    ['down before, up after (the reported case)', 200, 350, 0],
    ['down one millisecond before, up after', BACK_REPEAT_MS - 1, BACK_REPEAT_MS + 100, 0],
    ['a long press from before', 100, 1_500, 0],
    ['down exactly when it is over', BACK_REPEAT_MS, BACK_REPEAT_MS + 80, 1],
    ['a deliberate press', 800, 900, 1],
    ['a deliberate long press', 800, 2_000, 1],
  ])('%s: down at %i ms, up at %i ms sends %i', async (_, downAt, upAt, expected) => {
    await arrive();
    await pass(downAt);
    const finger = new Finger(named(button));
    await finger.down();
    await pass(upAt - downAt);
    await finger.up();
    await pass(1_000);
    expect(sent()).toBe(expected);
  });

  it('after an ignored gesture the next deliberate one counts, once', async () => {
    await arrive();
    await pass(200);
    const finger = new Finger(named(button));
    await finger.down();
    await pass(150);
    await finger.up();
    expect(sent()).toBe(0);
    await finger.down();
    await pass(60);
    await finger.up();
    await pass(1_000);
    expect(sent()).toBe(1);
  });

  it('a touch from before does not count after sliding off and back on', async () => {
    await arrive();
    await pass(200);
    const finger = new Finger(named(button));
    await finger.down();
    await pass(50);
    await finger.leave();
    await pass(100);
    await finger.enter();
    await pass(200);
    await finger.up();
    await pass(1_000);
    expect(sent()).toBe(0);
  });

  it.each([
    ['begun before', 100],
    ['begun after', 500],
  ])('a cancelled gesture %s sends nothing, and neither helps nor blocks the next', async (_, downAt) => {
    await arrive();
    await pass(downAt);
    const finger = new Finger(named(button));
    await finger.down();
    await pass(400);
    await finger.cancel();
    await pass(1_000);
    expect(sent()).toBe(0);
    await screenReaderPress(named(button));
    await pass(0);
    expect(sent()).toBe(1);
  });

  it('a cancelled gesture does not let one through that begins too early', async () => {
    await arrive();
    await pass(20);
    const finger = new Finger(named(button));
    await finger.down();
    await finger.cancel();
    await pass(180);
    await finger.down();
    await pass(200);
    await finger.up();
    await pass(1_000);
    expect(sent()).toBe(0);
  });

  it('rapid taps: none of the protected time, and then one request', async () => {
    const answer = api.hold(request);
    await arrive();
    const finger = new Finger(named(button));
    for (let at = 0; at < BACK_REPEAT_MS - 40; at += 60) {
      await finger.down();
      await pass(30);
      await finger.up();
      await pass(30);
    }
    expect(sent()).toBe(0);
    await pass(100);
    for (let n = 0; n < 5; n += 1) {
      await finger.down();
      await pass(20);
      await finger.up();
      await pass(20);
    }
    await act(async () => answer.release());
    await settle();
    expect(sent()).toBe(1);
  });

  it('left and opened again, the time starts again', async () => {
    await arrive();
    await tap('Back');
    await open();
    await pass(200);
    const finger = new Finger(named(button));
    await finger.down();
    await pass(200);
    await finger.up();
    await pass(1_000);
    expect(sent()).toBe(0);
  });

  it('a screen reader counts as before: not in the protected time, then at once', async () => {
    await arrive();
    await pass(BACK_REPEAT_MS - 1);
    await screenReaderPress(named(button));
    expect(sent()).toBe(0);
    expect(named(button).props.accessibilityState).toMatchObject({ disabled: false });
    await pass(1);
    await screenReaderPress(named(button));
    await settle();
    expect(sent()).toBe(1);
  });
});

it('the button for staff is as it was: it signs out at the first touch', async () => {
  api.data.set(ASSIGNMENTS, () => ({
    assignments: [
      { role: 'cashier', retailer: { id: 'r1', name: 'Retailer B' }, shop: { id: 's1', name: 'Shop 1' } },
    ],
  }));
  await openApp();
  const finger = new Finger(named('Sign out'));
  await finger.down();
  await finger.up();
  await settle();
  expect(api.count('DELETE /v1/session')).toBe(1);
});
