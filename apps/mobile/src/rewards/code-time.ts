import { REQUEST_MS } from '../request-deadline';

/**
 * How long a pickup code can still be shown (owner decision 68A, C2-01), free of React Native. The server
 * decides when a code ends; the phone only counts from a moment the server named. The phone has two clocks,
 * and neither is enough alone:
 *
 * - `steady` (`performance.now()`) cannot be set by anyone, but may stand still while the phone sleeps: on
 *   Android it does. Time passed is therefore never less than it says.
 * - `wall` (`Date.now()`) goes on during sleep, but the customer or the network can set it. A time zone does
 *   not change it.
 *
 * While both say the same, that is the time passed. Once they differ, the phone slept or its clock was set,
 * and it cannot tell which: the time passed is unknown until the server names a moment again.
 *
 * That they agree proves nothing once the app was in the background: a sleep and a clock set back by as much
 * look like no time at all. The app then marks its code `unchecked` (owner decision 68B, C2-03).
 */
export interface ClockReading {
  steady: number;
  wall: number;
}

export const readClocks = (): ClockReading => ({ steady: performance.now(), wall: Date.now() });

/**
 * A time the server named in an answer, with the clocks as the request left. The answer took time, so the
 * server's clock is never later than what is counted from here: a slow network only shortens a code.
 */
export interface ServerMoment {
  serverMs: number;
  at: ClockReading;
}

/** Corrections of the network's time and drift stay below this; a sleep or a changed clock that matters does not. */
export const CLOCKS_AGREE_MS = 2_000;

/** The server's time now, at the latest; null when the phone cannot tell. */
export function serverTime({ serverMs, at }: ServerMoment, now: ClockReading): number | null {
  const steady = now.steady - at.steady;
  const wall = now.wall - at.wall;
  // Written so that a reading that is no number fails it too.
  const agree = steady >= 0 && Math.abs(wall - steady) <= CLOCKS_AGREE_MS;
  return agree ? serverMs + Math.max(steady, wall) : null;
}

/** A code in the app's memory, and what its end is counted from. */
export interface IssuedCode {
  code: string;
  expiresAt: string;
  from: ServerMoment;
  /** The clocks disagreed, or the app was in the background: only the server can say how long is left. */
  unchecked?: true;
}

/** The server's time now, at the earliest: the steady clock never counts time that did not pass. */
const leastTime = ({ serverMs, at }: ServerMoment, now: ClockReading) => serverMs + (now.steady - at.steady);

/**
 * Milliseconds left until the code or its reward's deadline ends, whichever is first: 0 when it certainly
 * ended, null when the phone cannot tell.
 */
export function timeLeft(issued: IssuedCode, deadline: string | null, now: ClockReading): number | null {
  const end = Math.min(Date.parse(issued.expiresAt), deadline === null ? Infinity : Date.parse(deadline));
  if (leastTime(issued.from, now) >= end) return 0;
  const time = issued.unchecked ? null : serverTime(issued.from, now);
  return time === null ? null : Math.max(0, end - time);
}

/**
 * The code counted from a later answer of the server. One the phone could still count keeps the stricter
 * count, so an answer never gives it more time; one it could not is known again, but never with more time
 * than the steady clock proves is gone. An answer that names a time already past is no use: the code stays
 * as it was. Two honest counts differ by what a request may take, because each starts as its request leaves.
 */
export function countedFrom(issued: IssuedCode, moment: ServerMoment, now: ClockReading): IssuedCode {
  const read = serverTime(moment, now);
  if (read === null) return issued;
  const known = issued.unchecked ? null : serverTime(issued.from, now);
  if (known !== null && known >= read) return issued;
  const least = leastTime(issued.from, now);
  if (read < least - REQUEST_MS) return issued;
  const { code, expiresAt } = issued;
  return { code, expiresAt, from: read < least ? { serverMs: least, at: now } : moment };
}
