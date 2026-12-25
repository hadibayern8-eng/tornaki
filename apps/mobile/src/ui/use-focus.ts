import { useState } from 'react';

/** Whether a control holds the input focus, with the two handlers that follow it. */
export function useFocus() {
  const [focused, setFocused] = useState(false);
  return { focused, focusHandlers: { onFocus: () => setFocused(true), onBlur: () => setFocused(false) } };
}
