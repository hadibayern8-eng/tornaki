import type { Locale } from '@tornaki/i18n';
import { useEffect, useState } from 'react';

/** What the frame of every checkout page takes (AppScreen.tsx). */
export interface Frame {
  locale: Locale;
  back: { onPress: () => void; held: boolean };
}

/** The phone's time, each second while something counts down. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
