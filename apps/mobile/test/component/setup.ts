import { jest } from '@jest/globals';

/** Every screen reads the safe area, which no test has: the package's own stand-in, all insets 0. */
jest.mock(
  'react-native-safe-area-context',
  () => (jest.requireActual('react-native-safe-area-context/jest/mock') as { default: object }).default,
);
