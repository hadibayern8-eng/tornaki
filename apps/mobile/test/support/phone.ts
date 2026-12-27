import type { ClockReading } from '../../src/rewards/code-time';
import { NOW } from './cards';

/**
 * A phone and a server with clocks a test controls (owner decision 68A, C2-01). `pass` is time in use;
 * `sleep` is time the phone spends suspended, when its steady clock stands still as on Android; `setClock`
 * is someone, or the network, moving the phone's clock.
 */
export function simulatedPhone({ ahead = 0 }: { ahead?: number } = {}) {
  let server = Date.parse(NOW);
  const clocks: ClockReading = { steady: 50_000, wall: server + ahead };
  return {
    clocks: () => ({ ...clocks }),
    pass(ms: number) {
      server += ms;
      clocks.steady += ms;
      clocks.wall += ms;
    },
    sleep(ms: number) {
      server += ms;
      clocks.wall += ms;
    },
    setClock(ms: number) {
      clocks.wall += ms;
    },
    /** A steady clock that lost its place, or cannot be read. */
    breakSteady(steady: number) {
      clocks.steady = steady;
    },
    server: () => server,
    serverIso: (offset = 0) => new Date(server + offset).toISOString(),
  };
}
export type SimulatedPhone = ReturnType<typeof simulatedPhone>;
export const MINUTE = 60_000;
