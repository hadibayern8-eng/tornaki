import { jest } from '@jest/globals';
import { act } from '@testing-library/react-native';
import { BACK_REPEAT_MS } from '../../src/ui/back';

/**
 * Opens a page whose button waits before it answers (src/ui/DeliberateButton.tsx) and lets exactly that time pass,
 * for tests about what comes after it. The clocks stay those of the test.
 */
export async function openAndWait(open: () => Promise<unknown>) {
  jest.useFakeTimers({ doNotFake: ['Date', 'performance'] });
  try {
    await open();
    await act(async () => void jest.advanceTimersByTime(BACK_REPEAT_MS));
  } finally {
    jest.useRealTimers();
  }
}
