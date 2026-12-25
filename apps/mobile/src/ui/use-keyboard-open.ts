import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/** The same moments KeyboardAvoidingView acts on, so both change the page in one step. */
const [SHOW, HIDE] =
  Platform.OS === 'ios'
    ? (['keyboardWillShow', 'keyboardWillHide'] as const)
    : (['keyboardDidShow', 'keyboardDidHide'] as const);

/** Whether the on-screen keyboard takes part of the screen. */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const subscriptions = [
      Keyboard.addListener(SHOW, () => setOpen(true)),
      Keyboard.addListener(HIDE, () => setOpen(false)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);
  return open;
}
