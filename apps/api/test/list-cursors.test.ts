import { describe, expect, it } from 'vitest';
import { listPageQuery, walletQuery } from '@tornaki/contracts';
import { continuesWholeWallet, isShopsPage, isWalletPage } from '@tornaki/domain/rewards';
import { cursorAnchor, listCursor, pageOf } from '../src/pagination.js';

/**
 * Owner decision 66B, C1-05: the app keeps a cursor exactly when the route it will send it to accepts it.
 * The app's check and the API's own reading run over the same cursors.
 */
const ID = '0b9f7c1e-52d4-4a86-9b3f-6f1d2c3e4a5b';
const NOW = '2026-12-10T10:00:00.000Z';
const program = {
  id: ID,
  name: 'Coffee card',
  brand: 'Cedar Cup',
  balance: 7,
  threshold: 10,
  status: 'active',
  completed: false,
  endsAt: NOW,
  timeZone: 'Asia/Beirut',
  reward: 'Free coffee',
};
const LISTS = ['wallet-current', 'wallet-past', 'wallet', 'program-shops', 'notices', ''];
const PLACES = [
  `.${ID}`,
  `.${ID.toUpperCase()}`,
  `.${ID}0`,
  `.${ID.slice(1)}`,
  `. ${ID}`,
  `.${ID}\n`,
  `..${ID}`,
  '.bad',
  '.',
  'X',
  '',
  ID,
];
const CURSORS = LISTS.flatMap((list) => PLACES.map((place) => list + place));

/** What a route does with a cursor: its contract first, then the list's own reading. */
function served(cursor: string, list: string, query: typeof listPageQuery | typeof walletQuery): boolean {
  if (!query.safeParse({ cursor }).success) return false;
  try {
    return cursorAnchor(cursor, list) === ID;
  } catch {
    return false;
  }
}

describe('a cursor the app keeps is one its route accepts', () => {
  it.each(['current', 'past'] as const)('the wallet, %s', (view) => {
    const kept = CURSORS.filter((nextCursor) =>
      isWalletPage({ programs: [program], rewards: [], nextCursor, serverTime: NOW }, { view, after: null }),
    );
    // The view's own, and the one of an API without views.
    expect(kept).toEqual([`wallet-${view}.${ID}`, `wallet.${ID}`]);
    for (const cursor of CURSORS) {
      // The route the app continues it on names the view, or none.
      const list = continuesWholeWallet(cursor) ? 'wallet' : `wallet-${view}`;
      expect(served(cursor, list, walletQuery), JSON.stringify(cursor)).toBe(kept.includes(cursor));
    }
  });

  it('the shops of a program', () => {
    for (const cursor of CURSORS)
      expect(
        isShopsPage({ shops: [{ id: ID, name: 'Hamra' }], nextCursor: cursor }),
        JSON.stringify(cursor),
      ).toBe(served(cursor, 'program-shops', listPageQuery));
  });

  it('every cursor this API writes is read back, by its own list only', () => {
    const rows = [{ id: ID }, { id: 'next' }];
    for (const list of ['wallet-current', 'wallet-past', 'wallet', 'program-shops']) {
      const { nextCursor } = pageOf(rows, { limit: 1 }, list);
      expect(nextCursor).toBe(listCursor(list, ID));
      expect(cursorAnchor(nextCursor as string, list)).toBe(ID);
      expect(() => cursorAnchor(nextCursor as string, `${list}-other`)).toThrow('Unknown cursor');
    }
    expect(cursorAnchor(undefined, 'wallet')).toBeUndefined();
  });
});
