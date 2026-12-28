import { SETTING_DEADLINE_MS, type Setting } from './device-settings';
import { inTime } from './request-deadline';
import type { SignInState } from './sign-in-flow';
import { createStore } from './store';

/**
 * Whether the welcome page is still to be shown (owner decision 70, D5), free of React Native. `due` only when
 * storage certainly holds no mark: a phone that cannot tell goes straight to sign-in.
 */
export type WelcomeState = 'loading' | 'due' | 'passed';

export type Welcome = ReturnType<typeof createWelcome>;

export function createWelcome(setting: Setting) {
  const store = createStore<WelcomeState>('loading');
  let kept = false;
  return {
    getState: store.get,
    subscribe: store.subscribe,

    async load() {
      const reading = await inTime(setting.read(), SETTING_DEADLINE_MS, { kind: 'failed' as const });
      kept ||= reading.kind === 'stored';
      // Passed meanwhile: it stays so, whatever was stored.
      if (store.get() === 'loading') store.set(reading.kind === 'absent' ? 'due' : 'passed');
    },

    /** Not shown again: at once while the app runs, and after a restart if the phone keeps the mark. */
    pass() {
      if (store.get() !== 'passed') store.set('passed');
      if (kept) return;
      kept = true;
      void setting.save('passed');
    },
  };
}

/** Somebody is, or was, signed in on this phone: it needs no welcome, also after an update of the app. */
export const hasMetSession = ({ step, notice }: SignInState): boolean =>
  notice !== null || step.kind === 'done' || step.kind === 'signingOut' || step.kind === 'signOutFailed';
