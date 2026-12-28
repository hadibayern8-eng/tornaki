/**
 * The phone's two clocks (owner decision 68A, C2-01), free of React Native. `steady` (`performance.now()`)
 * cannot be set by anyone, but may stand still while the phone sleeps; `wall` (`Date.now()`) goes on during
 * sleep, but can be set.
 */
export interface ClockReading {
  steady: number;
  wall: number;
}

export const readClocks = (): ClockReading => ({ steady: performance.now(), wall: Date.now() });
