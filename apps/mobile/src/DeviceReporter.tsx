import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { Locale } from '@tornaki/i18n';
import type { CheckoutCall } from './checkout-flow';
import { appDeviceRegistration } from './device-setup';

/**
 * Registers this installation for the signed-in customer's session (owner decision 61; decision 59 for the
 * zone): at start (which is also right after sign-in, since the signed-in area is mounted per session) and at
 * every return to the foreground. Renders nothing. Unmounting it (sign-out, another account) closes the
 * registration, so nothing more is sent for that session; the server detaches the binding at sign-out.
 *
 * `language` is the one that may be reported, not the one shown (language.ts, `known`). A change of it is sent
 * with the next of those two moments, never by itself.
 */
export function DeviceReporter({ language, call }: { language: Locale | undefined; call: CheckoutCall }) {
  const latest = useRef(language);
  latest.current = language;
  const [registration] = useState(() => appDeviceRegistration(call, () => latest.current));
  useEffect(() => {
    void registration.report('start');
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') void registration.report('resume');
    });
    return () => {
      subscription.remove();
      registration.close();
    };
  }, [registration]);
  return null;
}
