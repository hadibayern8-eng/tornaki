import type { PageQuery } from '@tornaki/contracts';

/**
 * Keyset pages over a list ordered by (time, id), both immutable (docs/architecture/data-api.md,
 * "Paged lists"). The cursor is the ID of the last row shown; the query compares with that row's
 * stored values, so no timestamp is rounded on the way through the client. The caller reads one row
 * more than the page to know whether another follows.
 */
export function pageOf<T extends { id: string }>(
  rows: readonly T[],
  query: PageQuery,
): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, query.limit);
  return { rows: page, nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null };
}
