import type { Cards, Loadable, ProgramDetail } from '../customer-flow';
import { createStore } from '../store';
import { homeContent } from './home-content';

/**
 * When Home asks the server, and what it knows beyond the wallet's own cards (owner decision 87, Stage C8), free of
 * React Native. The cards stay in customer-flow.ts, the only place that reads and orders them; the rules of what is
 * shown are in home-content.ts. Here:
 *
 * - One reading is the cards and the mark of the notices at the same time, and then the program of the one card shown:
 *   whether it can earn now is not in the wallet's answer. Each part fails alone.
 * - Readings asked for while one is on its way join it. Only a return from the background starts another
 *   (`startAnew`), since the one before may be older than what happened meanwhile.
 * - Returning to Home from one of its pages asks for nothing, unless the app was away, something was recorded since,
 *   a deadline shown has passed, or cards are still missing. There is no timer that asks by itself.
 */

/** Whether the card shown can earn now. `unknown`: it could not be asked; then nothing is encouraged. */
export type Earning =
  | { programId: string; status: 'checking' | 'unknown' }
  | { programId: string; status: 'known'; detail: ProgramDetail };

export interface HomeReading {
  reading: boolean;
  earning: Earning | null;
}

/** The choice of the card can change with what its program says; it is followed this often, and not without end. */
const MOST_PROGRAMS = 3;

/** Left after a deadline before the server is asked: its clock and the phone's count are not the same. */
export const DEADLINE_MARGIN_MS = 2_000;

export type HomeReader = ReturnType<typeof createHomeReader>;

export function createHomeReader(input: {
  cards: () => Cards;
  /** The server's time as the phone can best tell. */
  now: () => number;
  /** The server's time when the cards shown were read; null before that. */
  readAt: () => number | null;
  /** All current cards up to the bound, from the newest or from where they stopped. */
  readCards: (fresh: boolean) => Promise<void>;
  /** Whether that bound leaves something to read. */
  canContinue: () => boolean;
  readMark: () => Promise<void>;
  /** The program, checked and merged into the cards; null when a later answer about it is known. */
  readProgram: (programId: string) => Promise<Loadable<ProgramDetail> | null>;
}) {
  const store = createStore<HomeReading>({ reading: false, earning: null });
  const state = store.get;
  let closed = false;
  let latest = 0;
  let flight: Promise<void> | null = null;
  let outdated = false;
  const patch = (next: Partial<HomeReading>) => {
    if (!closed) store.set({ ...state(), ...next });
  };
  const content = () => homeContent(input.cards(), input.now());

  async function readEarning(mine: number) {
    for (let asked = 0; asked < MOST_PROGRAMS; asked += 1) {
      const programId = content().card?.id;
      if (programId === undefined) return patch({ earning: null });
      const { earning } = state();
      // What was known of the same card stays while it is asked again.
      if (earning?.programId !== programId || earning.status !== 'known')
        patch({ earning: { programId, status: 'checking' } });
      const answer = await input.readProgram(programId);
      if (mine !== latest || closed) return;
      // A good answer came through `learn` at once, as did a later one about the same program.
      if (answer?.status === 'error') patch({ earning: { programId, status: 'unknown' } });
      else if (state().earning?.status === 'checking') patch({ earning: { programId, status: 'unknown' } });
      // The program said more about the card than the wallet did: another one may be nearer now.
      if (content().card?.id === programId) return;
    }
  }

  /** `all`: everything anew. `rest`: the cards still missing. `card`: only the program of the card shown. */
  function read(what: 'all' | 'rest' | 'card'): Promise<void> {
    if (flight) return flight;
    const mine = (latest += 1);
    if (what === 'all') outdated = false;
    patch({ reading: true });
    const cards = what === 'card' ? Promise.resolve() : input.readCards(what === 'all');
    const program = cards.then(() => {
      if (mine === latest && !closed && input.cards().loaded) return readEarning(mine);
    });
    const running = Promise.all([program, what === 'all' ? input.readMark() : undefined]).then(() => {
      if (mine !== latest) return;
      flight = null;
      patch({ reading: false });
    });
    flight = running;
    return running;
  }
  const refresh = () => read('all');

  /** Something shown when the cards were read has ended since. */
  function deadlinePassed() {
    const at = input.readAt();
    const first = at === null ? null : homeContent(input.cards(), at).nextDeadline;
    return first !== null && first + DEADLINE_MARGIN_MS <= input.now();
  }

  return {
    getState: store.get,
    subscribe: store.subscribe,
    refresh,
    /** Try again: what failed. The cards already there are not asked for again when only later ones are missing. */
    retry: () => read(!input.cards().loaded || input.cards().stale === true ? 'all' : 'rest'),
    /** Home is in front again: as it was left, unless it can no longer be true. */
    resume(): Promise<void> {
      const { loaded, loading, error, stale } = input.cards();
      if (outdated || (!loaded && !loading) || deadlinePassed()) return refresh();
      if (!loaded || loading) return Promise.resolve();
      if (!error && !stale && input.canContinue()) return read('rest');
      // A card was completed or its reward collected meanwhile: the one shown now is not known yet.
      const card = content().card?.id;
      return card !== undefined && state().earning?.programId !== card ? read('card') : Promise.resolve();
    },
    /** It is read again when it is next in front. */
    markOutdated() {
      outdated = true;
    },
    /** A program read for its own page says the same about the card on Home, later. */
    learn(detail: ProgramDetail) {
      if (state().earning?.programId === detail.program.id)
        patch({ earning: { programId: detail.program.id, status: 'known', detail } });
    },
    /** What was asked before the app left the front does not answer for now. */
    startAnew() {
      latest += 1;
      flight = null;
      patch({ reading: false });
    },
    /** The session ended or changed. */
    dispose() {
      latest += 1;
      flight = null;
      patch({ reading: false, earning: null });
      closed = true;
    },
  };
}
