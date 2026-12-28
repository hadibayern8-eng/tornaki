import { useEffect, useState } from 'react';
import { readClocks } from '../clocks';
import { waitLeft, type Wait } from './resend-wait';

/** The milliseconds left of a wait, counted down while the page is shown. Asks the clocks, not the ticks. */
export function useWaitLeft(wait: Wait | null): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!wait) return;
    const timer = setInterval(() => {
      tick((count) => count + 1);
      if (waitLeft(wait, readClocks()) === 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [wait]);
  return waitLeft(wait, readClocks());
}
