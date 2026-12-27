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
  /** The clocks disagreed once: only the server can say again how long is left. */
  unchecked?: true;
}

/**
 * Milliseconds left until the code or its reward's deadline ends, whichever is first: 0 when it certainly
 * ended, null when the phone cannot tell.
 */
export function timeLeft(issued: IssuedCode, deadline: string | null, now: ClockReading): number | null {
  const end = Math.min(Date.parse(issued.expiresAt), deadline === null ? Infinity : Date.parse(deadline));
  const { serverMs, at } = issued.from;
  if (serverMs + (now.steady - at.steady) >= end) return 0;
  const time = issued.unchecked ? null : serverTime(issued.from, now);
  return time === null ? null : Math.max(0, end - time);
}

/**
 * The code counted from a later answer of the server. One the phone could still count keeps the stricter
 * count, so an answer never gives it more time; one it could not is known again.
 */
export function countedFrom(issued: IssuedCode, moment: ServerMoment, now: ClockReading): IssuedCode {
  const read = serverTime(moment, now);
  if (read === null) return issued;
  const known = issued.unchecked ? null : serverTime(issued.from, now);
  if (known !== null && known >= read) return issued;
  const { code, expiresAt } = issued;
  return { code, expiresAt, from: moment };
}
