import {
  PENDING_KEY,
  heldByOther,
  mustWarn,
  readPending,
  savePending,
  type ClaimOperation,
  type PendingClaim,
  type StorageLike,
} from './claim-model';
import type { LockManagerLike } from './session-client';

export const CLAIM_LOCK = 'tornaki-claim-storage';

/** What a scan returned, and when it was sent. */
export interface ScannedClaim {
  pendingToken: string;
  expiresAt: string;
  scannedAt: number;
}

const sameSale = (stored: PendingClaim | null, claim: PendingClaim | null): stored is PendingClaim =>
  stored !== null && stored.pendingToken === claim?.pendingToken;

function withoutOperation(claim: PendingClaim): PendingClaim {
  const next = { ...claim };
  delete next.unresolved;
  return next;
}

/**
 * The one pending claim this browser keeps, shared by its tabs (owner decision 46, P04-19;
 * docs/decisions/0020, section 6). An answer can arrive after another tab scanned another purchase, sent
 * a claim or finished this one. So every change is made against what is stored at that moment, under one
 * Web Lock, and only to the purchase and the operation it is about:
 * - an answer about one purchase never changes the record of another;
 * - of two purchases, the one scanned last is kept, whichever answer arrives first;
 * - a purchase whose claim is unresolved is replaced only if the shopper was warned about that very claim
 *   (owner decision 47, P04-21);
 * - a tab whose purchase is no longer the stored one goes on in memory only.
 * Without the Web Locks API each change is still checked, but two tabs could make one at the same instant.
 */
export class ClaimStore {
  constructor(
    private readonly storage: StorageLike,
    private readonly locks: LockManagerLike | null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Nothing in `change` waits: a tab never holds the lock while it asks the API. */
  #update<T>(change: (stored: PendingClaim | null) => T): Promise<T> {
    const work = async () => change(readPending(this.storage, this.now()));
    return this.locks ? this.locks.request(CLAIM_LOCK, {}, work) : work();
  }

  open(): Promise<PendingClaim | null> {
    return this.#update((stored) => stored);
  }

  /**
   * Keep what a scan returned. `seen` is what was stored when it was sent: if its claim was unresolved,
   * the shopper agreed to replace it. A claim sent since then was not part of that, and stays.
   */
  remember(seen: PendingClaim | null, scan: ScannedClaim): Promise<PendingClaim> {
    return this.#update((stored) => {
      if (stored?.pendingToken === scan.pendingToken) {
        // Perhaps claimed by another tab meanwhile: its operation stays.
        const next = { ...stored, expiresAt: scan.expiresAt };
        savePending(this.storage, next);
        return next;
      }
      // Reopened, but finished or replaced since: it does not come back.
      if (seen?.pendingToken === scan.pendingToken) return { ...seen, expiresAt: scan.expiresAt };
      const claim: PendingClaim = { ...scan, operations: {} };
      if ((stored?.scannedAt ?? 0) <= scan.scannedAt && !mustWarn(stored, seen))
        savePending(this.storage, claim);
      return claim;
    });
  }

  /**
   * Start sending a claim, stored before it is sent: the unresolved one this tab shows, else this choice,
   * with its stored key (a retry repeats the same operation) or a new one. No operation when this tab
   * does not show what is stored for the purchase, or when that belongs to another account.
   */
  begin(
    shown: PendingClaim,
    account: string,
    choice: readonly string[] | null,
    newKey: () => string,
  ): Promise<{ claim: PendingClaim; operation: ClaimOperation | null }> {
    return this.#update((stored) => {
      const own = sameSale(stored, shown);
      const base = own ? stored : shown;
      const other = own && stored.unresolved && stored.unresolved.key !== shown.unresolved?.key;
      if (other || heldByOther(shown, account)) return { claim: base, operation: null };
      // Keys belong to an account: another one starts its own operations.
      const operations = base.account === account ? base.operations : {};
      const programIds = shown.unresolved ? shown.unresolved.programIds : choice ? [...choice] : null;
      const slot = programIds ? [...programIds].sort().join(',') : '';
      const operation = shown.unresolved ?? { key: operations[slot] ?? newKey(), programIds };
      const claim: PendingClaim = {
        ...base,
        account,
        operations: { ...operations, [slot]: operation.key },
        unresolved: operation,
      };
      if (own || !stored) savePending(this.storage, claim);
      return { claim, operation };
    });
  }

  /**
   * This operation was judged, or never reached the API: nothing is unknown, and any choice is free
   * again. Returns what this tab shows now, which is another operation if one was sent meanwhile.
   */
  release(claim: PendingClaim): Promise<PendingClaim> {
    return this.#update((stored) => {
      if (!sameSale(stored, claim)) return withoutOperation(claim);
      if (stored.unresolved?.key !== claim.unresolved?.key) return stored;
      const next = withoutOperation(stored);
      savePending(this.storage, next);
      return next;
    });
  }

  /** This purchase is finished for good. A different operation sent for it meanwhile gets its own answer. */
  clear(claim: PendingClaim): Promise<void> {
    return this.#update((stored) => {
      if (!sameSale(stored, claim)) return;
      if (stored.unresolved && stored.unresolved.key !== claim.unresolved?.key) return;
      this.storage.removeItem(PENDING_KEY);
    });
  }
}

export function browserClaimStore(): ClaimStore {
  return new ClaimStore(window.localStorage, (navigator.locks as LockManagerLike | undefined) ?? null);
}
