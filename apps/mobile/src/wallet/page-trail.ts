import { goesRound } from '@tornaki/domain';

/**
 * The pages one list was read through since its first page (owner decision 66C, C1-07). It holds what the
 * accepted pages brought, also the programs the list does not show, so that pages which lead back to an
 * earlier place are recognized. One trail per list and first page: a list read afresh begins another one.
 */
export type PageTrail = ReturnType<typeof createPageTrail>;

type Rows = readonly { id: string }[];

export function createPageTrail(
  first: { rows: Rows; nextCursor: string | null } = { rows: [], nextCursor: null },
) {
  const cursors = new Set<string>();
  const records = new Set<string>();
  /** The next page already led back once. */
  let ledBack = false;

  /** A page that is kept. */
  function follow({ rows, nextCursor }: { rows: Rows; nextCursor: string | null }) {
    for (const { id } of rows) records.add(id);
    if (nextCursor !== null) cursors.add(nextCursor);
    ledBack = false;
  }
  follow(first);

  return {
    follow,
    /** Whether an answer, not checked yet, leads back to the pages before it. */
    leadsBack: (nextCursor: unknown, rows: unknown) => goesRound(nextCursor, rows, { cursors, records }),
    /**
     * The next page led back. Once may be one wrong answer, and the same place is worth asking again; the
     * second time it is not (`true`), and the list has to be read from its start.
     */
    giveUp() {
      const again = ledBack;
      ledBack = true;
      return again;
    },
  };
}
