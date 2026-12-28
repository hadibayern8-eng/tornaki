import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, render } from '@testing-library/react-native';
import { CodeField } from '../../src/sign-in/CodeField';

/**
 * When the code field asks for the keyboard (owner decision 71). The page may appear a moment before the
 * request behind it has ended; Android refuses the focus of a field that is still disabled. The keyboard
 * itself is observed on the emulator.
 */
const { focus } = jest.requireActual<{ default: { focus: jest.Mock } }>(
  '@react-native/jest-preset/jest/MockNativeMethods',
).default;
const field = (disabled: boolean) => (
  <CodeField value="" invalid={false} disabled={disabled} onChange={() => {}} />
);
const nextFrame = () => act(async () => void jest.advanceTimersByTime(50));

beforeEach(() => {
  jest.useFakeTimers();
  focus.mockClear();
});
afterEach(() => void jest.useRealTimers());

describe('the focus of the code field', () => {
  it('comes with a field that can be used', async () => {
    await render(field(false));
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('waits until a disabled field can be used, and is not taken again after a check', async () => {
    const page = await render(field(true));
    await nextFrame();
    expect(focus).not.toHaveBeenCalled();
    await page.rerender(field(false));
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);
    await page.rerender(field(true));
    await page.rerender(field(false));
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);
  });
});
