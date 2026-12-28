import type { ClockReading } from '../clocks';

/**
 * How long until another code may be asked for (owner decision 70, D7), free of React Native. The server alone
 * decides: a request that comes too early is refused with the true wait, which is then shown. So this count may
 * end a little early, and never late: it takes the clock that says more time has passed. A phone's clock that
 * was set back, or stands still in sleep, cannot hold the customer on the page.
 */
export interface Wait {
  ms: number;
  from: ClockReading;
}

/** The server's wait between two codes for one number (`CHALLENGE_POLICY.resendAfterMs`). */
export const RESEND_WAIT_MS = 60_000;

/**
 * The wait after a code was opened. The server names the moment by its own clock. The phone's may differ, so
 * its reading counts only within what is certain: the wait began after the request left and before the answer
 * came.
 */
export function waitAfterCode(resendAvailableAt: string, sent: ClockReading, now: ClockReading): Wait {
  const underway = Math.max(0, now.steady - sent.steady);
  const least = Math.max(0, RESEND_WAIT_MS - underway);
  const named = Date.parse(resendAvailableAt) - now.wall;
  return { ms: Math.min(RESEND_WAIT_MS, Math.max(least, named)), from: now };
}

/** The wait the server gave with a refusal, or its usual one. */
export function waitAfterRefusal(seconds: unknown, now: ClockReading): Wait {
  const given = typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0;
  return { ms: given ? seconds * 1000 : RESEND_WAIT_MS, from: now };
}

/** Milliseconds left; 0 when another code may be asked for. */
export function waitLeft(wait: Wait | null, now: ClockReading): number {
  if (!wait) return 0;
  const left = wait.ms - Math.max(now.steady - wait.from.steady, now.wall - wait.from.wall);
  return left > 0 ? left : 0;
}

/** `00:45`, or `1:05:00` for the longer waits of the hourly and daily limits. */
export function waitText(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const rest = `${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}
