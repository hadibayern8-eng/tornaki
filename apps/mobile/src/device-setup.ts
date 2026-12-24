import { uuid } from 'expo';
import { Linking, Platform } from 'react-native';
import appConfig from '../app.json';
import type { CheckoutCall } from './checkout-flow';
import { createDeviceRegistration } from './device-registration';
import { createInstallation, type KeyValueStore } from './installation';
import { unavailableNotifications, type NotificationAdapter } from './notifications';
import { secureStorage } from './session';

/**
 * The app's real wiring of device registration (owner decision 61): the installation identity in the device's
 * secure storage (beside, never inside, the session), the honest notification adapter of this Expo Go build,
 * and React Native's own settings link. Kept out of the screens so they stay testable with fakes.
 */
const installationStore: KeyValueStore = {
  getItemAsync: (key) => secureStorage.get(key),
  setItemAsync: (key, value) => secureStorage.set(key, value),
};

/**
 * `uuid.v4` is Expo's native version 4 UUID, 122 random bits from the platform's secure generator (Android
 * `UUID.randomUUID()`, which uses SecureRandom; iOS `UUID()`). It throws where the native module is missing
 * and never falls back to `Math.random` (owner decision 62, P06-12).
 */
export const appInstallation = createInstallation(installationStore, () => `i-${uuid.v4()}`);

export const appNotifications: NotificationAdapter = unavailableNotifications(() => Linking.openSettings());

export const APP_VERSION: string = appConfig.expo.version;

export function appDeviceRegistration(call: CheckoutCall, language: () => 'en' | 'ar') {
  return createDeviceRegistration({
    call,
    installation: appInstallation,
    notifications: appNotifications,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    appVersion: APP_VERSION,
    language,
  });
}
