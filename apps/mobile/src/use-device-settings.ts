import { useEffect, useState, useSyncExternalStore } from 'react';
import { appLanguage, appWelcome } from './device-setup';
import type { SignInFlow } from './sign-in-flow';
import { hasMetSession } from './welcome';

/** The app's language, read once at the start. */
export function useLanguage() {
  const [language] = useState(appLanguage);
  useEffect(() => {
    void language.load();
  }, [language]);
  return { language, ...useSyncExternalStore(language.subscribe, language.getState) };
}

/** Whether the welcome page is due. A session met on this phone passes it. */
export function useWelcome(flow: SignInFlow) {
  const [welcome] = useState(appWelcome);
  useEffect(() => {
    void welcome.load();
    return flow.subscribe(() => {
      if (hasMetSession(flow.getState())) welcome.pass();
    });
  }, [flow, welcome]);
  return { welcome, state: useSyncExternalStore(welcome.subscribe, welcome.getState) };
}
