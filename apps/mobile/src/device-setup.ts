import { uuid } from 'expo';
import { Linking, Platform } from 'react-native';
import appConfig from '../app.json';
import type { CheckoutCall } from './checkout-flow';
import { createDeviceRegistration } from './device-registration';
import { createSetting, LANGUAGE_KEY, WELCOME_KEY, type SettingStore } from './device-settings';
import { createInstallation, type KeyValueStore } from './installation';
import { createLanguage, type Language } from './language';
import { unavailableNotifications, type NotificationAdapter } from './notifications';
import { secureStorage, writtenToDisk } from './session';
import { createWelcome } from './welcome';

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

/** The phone's own settings (owner decision 70): beside, never inside, the session. */
const settings: SettingStore = {
  get: secureStorage.get,
  set: secureStorage.set,
  written: () => writtenToDisk(),
};
export const appLanguage = () => createLanguage(createSetting(settings, LANGUAGE_KEY));
export const appWelcome = () => createWelcome(createSetting(settings, WELCOME_KEY));

export function appDeviceRegistration(call: CheckoutCall, language: Language['toReport']) {
  return createDeviceRegistration({
    call,
    installation: appInstallation,
    notifications: appNotifications,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    appVersion: APP_VERSION,
    language,
  });
}
