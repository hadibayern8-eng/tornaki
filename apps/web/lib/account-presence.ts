import type { Continuity } from './session-client';

/**
 * Whether a page may show its account's data (owner decisions 45 and 46, P04-13 and P04-18; section 5
 * of docs/decisions/0005). A page that was hidden or restored could have missed a sign-out, so it shows
 * nothing private until the API confirms the account again:
 * - checking: hidden, or asking now;
 * - unconfirmed: no answer in time. The person can ask again.
 */
export type Presence = 'confirmed' | 'checking' | 'unconfirmed';

/**
 * The rules only, without the browser's events (`useAccount` has them). One question is on its way at a
 * time. Hiding makes it too old to trust, so it is asked once more, however often the page was hidden and
 * shown meanwhile.
 */
export class AccountPresence {
  #visible = true;
  #hides = 0;
  /** Only the latest resume may show anything. */
  #turn = 0;
  #asking: Promise<Continuity> | null = null;

  constructor(
    private readonly ask: () => Promise<Continuity>,
    private readonly show: (presence: Presence, answer?: Continuity) => void,
    private readonly waitMs: number,
  ) {}

  hide(): void {
    this.#visible = false;
    this.#hides += 1;
    this.#turn += 1;
    this.show('checking');
  }

  /** Shown again, or the person asked to try again. */
  async resume(): Promise<void> {
    this.#visible = true;
    const mine = ++this.#turn;
    this.show('checking');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'unknown'>((resolve) => {
      timer = setTimeout(() => resolve('unknown'), this.waitMs);
    });
    const answer = await Promise.race([this.#answer(), late]);
    clearTimeout(timer);
    if (mine === this.#turn) this.show(answer === 'unknown' ? 'unconfirmed' : 'confirmed', answer);
  }

  #answer(): Promise<Continuity> {
    this.#asking ??= this.#askWhileVisible().finally(() => {
      this.#asking = null;
    });
    return this.#asking;
  }

  async #askWhileVisible(): Promise<Continuity> {
    while (this.#visible) {
      const hides = this.#hides;
      const answer = await this.ask().catch(() => 'unknown' as const);
      if (hides === this.#hides) return answer;
    }
    return 'unknown';
  }
}
