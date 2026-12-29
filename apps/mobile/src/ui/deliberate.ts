import { useState } from 'react';
import { BACK_REPEAT_MS } from './back';

/**
 * For a button that decides something and appears where the last one was pressed: a press right after it appeared
 * belongs to the press before it, and does nothing. The time counts from when the calling component is first shown.
 */
export function useDeliberate(): (act: () => void) => void {
  const [shownAt] = useState(() => performance.now());
  return (act) => {
    if (performance.now() - shownAt >= BACK_REPEAT_MS) act();
  };
}
